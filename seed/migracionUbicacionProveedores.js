import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// De dónde salieron las coordenadas de un proveedor (decidido con el dueño el 2026-12-20): los
// talleres se ordenan por cercanía al asignar una orden de confección, y las 154 direcciones
// se geocodifican con Google y se corrigen a mano en un mapa. ADITIVA e idempotente:
//
//   PROVEDORES.coordenadasOrigen     ENUM('geocodificada', 'mapa', 'formulario') NULL
//                                    (NULL: sin coordenadas propias, se usa el centro del municipio)
//   PROVEDORES.coordenadasPrecision  VARCHAR(30) NULL  (location_type de Google: ROOFTOP, …)
//   PROVEDORES.coordenadasRevisadas  TINYINT(1) NOT NULL DEFAULT 0  (alguien la confirmó en el mapa)
//   PROVEDORES.coordenadasEn         DATETIME NULL
//   PROVEDORES.coordenadasDuda       VARCHAR(160) NULL  (por qué la geocodificación es dudosa)
//
// Las coordenadas que ya existían (escritas a mano en el formulario) quedan como 'formulario'
// y revisadas.
//
//   npm run db:migrar-ubicacion-proveedores
//   npm run db:migrar-ubicacion-proveedores -- --revertir

const COLUMNAS = [
    ['coordenadasOrigen', "ENUM('geocodificada', 'mapa', 'formulario') NULL AFTER longitud"],
    ['coordenadasPrecision', 'VARCHAR(30) NULL AFTER coordenadasOrigen'],
    ['coordenadasRevisadas', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER coordenadasPrecision'],
    ['coordenadasEn', 'DATETIME NULL AFTER coordenadasRevisadas'],
    ['coordenadasDuda', 'VARCHAR(160) NULL AFTER coordenadasEn']
];
const existe = async (c) => Number((await db.query(
    "SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'PROVEDORES' AND COLUMN_NAME = :c",
    { replacements: { c }, type: QueryTypes.SELECT }))[0].n) > 0;

export async function migrarUbicacionProveedores({ revertir = false } = {}) {
    if (revertir) {
        for (const [c] of [...COLUMNAS].reverse()) if (await existe(c)) await db.query(`ALTER TABLE PROVEDORES DROP COLUMN ${c}`);
        return console.log('✓ Revertido (las coordenadas quedan)');
    }
    for (const [c, def] of COLUMNAS) {
        if (await existe(c)) { console.log(`· PROVEDORES.${c} ya existe`); continue; }
        await db.query(`ALTER TABLE PROVEDORES ADD COLUMN ${c} ${def}`);
        console.log(`✓ PROVEDORES.${c}`);
    }
    const [, meta] = await db.query(`UPDATE PROVEDORES SET coordenadasOrigen = 'formulario', coordenadasRevisadas = 1
        WHERE latitud IS NOT NULL AND longitud IS NOT NULL AND coordenadasOrigen IS NULL`);
    console.log(`· ${meta?.affectedRows ?? 0} proveedor(es) con coordenadas escritas a mano quedan como revisadas`);
}

if (process.argv[1]?.endsWith('migracionUbicacionProveedores.js')) {
    db.authenticate()
        .then(() => migrarUbicacionProveedores({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
