/**
 * SEEDER — Formateo de compras de insumos y órdenes de corte
 *
 * Deja en cero las compras, los despachos del proveedor, los cortes y las existencias de
 * insumos, para volver a arrancar las pruebas del flujo de telas (§6.1–§6.3 de CLAUDE.md).
 *
 *   SE BORRA
 *     · Órdenes de compra: líneas, historial, enlaces del portal y la DOCUMENTACION
 *       'orden_compra' (solo la fila: el archivo sigue en R2)
 *     · Despachos del proveedor con sus rollos declarados y su historial
 *     · Órdenes de corte (referencias, piezas, rollos, historial) y órdenes de producción
 *     · Existencias de insumos: capas, movimientos, rollos de tela y su historial,
 *       presentaciones recordadas
 *     · Consecutivos: orden de compra, corte, producción, rollo y lote vuelven a 0
 *
 *   SE CONSERVA
 *     · MATERIAL (el catálogo de insumos), colores, proveedores, fichas de confección
 *     · Productos terminados y su stock, facturas, cajas y bancos
 *
 * Cuatro de estas tablas son append-only por triggers. Para vaciarlas el script guarda la
 * definición exacta de esos triggers, los quita, borra y los vuelve a crear en el
 * `finally`, falle lo que falle. Antes de borrar saca un respaldo con mysqldump.
 *
 * Uso:
 *   node ./seed/formatearComprasYCortes.js                       → ensayo (no borra nada)
 *   node ./seed/formatearComprasYCortes.js --borrar --base=grupogh
 *
 * Opcionales:
 *   --sin-respaldo   no corre mysqldump (por ejemplo, si no está instalado)
 */

import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

const args = process.argv.slice(2);
const tiene = (bandera) => args.includes(bandera);
const valor = (bandera) => args.find(a => a.startsWith(`${bandera}=`))?.split('=').slice(1).join('=') || null;

// En orden de borrado: primero los hijos, para que ninguna FK lo frene.
const TABLAS = [
    'ORDENES_PRODUCCION_INSUMOS_COLORES',
    'ORDENES_PRODUCCION_INSUMOS',
    'ORDENES_PRODUCCION_CANTIDADES',
    'ORDENES_PRODUCCION_ESTADOS',
    'ORDENES_PRODUCCION',
    'ORDENES_CORTE_ROLLOS',
    'ORDENES_CORTE_PIEZAS',
    'ORDENES_CORTE_REFERENCIAS',
    'ORDENES_CORTE_ESTADOS',
    'ORDENES_CORTE',
    'INSUMOS_ROLLOS_ESTADOS',
    'INSUMOS_ROLLOS',
    'INSUMOS_MOVIMIENTOS',
    'INSUMOS_CAPAS',
    'MATERIAL_PRESENTACIONES',
    'DESPACHOS_PROVEEDOR_ROLLOS',
    'DESPACHOS_PROVEEDOR_ESTADOS',
    'DESPACHOS_PROVEEDOR',
    'ORDENES_COMPRA_ACCESOS',
    'ORDENES_COMPRA_HISTORIAL',
    'DETALLES_ORDEN_COMPRA',
    'ORDENES_COMPRA',
];

const DOCUMENTOS = `FROM DOCUMENTACION WHERE pertenece = 'orden_compra'`;

const SECUENCIAS = ['orden_compra_insumo', 'orden_corte', 'orden_produccion', 'rollo_tela', 'lote_tela'];

const linea = (etiqueta, n) => console.log(`   ${String(etiqueta).padEnd(40)} ${String(n).padStart(8)}`);

async function tablasExistentes() {
    const filas = await db.query(
        `SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (:tablas)`,
        { replacements: { tablas: TABLAS }, type: QueryTypes.SELECT });
    const hay = new Set(filas.map(f => f.t));
    return TABLAS.filter(t => hay.has(t));
}

async function informar(tablas) {
    console.log('\n  Registros actuales:\n');
    for (const t of tablas) {
        const [{ n }] = await db.query(`SELECT COUNT(*) AS n FROM \`${t}\``, { type: QueryTypes.SELECT });
        linea(t, n);
    }
    const [{ n }] = await db.query(`SELECT COUNT(*) AS n ${DOCUMENTOS}`, { type: QueryTypes.SELECT });
    linea("DOCUMENTACION 'orden_compra'", n);

    const secuencias = await db.query(`SELECT nombre, valor FROM SECUENCIAS WHERE nombre IN (:s)`,
        { replacements: { s: SECUENCIAS }, type: QueryTypes.SELECT });
    console.log('\n  Consecutivos (vuelven a 0):\n');
    secuencias.forEach(s => linea(s.nombre, s.valor));
    console.log('');
}

