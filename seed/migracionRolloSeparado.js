import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Separar un rollo en reposo para un corte sin tela (decidido con el dueño el 2026-12-11).
// Una orden de corte guardada sin tela espera rollos; el cortador aparta para ella un rollo que
// todavía reposa y que le sirve por ancho. Apartado, ninguna otra orden lo toma, y al terminar
// su reposo aparece ya elegido en esa orden (ahí se ponen sus capas y metros, como siempre).
// ADITIVA e idempotente:
//
//   INSUMOS_ROLLOS.idOrdenCorteSeparado   CHAR(36) NULL, FK a ORDENES_CORTE (SET NULL)
//   INSUMOS_ROLLOS.separadoEn             DATETIME NULL
//   INSUMOS_ROLLOS_ESTADOS.accion         + 'separado', 'separado_soltado'
//
//   npm run db:migrar-rollo-separado
//   npm run db:migrar-rollo-separado -- --revertir   (solo si ningún rollo se separó nunca)

const T = 'INSUMOS_ROLLOS';
const ACCIONES_ANTES = ['recibido', 'tendido', 'listo_adelantado', 'tendido_deshecho', 'ajuste_salida', 'corte', 'medido', 'devuelto'];
const ACCIONES = [...ACCIONES_ANTES, 'separado', 'separado_soltado'];
const enumSql = (valores) => `ENUM(${valores.map(v => `'${v}'`).join(', ')})`;
const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const columna = (t, c) => uno(
    `SELECT COLUMN_TYPE tipo, COLLATION_NAME coll FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c`, { t, c });

export async function migrarRolloSeparado({ revertir = false } = {}) {
    if (revertir) {
        const { n } = await uno("SELECT COUNT(*) n FROM INSUMOS_ROLLOS_ESTADOS WHERE accion IN ('separado', 'separado_soltado')");
        if (Number(n)) throw new Error(`No se revierte: ${n} constancia(s) de rollos separados.`);
        if (await columna(T, 'idOrdenCorteSeparado')) {
            await db.query(`ALTER TABLE ${T} DROP FOREIGN KEY insumos_rollos_separado_fk`);
            await db.query(`ALTER TABLE ${T} DROP INDEX insumos_rollos_separado_idx`);
            await db.query(`ALTER TABLE ${T} DROP COLUMN separadoEn, DROP COLUMN idOrdenCorteSeparado`);
        }
        await db.query(`ALTER TABLE INSUMOS_ROLLOS_ESTADOS MODIFY COLUMN accion ${enumSql(ACCIONES_ANTES)} NOT NULL`);
        console.log('✓ Revertido');
        return;
    }

    const orden = await columna('ORDENES_CORTE', 'idOrdenCorte');
    if (!orden) throw new Error('No existe ORDENES_CORTE: corre antes npm run db:migrar-ordenes-corte');
    if (await columna(T, 'idOrdenCorteSeparado')) console.log(`· ${T}.idOrdenCorteSeparado ya existe`);
    else {
        // Mismo tipo y la misma intercalación que la llave de ORDENES_CORTE (la FK lo exige).
        await db.query(`ALTER TABLE ${T}
            ADD COLUMN idOrdenCorteSeparado CHAR(36) CHARACTER SET utf8mb4 COLLATE ${orden.coll} NULL AFTER listoProgramado,
            ADD COLUMN separadoEn DATETIME NULL AFTER idOrdenCorteSeparado,
            ADD INDEX insumos_rollos_separado_idx (idOrdenCorteSeparado),
            ADD CONSTRAINT insumos_rollos_separado_fk FOREIGN KEY (idOrdenCorteSeparado)
                REFERENCES ORDENES_CORTE(idOrdenCorte) ON DELETE SET NULL ON UPDATE CASCADE`);
        console.log(`✓ ${T}.idOrdenCorteSeparado + separadoEn`);
    }

    const accion = await columna('INSUMOS_ROLLOS_ESTADOS', 'accion');
    if (accion?.tipo?.includes("'separado_soltado'")) console.log("· INSUMOS_ROLLOS_ESTADOS.accion ya tiene 'separado'");
    else {
        await db.query(`ALTER TABLE INSUMOS_ROLLOS_ESTADOS MODIFY COLUMN accion ${enumSql(ACCIONES)} NOT NULL`);
        console.log("✓ INSUMOS_ROLLOS_ESTADOS.accion + 'separado', 'separado_soltado'");
    }
}

if (process.argv[1]?.endsWith('migracionRolloSeparado.js')) {
    db.authenticate()
        .then(() => migrarRolloSeparado({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
