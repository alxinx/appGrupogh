import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Portal de pedidos de tela para proveedores, entrega 1 (decidido con el dueño el 2026-11-25).
// ADITIVA e idempotente:
//
//   ORDENES_COMPRA_ACCESOS               nueva: enlaces del portal (solo el SHA-256 del token)
//   ORDENES_COMPRA_HISTORIAL.accion      + 'enlace_proveedor' (al final del ENUM)
//
//   npm run db:migrar-portal-proveedores
//   npm run db:migrar-portal-proveedores -- --revertir     (solo si nunca se envió un enlace)

const REVERTIR = process.argv.includes('--revertir');
const TABLA = 'ORDENES_COMPRA_ACCESOS';
const ACCIONES_ANTES = ['creacion', 'edicion', 'conversion', 'recepcion'];
const ACCIONES = [...ACCIONES_ANTES, 'enlace_proveedor'];

const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const existeTabla = async (t) => (await uno(
    'SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t', { t })).n > 0;
const columna = (t, c) => uno(
    `SELECT COLLATION_NAME coll, COLUMN_TYPE tipo FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c`, { t, c });
const enumSql = (valores) => `ENUM(${valores.map(v => `'${v}'`).join(',')})`;

async function migrar() {
    // La FK exige la misma collation que la columna referida (en producción, utf8mb4_bin).
    const ref = await columna('ORDENES_COMPRA', 'idOrdenCompra');
    if (!ref?.coll) throw new Error('No se pudo leer la collation de ORDENES_COMPRA.idOrdenCompra');

    if (await existeTabla(TABLA)) {
        console.log(`· ${TABLA} ya existe`);
    } else {
        await db.query(`
            CREATE TABLE ${TABLA} (
                idAcceso            CHAR(36) COLLATE ${ref.coll} NOT NULL,
                idOrdenCompra       CHAR(36) COLLATE ${ref.coll} NOT NULL,
                tokenHash           CHAR(64) NOT NULL,
                estado              ENUM('vigente','revocado') NOT NULL DEFAULT 'vigente',
                enviadoA            VARCHAR(150) NOT NULL,
                idUsuarioEnvia      CHAR(36) NOT NULL,
                nombreUsuarioEnvia  VARCHAR(150) NULL,
                revocadoEn          DATETIME NULL,
                motivoRevocacion    VARCHAR(300) NULL,
                ultimoUsoEn         DATETIME NULL,
                usos                INT UNSIGNED NOT NULL DEFAULT 0,
                createdAt           DATETIME NOT NULL,
                updatedAt           DATETIME NOT NULL,
                PRIMARY KEY (idAcceso),
                UNIQUE KEY oc_accesos_token_uq (tokenHash),
                KEY oc_accesos_orden_estado_idx (idOrdenCompra, estado),
                CONSTRAINT oc_accesos_orden_fk FOREIGN KEY (idOrdenCompra)
                    REFERENCES ORDENES_COMPRA (idOrdenCompra) ON UPDATE CASCADE ON DELETE RESTRICT
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        console.log(`✓ ${TABLA} creada`);
    }

    const accion = await columna('ORDENES_COMPRA_HISTORIAL', 'accion');
    if (accion.tipo.includes("'enlace_proveedor'")) {
        console.log("· ORDENES_COMPRA_HISTORIAL.accion ya tiene 'enlace_proveedor'");
    } else {
        await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN accion ${enumSql(ACCIONES)} NOT NULL`);
        console.log("✓ ORDENES_COMPRA_HISTORIAL.accion + 'enlace_proveedor'");
    }
}

async function revertir() {
    const usado = await uno("SELECT COUNT(*) n FROM ORDENES_COMPRA_HISTORIAL WHERE accion = 'enlace_proveedor'");
    if (usado.n > 0) {
        console.error(`✗ ABORTADO: ya hay ${usado.n} envío(s) de enlace en el historial de órdenes.`);
        return 1;
    }
    if (await existeTabla(TABLA)) {
        const { n } = await uno(`SELECT COUNT(*) n FROM ${TABLA}`);
        if (n > 0) { console.error(`✗ ABORTADO: ${TABLA} tiene ${n} enlace(s).`); return 1; }
        await db.query(`DROP TABLE ${TABLA}`);
        console.log(`✓ ${TABLA} eliminada`);
    }
    await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN accion ${enumSql(ACCIONES_ANTES)} NOT NULL`);
    console.log("✓ ORDENES_COMPRA_HISTORIAL.accion sin 'enlace_proveedor'");
    return 0;
}

try {
    await db.authenticate();
    const codigo = REVERTIR ? await revertir() : (await migrar(), 0);
    if (!REVERTIR) console.log('\nMigración completada.');
    await db.close();
    process.exit(codigo);
} catch (e) {
    console.error('✗ Error en la migración:', e);
    await db.close().catch(() => {});
    process.exit(1);
}