function respaldar(tablas) {
    const dir = path.resolve('respaldos');
    fs.mkdirSync(dir, { recursive: true });
    const sello = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const archivo = path.join(dir, `compras-y-cortes-${process.env.DB_NAME}-${sello}.sql`);

    return new Promise((resolve, reject) => {
        const salida = fs.createWriteStream(archivo);
        const dump = spawn('mysqldump', [
            '-h', process.env.DB_HOST, '-P', String(process.env.DB_PORT || 3306), '-u', process.env.DB_USER,
            '--single-transaction', '--triggers', '--set-gtid-purged=OFF',
            process.env.DB_NAME, ...tablas, 'SECUENCIAS', 'DOCUMENTACION',
        ], { env: { ...process.env, MYSQL_PWD: process.env.DB_PASS || '' } });
        let error = '';
        dump.stdout.pipe(salida);
        dump.stderr.on('data', d => { error += d; });
        dump.on('error', reject);
        dump.on('close', (codigo) => {
            if (codigo === 0) resolve(archivo);
            else reject(new Error(`mysqldump terminó con código ${codigo}: ${error.trim()}`));
        });
    });
}

async function borrar(tablas) {
    // Triggers append-only de las tablas que se vacían: se guarda su definición exacta.
    const triggers = await db.query(
        `SELECT TRIGGER_NAME AS n FROM information_schema.TRIGGERS
          WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE IN (:tablas)`,
        { replacements: { tablas }, type: QueryTypes.SELECT });
    const definiciones = [];
    for (const { n } of triggers) {
        const [fila] = await db.query(`SHOW CREATE TRIGGER \`${n}\``, { type: QueryTypes.SELECT });
        definiciones.push({ n, sql: fila['SQL Original Statement'] });
    }

    try {
        for (const { n } of definiciones) await db.query(`DROP TRIGGER \`${n}\``);

        const t = await db.transaction();
        try {
            console.log('\n  Borrando...\n');
            for (const tabla of tablas) {
                const [r] = await db.query(`DELETE FROM \`${tabla}\``, { transaction: t });
                linea(tabla, `${r.affectedRows} borrados`);
            }
            const [d] = await db.query(`DELETE ${DOCUMENTOS}`, { transaction: t });
            linea("DOCUMENTACION 'orden_compra'", `${d.affectedRows} borrados`);
            await db.query(`UPDATE SECUENCIAS SET valor = 0 WHERE nombre IN (:s)`,
                { replacements: { s: SECUENCIAS }, transaction: t });
            await t.commit();
        } catch (error) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw error;
        }
    } finally {
        for (const { n, sql } of definiciones) {
            try {
                await db.query(sql);
            } catch (error) {
                console.error(`  ¡No se pudo recrear el trigger ${n}! Créalo a mano:\n${sql}\n`, error.message);
            }
        }
        console.log(`\n  Triggers append-only restaurados: ${definiciones.length}`);
    }
}

const run = async () => {
    try {
        await db.authenticate();
        console.log(`\n  Base: ${process.env.DB_NAME} @ ${process.env.DB_HOST}`);

        const tablas = await tablasExistentes();
        await informar(tablas);

        if (!tiene('--borrar')) {
            console.log('  Ensayo: no se borró nada. Para borrar corre:');
            console.log(`   node ./seed/formatearComprasYCortes.js --borrar --base=${process.env.DB_NAME}\n`);
            process.exit(0);
        }

        // El nombre de la base se escribe a mano: es la confirmación de contra qué base se corre.
        const base = valor('--base');
        if (base !== process.env.DB_NAME) {
            throw new Error(`Falta --base=${process.env.DB_NAME} (llegó ${base ?? 'nada'}). ` +
                'Se escribe a mano a propósito: es la confirmación de contra qué base se está corriendo.');
        }

        if (!tiene('--sin-respaldo')) {
            const archivo = await respaldar(tablas);
            console.log(`  Respaldo: ${archivo}`);
        }

        await borrar(tablas);
        console.log('\n  Formateo completado.\n');
        process.exit(0);
    } catch (error) {
        console.error('\n  Error:', error.message);
        process.exit(1);
    }
};

run();
