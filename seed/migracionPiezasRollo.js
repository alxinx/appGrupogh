import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Piezas que salieron de cada rollo de una orden de corte (decidido con el dueño el 2026-12-15).
// En el portal, al tocar un rollo de la orden, el cortador anota por pieza del trazo cuántas
// sacó de verdad (lo esperado es capas × colocadas) y, si faltaron, por qué. Es solo constancia:
// no cambia la orden de confección. Cada vez que se guarda queda en ORDENES_CORTE_ESTADOS.
// ADITIVA e idempotente:
//
//   ORDENES_CORTE_ROLLOS_PIEZAS                 (nueva) lo sacado por rollo y pieza
//   ORDENES_CORTE_ROLLOS.piezasRegistradasEn    DATETIME NULL
//   ORDENES_CORTE_ROLLOS.piezasRegistradasPor   VARCHAR(150) NULL
//   ORDENES_CORTE_ROLLOS.motivoFaltantes        VARCHAR(300) NULL
//   ORDENES_CORTE_ESTADOS.accion                + 'piezas_registradas'
//
//   npm run db:migrar-piezas-rollo
//   npm run db:migrar-piezas-rollo -- --revertir   (solo si nunca se registraron piezas)

const T = 'ORDENES_CORTE_ROLLOS_PIEZAS';
const ACCIONES_ANTES = ['creada', 'cortada', 'cancelada', 'rollos_asignados'];
const ACCIONES = [...ACCIONES_ANTES, 'piezas_registradas'];
const enumSql = (valores) => `ENUM(${valores.map(v => `'${v}'`).join(', ')})`;
const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const columna = (t, c) => uno(
    `SELECT COLUMN_TYPE tipo FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c`, { t, c });
const tabla = (t) => uno(`SELECT 1 si FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t`, { t });

export async function migrarPiezasRollo({ revertir = false } = {}) {
    if (revertir) {
        if (await tabla(T)) {
            const { n } = await uno(`SELECT COUNT(*) n FROM ${T}`);
            if (Number(n)) throw new Error(`No se revierte: ${n} registro(s) de piezas por rollo.`);
            await db.query(`DROP TABLE ${T}`);
        }
        if (await columna('ORDENES_CORTE_ROLLOS', 'piezasRegistradasEn')) {
            await db.query(`ALTER TABLE ORDENES_CORTE_ROLLOS DROP COLUMN motivoFaltantes, DROP COLUMN piezasRegistradasPor, DROP COLUMN piezasRegistradasEn`);
        }
        await db.query(`ALTER TABLE ORDENES_CORTE_ESTADOS MODIFY COLUMN accion ${enumSql(ACCIONES_ANTES)} NOT NULL`);
        console.log('✓ Revertido');
        return;
    }

    if (!(await tabla('ORDENES_CORTE_ROLLOS'))) throw new Error('No existe ORDENES_CORTE_ROLLOS: corre antes npm run db:migrar-ordenes-corte');
    if (await tabla(T)) console.log(`· ${T} ya existe`);
    else {
        await db.query(`CREATE TABLE ${T} (
            idRegistro INT NOT NULL AUTO_INCREMENT,
            idOrdenCorteRollo INT NOT NULL,
            idPieza INT NOT NULL,
            esperadas INT NOT NULL,
            sacadas INT NOT NULL,
            createdAt DATETIME NOT NULL,
            updatedAt DATETIME NOT NULL,
            PRIMARY KEY (idRegistro),
            UNIQUE KEY ordenes_corte_rollos_piezas_uk (idOrdenCorteRollo, idPieza),
            KEY ordenes_corte_rollos_piezas_pieza_idx (idPieza),
            CONSTRAINT ordenes_corte_rollos_piezas_rollo_fk FOREIGN KEY (idOrdenCorteRollo)
                REFERENCES ORDENES_CORTE_ROLLOS (idDetalle) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT ordenes_corte_rollos_piezas_pieza_fk FOREIGN KEY (idPieza)
                REFERENCES ORDENES_CORTE_PIEZAS (idDetalle) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT ordenes_corte_rollos_piezas_ck CHECK (esperadas > 0 AND sacadas >= 0 AND sacadas <= esperadas)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
        console.log(`✓ ${T}`);
    }

    if (await columna('ORDENES_CORTE_ROLLOS', 'piezasRegistradasEn')) console.log('· ORDENES_CORTE_ROLLOS.piezasRegistradasEn ya existe');
    else {
        await db.query(`ALTER TABLE ORDENES_CORTE_ROLLOS
            ADD COLUMN piezasRegistradasEn DATETIME NULL AFTER costo,
            ADD COLUMN piezasRegistradasPor VARCHAR(150) NULL AFTER piezasRegistradasEn,
            ADD COLUMN motivoFaltantes VARCHAR(300) NULL AFTER piezasRegistradasPor`);
        console.log('✓ ORDENES_CORTE_ROLLOS.piezasRegistradasEn, piezasRegistradasPor, motivoFaltantes');
    }

    const accion = await columna('ORDENES_CORTE_ESTADOS', 'accion');
    if (accion?.tipo?.includes("'piezas_registradas'")) console.log("· ORDENES_CORTE_ESTADOS.accion ya tiene 'piezas_registradas'");
    else {
        await db.query(`ALTER TABLE ORDENES_CORTE_ESTADOS MODIFY COLUMN accion ${enumSql(ACCIONES)} NOT NULL`);
        console.log("✓ ORDENES_CORTE_ESTADOS.accion + 'piezas_registradas'");
    }
}

if (process.argv[1]?.endsWith('migracionPiezasRollo.js')) {
    db.authenticate()
        .then(() => migrarPiezasRollo({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
