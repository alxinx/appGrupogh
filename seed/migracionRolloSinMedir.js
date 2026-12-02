import dotenv from 'dotenv';
import db from '../config/bd.js';
import { QueryTypes } from 'sequelize';

dotenv.config();

// Rollo "sin medir" (decidido con el dueño el 2026-12-01). Una tela pedida POR ROLLO se recibe
// confirmando con un interruptor cada rollo que el proveedor declaró (con sus kilos); los
// metros se miden después, al usarlo en un corte. Hasta entonces el rollo no tiene capa de
// inventario: guarda su peso, la línea de compra y su costo, y al medirlo nace su capa en cm.
//
//   INSUMOS_ROLLOS: idCapa, metrajeInicialCm y metrajeActualCm aceptan NULL; nuevas pesoKg,
//   idDetalleOrdenCompra (FK), costoRollo, ivaRollo y medidoEn.
//   INSUMOS_ROLLOS_ESTADOS.accion suma 'medido'.
//
// Aditiva e idempotente. --revertir se niega si hay rollos sin medir.
//
//   npm run db:migrar-rollo-sin-medir
//   node ./seed/migracionRolloSinMedir.js --revertir

const T = 'INSUMOS_ROLLOS';
const ACCIONES = "'recibido','tendido','listo_adelantado','tendido_deshecho','ajuste_salida','corte'";

const columna = async (tabla, col) => (await db.query(
    `SELECT IS_NULLABLE n, COLUMN_TYPE tipo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c`,
    { replacements: { t: tabla, c: col }, type: QueryTypes.SELECT }))[0];

const existeRestriccion = async (nombre) => (await db.query(
    `SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND CONSTRAINT_NAME = :n`,
    { replacements: { t: T, n: nombre }, type: QueryTypes.SELECT })).length > 0;

const run = async () => {
    await db.authenticate();

    if (process.argv.includes('--revertir')) {
        const [{ n }] = await db.query(`SELECT COUNT(*) n FROM ${T} WHERE metrajeInicialCm IS NULL`, { type: QueryTypes.SELECT });
        if (Number(n)) {
            console.error(`✗ No se revierte: hay ${n} rollo(s) sin medir.`);
            process.exit(1);
        }
        if (await existeRestriccion('insumos_rollos_medicion_ck')) await db.query(`ALTER TABLE ${T} DROP CHECK insumos_rollos_medicion_ck`);
        if (await existeRestriccion('insumos_rollos_detalle_fk')) await db.query(`ALTER TABLE ${T} DROP FOREIGN KEY insumos_rollos_detalle_fk`);
        for (const c of ['pesoKg', 'idDetalleOrdenCompra', 'costoRollo', 'ivaRollo', 'medidoEn']) {
            if (await columna(T, c)) await db.query(`ALTER TABLE ${T} DROP COLUMN ${c}`);
        }
        const tipoCapa = (await columna(T, 'idCapa')).tipo;
        await db.query(`ALTER TABLE ${T} MODIFY idCapa ${tipoCapa} NOT NULL, MODIFY metrajeInicialCm DECIMAL(15,4) NOT NULL, MODIFY metrajeActualCm DECIMAL(15,4) NOT NULL`);
        const [{ m }] = await db.query("SELECT COUNT(*) m FROM INSUMOS_ROLLOS_ESTADOS WHERE accion = 'medido'", { type: QueryTypes.SELECT });
        if (Number(m)) console.log(`· INSUMOS_ROLLOS_ESTADOS conserva 'medido': hay ${m} constancia(s) con esa acción`);
        else await db.query(`ALTER TABLE INSUMOS_ROLLOS_ESTADOS MODIFY accion ENUM(${ACCIONES}) NOT NULL`);
        console.log('✓ Revertido');
        process.exit(0);
    }

    const capa = await columna(T, 'idCapa');
    if (capa.n === 'YES') console.log('· idCapa ya acepta NULL');
    else {
        // El tipo (con su collation) se conserva tal cual: la FK a INSUMOS_CAPAS lo exige.
        await db.query(`ALTER TABLE ${T} MODIFY idCapa ${capa.tipo} NULL, MODIFY metrajeInicialCm DECIMAL(15,4) NULL, MODIFY metrajeActualCm DECIMAL(15,4) NULL`);
        console.log('✓ idCapa, metrajeInicialCm y metrajeActualCm aceptan NULL (rollo sin medir)');
    }

    const nuevas = [
        ['pesoKg', 'DECIMAL(10,3) NULL AFTER metrajeActualCm'],
        ['idDetalleOrdenCompra', 'INT NULL AFTER pesoKg'],
        ['costoRollo', 'DECIMAL(15,4) NULL AFTER idDetalleOrdenCompra'],
        ['ivaRollo', 'DECIMAL(15,4) NULL AFTER costoRollo'],
        ['medidoEn', 'DATETIME NULL AFTER ivaRollo']
    ];
    for (const [c, def] of nuevas) {
        if (await columna(T, c)) console.log(`· ${c} ya existe`);
        else { await db.query(`ALTER TABLE ${T} ADD COLUMN ${c} ${def}`); console.log(`✓ ${c} agregada`); }
    }

    if (await existeRestriccion('insumos_rollos_detalle_fk')) console.log('· FK a DETALLES_ORDEN_COMPRA ya existe');
    else {
        await db.query(`ALTER TABLE ${T} ADD CONSTRAINT insumos_rollos_detalle_fk FOREIGN KEY (idDetalleOrdenCompra) REFERENCES DETALLES_ORDEN_COMPRA(idDetalleOrdenCompra)`);
        console.log('✓ FK insumos_rollos_detalle_fk');
    }

    // Medido o sin medir, nunca a medias: los dos metrajes van juntos y uno sin medir tiene
    // que traer su costo (de ahí sale el de su capa al medirlo). idCapa no entra al CHECK:
    // MySQL no deja usar en un CHECK una columna con FK en cascada.
    if (await existeRestriccion('insumos_rollos_medicion_ck')) console.log('· CHECK insumos_rollos_medicion_ck ya existe');
    else {
        await db.query(`ALTER TABLE ${T} ADD CONSTRAINT insumos_rollos_medicion_ck CHECK (
            (metrajeInicialCm IS NULL) = (metrajeActualCm IS NULL)
            AND (metrajeInicialCm IS NOT NULL OR (costoRollo IS NOT NULL AND pesoKg > 0)))`);
        console.log('✓ CHECK insumos_rollos_medicion_ck');
    }

    const accion = await columna('INSUMOS_ROLLOS_ESTADOS', 'accion');
    if (accion.tipo.includes("'medido'")) console.log("· INSUMOS_ROLLOS_ESTADOS.accion ya tiene 'medido'");
    else {
        await db.query(`ALTER TABLE INSUMOS_ROLLOS_ESTADOS MODIFY accion ENUM(${ACCIONES},'medido') NOT NULL`);
        console.log("✓ INSUMOS_ROLLOS_ESTADOS.accion suma 'medido'");
    }
    process.exit(0);
};

run().catch((e) => { console.error('Migración fallida:', e); process.exit(1); });
