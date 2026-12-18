import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Corte sin tela (2026-12-11): un corte se puede guardar en borrador sin rollos cuando no hay
// tela lista, y se le eligen después en su detalle. Esa elección queda en la bitácora.
// ADITIVA e idempotente: agrega un valor al final del ENUM (las filas existentes no cambian).
//
//   ORDENES_CORTE_ESTADOS.accion   + 'rollos_asignados'
//
//   npm run db:migrar-corte-sin-tela
//   npm run db:migrar-corte-sin-tela -- --revertir   (solo si ninguna fila lo usa)

const T = 'ORDENES_CORTE_ESTADOS';
const ANTES = "ENUM('creada','cortada','cancelada')";
const DESPUES = "ENUM('creada','cortada','cancelada','rollos_asignados')";
const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const tipoActual = async () => (await uno(
    `SELECT COLUMN_TYPE tipo FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = 'accion'`, { t: T }))?.tipo?.toLowerCase();

async function migrar() {
    const actual = await tipoActual();
    if (!actual) throw new Error(`No existe ${T}: corre antes npm run db:migrar-ordenes-corte`);
    // Ya la tiene (también si una migración posterior sumó más acciones, como 'piezas_registradas').
    if (actual.includes("'rollos_asignados'")) { console.log(`· ${T}.accion ya tiene 'rollos_asignados'`); return; }
    if (actual !== ANTES.toLowerCase()) throw new Error(`${T}.accion es ${actual}: no es el esperado, no se toca.`);
    await db.query(`ALTER TABLE ${T} MODIFY COLUMN accion ${DESPUES} NOT NULL`);
    console.log(`✓ ${T}.accion → ${DESPUES}`);
}

async function revertir() {
    const actual = await tipoActual();
    const usados = await uno(`SELECT COUNT(*) n FROM ${T} WHERE accion = 'rollos_asignados'`);
    if (Number(usados.n)) throw new Error(`No se revierte: ${usados.n} fila(s) usan 'rollos_asignados'.`);
    if (actual === ANTES.toLowerCase()) { console.log('· Ya estaba revertido'); return; }
    await db.query(`ALTER TABLE ${T} MODIFY COLUMN accion ${ANTES} NOT NULL`);
    console.log(`✓ ${T}.accion → ${ANTES}`);
}

export const migrarCorteSinTela = async () => { await db.authenticate(); await migrar(); };

if (import.meta.url === `file://${process.argv[1]}`) {
    (async () => {
        await db.authenticate();
        if (process.argv.includes('--revertir')) await revertir();
        else await migrar();
        process.exit(0);
    })().catch((e) => { console.error('✗ Migración fallida:', e.message || e); process.exit(1); });
}
