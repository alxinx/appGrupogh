import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Lo que se le paga a un confeccionista por prenda de una orden (decidido con el dueño el
// 2026-12-20): se elige al asignarlo, arranca con el precio de confección de la ficha y se
// guarda en su fila de la orden. ADITIVA e idempotente.
//
//   ORDENES_PRODUCCION_TALLERES.valorPrenda  DECIMAL(15,2) NULL  (NULL: asignado antes de esta columna)
//
//   npm run db:migrar-valor-prenda-taller
//   npm run db:migrar-valor-prenda-taller -- --revertir

const existe = async () => Number((await db.query(
    "SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ORDENES_PRODUCCION_TALLERES' AND COLUMN_NAME = 'valorPrenda'",
    { type: QueryTypes.SELECT }))[0].n) > 0;

export async function migrarValorPrendaTaller({ revertir = false } = {}) {
    if (revertir) {
        if (await existe()) await db.query('ALTER TABLE ORDENES_PRODUCCION_TALLERES DROP COLUMN valorPrenda');
        return console.log('✓ Revertido');
    }
    if (await existe()) return console.log('· ORDENES_PRODUCCION_TALLERES.valorPrenda ya existe');
    await db.query('ALTER TABLE ORDENES_PRODUCCION_TALLERES ADD COLUMN valorPrenda DECIMAL(15,2) NULL AFTER orden');
    console.log('✓ ORDENES_PRODUCCION_TALLERES.valorPrenda');
}

if (process.argv[1]?.endsWith('migracionValorPrendaTaller.js')) {
    db.authenticate()
        .then(() => migrarValorPrendaTaller({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
