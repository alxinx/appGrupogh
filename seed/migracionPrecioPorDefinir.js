import dotenv from 'dotenv';
import db from '../config/bd.js';
import { QueryTypes } from 'sequelize';

dotenv.config();

// Precio "por definir" en las líneas de una orden de compra (decidido con el dueño el
// 2026-12-01): la materia prima puede pedirse sin valor unitario; lo pone el proveedor con su
// valor por kilo al despachar o se escribe al recibir. DETALLES_ORDEN_COMPRA.valorUnitario y
// valorTotal pasan a aceptar NULL.
//
// Aditiva e idempotente. --revertir se niega si ya hay líneas sin precio.
//
//   npm run db:migrar-precio-por-definir
//   node ./seed/migracionPrecioPorDefinir.js --revertir

const TABLA = 'DETALLES_ORDEN_COMPRA';

const aceptaNull = async (col) => (await db.query(
    `SELECT IS_NULLABLE n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c`,
    { replacements: { t: TABLA, c: col }, type: QueryTypes.SELECT }))[0]?.n === 'YES';

const run = async () => {
    await db.authenticate();

    if (process.argv.includes('--revertir')) {
        const [{ n }] = await db.query(`SELECT COUNT(*) n FROM ${TABLA} WHERE valorUnitario IS NULL OR valorTotal IS NULL`, { type: QueryTypes.SELECT });
        if (Number(n)) {
            console.error(`✗ No se revierte: hay ${n} línea(s) con el precio por definir.`);
            process.exit(1);
        }
        await db.query(`ALTER TABLE ${TABLA} MODIFY valorUnitario DECIMAL(15,4) NOT NULL, MODIFY valorTotal DECIMAL(15,2) NOT NULL`);
        console.log(`✓ ${TABLA}.valorUnitario y valorTotal vuelven a NOT NULL`);
        process.exit(0);
    }

    if (await aceptaNull('valorUnitario') && await aceptaNull('valorTotal')) {
        console.log(`· ${TABLA} ya acepta precio por definir, se omite`);
        process.exit(0);
    }
    await db.query(`ALTER TABLE ${TABLA} MODIFY valorUnitario DECIMAL(15,4) NULL, MODIFY valorTotal DECIMAL(15,2) NULL`);
    console.log(`✓ ${TABLA}.valorUnitario y valorTotal aceptan NULL (precio por definir)`);
    process.exit(0);
};

run().catch((e) => { console.error('Migración fallida:', e); process.exit(1); });
