import dotenv from 'dotenv';
import db from '../config/bd.js';
import { QueryTypes } from 'sequelize';

dotenv.config();

// Devolver un rollo al recibir la orden (decidido con el dueño el 2026-12-02): el rollo que el
// proveedor declaró no entra a bodega y se le devuelve con un motivo. Queda esperando que el
// proveedor lo reemplace por uno del mismo color (le vuelve el cupo en el portal); si no lo
// reemplaza, se descuenta de la factura.
//
//   DESPACHOS_PROVEEDOR_ROLLOS.devueltoEn        DATETIME NULL: cuándo se devolvió (NULL = no)
//   DESPACHOS_PROVEEDOR_ROLLOS.motivoDevolucion  VARCHAR(300) NULL: el porqué (lo ve el proveedor)
//   DESPACHOS_PROVEEDOR_ROLLOS.devueltoPor       VARCHAR(150) NULL: el empleado que la autorizó
//   DESPACHOS_PROVEEDOR_ROLLOS.decisionProveedor ENUM('reponer','descontar') NULL: lo que eligió
//     el proveedor en su portal (NULL = todavía no elige; mientras tanto se espera el reemplazo)
//   DESPACHOS_PROVEEDOR_ROLLOS.decididoEn        DATETIME NULL
//   ORDENES_COMPRA_HISTORIAL.accion              + 'devolucion'
//   INSUMOS_ROLLOS.estado                        + 'devuelto': un rollo que ya estaba en bodega
//     y el cortador devolvió al tenderlo (panel de corte); sale del inventario
//   INSUMOS_ROLLOS_ESTADOS.accion                + 'devuelto'; estadoAnterior/estadoNuevo + 'devuelto'
//
// Aditiva e idempotente.
//   npm run db:migrar-devolucion-rollos
//   npm run db:migrar-devolucion-rollos -- --revertir   (solo si nunca se devolvió un rollo)

const T = 'DESPACHOS_PROVEEDOR_ROLLOS';
const ACCIONES = ['creacion', 'edicion', 'conversion', 'recepcion', 'enlace_proveedor', 'despacho_proveedor', 'devolucion'];
const enumSql = (valores) => `ENUM(${valores.map(v => `'${v}'`).join(', ')})`;
const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const existeColumna = async (t, c) => Boolean(await uno('SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c', { t, c }));
const tipoColumna = async (t, c) => (await uno('SELECT COLUMN_TYPE tipo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c', { t, c }))?.tipo || '';

const ESTADOS_ROLLO = ['sin_tender', 'tendido', 'en_corte', 'agotado', 'devuelto'];
const ACCIONES_ROLLO = ['recibido', 'tendido', 'listo_adelantado', 'tendido_deshecho', 'ajuste_salida', 'corte', 'medido', 'devuelto'];
// [tabla, columna, valores con el nuevo al final, NULL permitido]
const ENUMS = [
    ['INSUMOS_ROLLOS', 'estado', ESTADOS_ROLLO, "NOT NULL DEFAULT 'sin_tender'"],
    ['INSUMOS_ROLLOS_ESTADOS', 'accion', ACCIONES_ROLLO, 'NOT NULL'],
    ['INSUMOS_ROLLOS_ESTADOS', 'estadoAnterior', ESTADOS_ROLLO, 'NULL'],
    ['INSUMOS_ROLLOS_ESTADOS', 'estadoNuevo', ESTADOS_ROLLO, 'NOT NULL']
];

const NUEVAS = [
    ['devueltoEn', 'DATETIME NULL AFTER valorKg'],
    ['motivoDevolucion', 'VARCHAR(300) NULL AFTER devueltoEn'],
    ['devueltoPor', 'VARCHAR(150) NULL AFTER motivoDevolucion'],
    ['decisionProveedor', "ENUM('reponer', 'descontar') NULL AFTER devueltoPor"],
    ['decididoEn', 'DATETIME NULL AFTER decisionProveedor']
];

export async function migrarDevolucionRollos({ revertir = false } = {}) {
    if (revertir) {
        if (await existeColumna(T, 'devueltoEn')) {
            const { n } = await uno(`SELECT COUNT(*) n FROM ${T} WHERE devueltoEn IS NOT NULL`);
            if (Number(n)) throw new Error(`No se revierte: hay ${n} rollo(s) devueltos.`);
        }
        for (const [c] of [...NUEVAS].reverse()) if (await existeColumna(T, c)) await db.query(`ALTER TABLE ${T} DROP COLUMN ${c}`);
        const { d } = await uno("SELECT COUNT(*) d FROM INSUMOS_ROLLOS WHERE estado = 'devuelto'");
        if (Number(d)) throw new Error(`No se revierte: hay ${d} rollo(s) de bodega devueltos.`);
        for (const [t, c, valores, extra] of ENUMS) await db.query(`ALTER TABLE ${t} MODIFY COLUMN ${c} ${enumSql(valores.slice(0, -1))} ${extra}`);
        const { n } = await uno("SELECT COUNT(*) n FROM ORDENES_COMPRA_HISTORIAL WHERE accion = 'devolucion'");
        if (!Number(n)) await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN accion ${enumSql(ACCIONES.slice(0, -1))} NOT NULL`);
        console.log('✓ Revertido');
        return;
    }
    for (const [c, def] of NUEVAS) {
        if (await existeColumna(T, c)) console.log(`· ${T}.${c} ya existe`);
        else { await db.query(`ALTER TABLE ${T} ADD COLUMN ${c} ${def}`); console.log(`✓ ${T}.${c} agregada`); }
    }
    if ((await tipoColumna('ORDENES_COMPRA_HISTORIAL', 'accion')).includes("'devolucion'")) console.log("· ORDENES_COMPRA_HISTORIAL.accion ya tiene 'devolucion'");
    else {
        await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN accion ${enumSql(ACCIONES)} NOT NULL`);
        console.log("✓ ORDENES_COMPRA_HISTORIAL.accion + 'devolucion'");
    }
    for (const [t, c, valores, extra] of ENUMS) {
        if ((await tipoColumna(t, c)).includes("'devuelto'")) console.log(`· ${t}.${c} ya tiene 'devuelto'`);
        else { await db.query(`ALTER TABLE ${t} MODIFY COLUMN ${c} ${enumSql(valores)} ${extra}`); console.log(`✓ ${t}.${c} + 'devuelto'`); }
    }
}

if (process.argv[1]?.endsWith('migracionDevolucionRollos.js')) {
    db.authenticate()
        .then(() => migrarDevolucionRollos({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('Migración fallida:', e.message); process.exit(1); });
}
