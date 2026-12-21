import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Telas de una ficha de confección (decidido con el dueño el 2026-12-19, wiki "Proceso de
// confección", "Prendas de varias telas" y "Ficha que nace de los cortes"). Una prenda puede
// llevar varias telas y cada tela se corta en su propia orden de corte. Una ficha que nació de
// un corte solo conoce la tela de ese trazo: queda "telas sin confirmar", suma las telas de los
// cortes siguientes de su referencia y no entra a un proceso hasta que alguien con permiso de
// Procesos la confirma. ADITIVA e idempotente:
//
//   FICHAS_CONFECCION.telasConfirmadas      TINYINT(1) NOT NULL DEFAULT 1
//                                           (0 para las fichas que nacieron de un corte)
//   FICHAS_CONFECCION_ESTADOS.accion        + 'tela_sumada', 'telas_confirmadas'
//
//   npm run db:migrar-telas-ficha
//   npm run db:migrar-telas-ficha -- --revertir   (solo si nunca se sumó ni confirmó una tela)

const ACCIONES_ANTES = ['anulada', 'reactivada', 'borrada', 'creada_pendiente', 'completada'];
const ACCIONES = [...ACCIONES_ANTES, 'tela_sumada', 'telas_confirmadas'];
const enumSql = (valores) => `ENUM(${valores.map(v => `'${v}'`).join(', ')})`;
const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const columna = (t, c) => uno(
    `SELECT COLUMN_TYPE tipo FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c`, { t, c });

export async function migrarTelasFicha({ revertir = false } = {}) {
    if (revertir) {
        const { n } = await uno(`SELECT COUNT(*) n FROM FICHAS_CONFECCION_ESTADOS WHERE accion IN ('tela_sumada', 'telas_confirmadas')`);
        if (Number(n)) throw new Error(`No se revierte: ${n} constancia(s) de telas sumadas o confirmadas.`);
        await db.query(`ALTER TABLE FICHAS_CONFECCION_ESTADOS MODIFY COLUMN accion ${enumSql(ACCIONES_ANTES)} NOT NULL`);
        if (await columna('FICHAS_CONFECCION', 'telasConfirmadas')) await db.query('ALTER TABLE FICHAS_CONFECCION DROP COLUMN telasConfirmadas');
        console.log('✓ Revertido');
        return;
    }

    if (await columna('FICHAS_CONFECCION', 'telasConfirmadas')) console.log('· FICHAS_CONFECCION.telasConfirmadas ya existe');
    else {
        await db.query('ALTER TABLE FICHAS_CONFECCION ADD COLUMN telasConfirmadas TINYINT(1) NOT NULL DEFAULT 1 AFTER estado');
        // Las que nacieron de un corte solo conocen la tela de ese trazo.
        const [, meta] = await db.query(`UPDATE FICHAS_CONFECCION f SET f.telasConfirmadas = 0
            WHERE EXISTS (SELECT 1 FROM ORDENES_CORTE_REFERENCIAS r WHERE r.idFicha = f.idFicha AND r.fichaCreadaEnCorte = 1)`);
        console.log(`✓ FICHAS_CONFECCION.telasConfirmadas (${meta?.affectedRows ?? 0} ficha(s) nacida(s) de un corte quedan sin confirmar)`);
    }

    const accion = await columna('FICHAS_CONFECCION_ESTADOS', 'accion');
    if (accion?.tipo?.includes("'telas_confirmadas'")) console.log("· FICHAS_CONFECCION_ESTADOS.accion ya tiene 'telas_confirmadas'");
    else {
        await db.query(`ALTER TABLE FICHAS_CONFECCION_ESTADOS MODIFY COLUMN accion ${enumSql(ACCIONES)} NOT NULL`);
        console.log("✓ FICHAS_CONFECCION_ESTADOS.accion + 'tela_sumada', 'telas_confirmadas'");
    }
}

if (process.argv[1]?.endsWith('migracionTelasFicha.js')) {
    db.authenticate()
        .then(() => migrarTelasFicha({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
