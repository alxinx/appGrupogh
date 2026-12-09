import dotenv from 'dotenv';
import db from '../config/bd.js';
import { QueryTypes } from 'sequelize';
import { codigoLote } from '../helpers/rollosTela.js';

dotenv.config();

// Panel de corte y tendido (decidido con el dueño el 2026-12-01):
//   - MESAS_CORTE: catálogo de mesas. Al tender un lote se elige la mesa; una mesa ocupada no
//     recibe otro lote hasta que sus rollos salgan (cortados o deshecho el tendido).
//   - INSUMOS_ROLLOS.lote: el lote es la tela + color de una recepción (los rollos de una
//     misma línea que entraron juntos), con código LOT-AAAA-NNN (SECUENCIAS 'lote_tela').
//   - INSUMOS_ROLLOS.anchoCm: el ancho medido al tender. INSUMOS_ROLLOS.idMesa: dónde está tendido.
//   - INSUMOS_ROLLOS.listoProgramado (2026-12-02): cuándo quedaba listo según el reposo del
//     tendido; "Finalizar extendido" mueve listoDesde y no esto, así se sabe cuánto se adelantó.
//   - DESPACHOS_PROVEEDOR_ROLLOS.lote (2026-12-02): el lote se reserva al enviar el despacho,
//     para que salga en la conciliación, la recepción y la etiqueta antes de recibir.
//
// Aditiva e idempotente. Siembra Mesa 01…04 si el catálogo está vacío y le pone lote a los
// rollos ya recibidos (por línea de compra y momento de entrada). --revertir se niega si hay
// rollos en una mesa.
//
//   npm run db:migrar-mesas-corte
//   node ./seed/migracionMesasCorte.js --revertir

const T = 'INSUMOS_ROLLOS';
const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const existeTabla = async (t) => Boolean(await uno('SELECT 1 x FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t', { t }));
const existeColumna = async (t, c) => Boolean(await uno('SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c', { t, c }));
const existeRestriccion = async (t, n) => Boolean(await uno('SELECT 1 x FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND CONSTRAINT_NAME = :n', { t, n }));
const existeIndice = async (t, n) => Boolean(await uno('SELECT 1 x FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND INDEX_NAME = :n', { t, n }));

const run = async () => {
    await db.authenticate();

    if (process.argv.includes('--revertir')) {
        const ocupados = await uno(`SELECT COUNT(*) n FROM ${T} WHERE idMesa IS NOT NULL`);
        if (Number(ocupados.n)) { console.error(`✗ No se revierte: hay ${ocupados.n} rollo(s) en una mesa.`); process.exit(1); }
        if (await existeRestriccion(T, 'insumos_rollos_mesa_fk')) await db.query(`ALTER TABLE ${T} DROP FOREIGN KEY insumos_rollos_mesa_fk`);
        if (await existeRestriccion(T, 'insumos_rollos_ancho_ck')) await db.query(`ALTER TABLE ${T} DROP CHECK insumos_rollos_ancho_ck`);
        for (const i of ['insumos_rollos_lote_idx', 'insumos_rollos_mesa_idx']) if (await existeIndice(T, i)) await db.query(`ALTER TABLE ${T} DROP INDEX ${i}`);
        for (const c of ['lote', 'anchoCm', 'idMesa', 'listoProgramado']) if (await existeColumna(T, c)) await db.query(`ALTER TABLE ${T} DROP COLUMN ${c}`);
        if (await existeColumna('DESPACHOS_PROVEEDOR_ROLLOS', 'lote')) await db.query('ALTER TABLE DESPACHOS_PROVEEDOR_ROLLOS DROP COLUMN lote');
        if (await existeTabla('MESAS_CORTE')) await db.query('DROP TABLE MESAS_CORTE');
        await db.query("DELETE FROM SECUENCIAS WHERE nombre = 'lote_tela'");
        console.log('✓ Revertido');
        process.exit(0);
    }

    if (await existeTabla('MESAS_CORTE')) console.log('· MESAS_CORTE ya existe');
    else {
        await db.query(`
            CREATE TABLE MESAS_CORTE (
                idMesa INT NOT NULL AUTO_INCREMENT,
                nombre VARCHAR(40) NOT NULL,
                activa TINYINT(1) NOT NULL DEFAULT 1,
                orden INT NOT NULL DEFAULT 0,
                createdAt DATETIME NOT NULL,
                updatedAt DATETIME NOT NULL,
                PRIMARY KEY (idMesa),
                UNIQUE KEY mesas_corte_nombre_uk (nombre)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        console.log('✓ MESAS_CORTE creada');
    }
    const { n: mesas } = await uno('SELECT COUNT(*) n FROM MESAS_CORTE');
    if (!Number(mesas)) {
        await db.query(`INSERT INTO MESAS_CORTE (nombre, activa, orden, createdAt, updatedAt) VALUES
            ('Mesa 01', 1, 1, NOW(), NOW()), ('Mesa 02', 1, 2, NOW(), NOW()), ('Mesa 03', 1, 3, NOW(), NOW()), ('Mesa 04', 1, 4, NOW(), NOW())`);
        console.log('✓ Sembradas Mesa 01…04');
    }

    const nuevas = [
        ['lote', 'VARCHAR(20) NULL AFTER codigoRollo'],
        ['anchoCm', 'DECIMAL(8,2) NULL AFTER pesoKg'],
        ['idMesa', 'INT NULL AFTER estado'],
        ['listoProgramado', 'DATETIME NULL AFTER listoDesde']
    ];
    for (const [c, def] of nuevas) {
        if (await existeColumna(T, c)) console.log(`· ${T}.${c} ya existe`);
        else { await db.query(`ALTER TABLE ${T} ADD COLUMN ${c} ${def}`); console.log(`✓ ${T}.${c} agregada`); }
    }
    if (!await existeIndice(T, 'insumos_rollos_lote_idx')) await db.query(`ALTER TABLE ${T} ADD INDEX insumos_rollos_lote_idx (lote)`);
    if (!await existeIndice(T, 'insumos_rollos_mesa_idx')) await db.query(`ALTER TABLE ${T} ADD INDEX insumos_rollos_mesa_idx (idMesa, estado)`);
    if (!await existeRestriccion(T, 'insumos_rollos_mesa_fk')) {
        await db.query(`ALTER TABLE ${T} ADD CONSTRAINT insumos_rollos_mesa_fk FOREIGN KEY (idMesa) REFERENCES MESAS_CORTE(idMesa)`);
        console.log('✓ FK insumos_rollos_mesa_fk');
    }
    if (!await existeRestriccion(T, 'insumos_rollos_ancho_ck')) {
        await db.query(`ALTER TABLE ${T} ADD CONSTRAINT insumos_rollos_ancho_ck CHECK (anchoCm IS NULL OR (anchoCm > 0 AND anchoCm <= 1000))`);
        console.log('✓ CHECK insumos_rollos_ancho_ck');
    }

    // Los tendidos de antes: lo programado es su listoDesde, salvo que ya se hubiera adelantado
    // (ahí lo programado se perdió y queda en NULL).
    const [, prog] = await db.query(`
        UPDATE ${T} r SET r.listoProgramado = r.listoDesde
        WHERE r.estado = 'tendido' AND r.listoProgramado IS NULL AND r.listoDesde IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM INSUMOS_ROLLOS_ESTADOS e WHERE e.idRollo = r.idRollo AND e.accion = 'listo_adelantado' AND e.createdAt >= r.tendidoEn)`);
    console.log(`✓ listoProgramado en ${prog?.affectedRows ?? 0} rollo(s) tendido(s)`);

    // Secuencia de lotes, sembrada en 0 la primera vez.
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('lote_tela', 0)");

    // Lote para los rollos ya recibidos: los de una misma línea de compra que entraron en el
    // mismo segundo son una recepción (crearRollos / crearRollosSinMedir van en una transacción).
    const grupos = await db.query(`
        SELECT COALESCE(r.idDetalleOrdenCompra, c.idDetalleOrdenCompra) idDetalle, r.createdAt, GROUP_CONCAT(r.idRollo) ids
        FROM ${T} r LEFT JOIN INSUMOS_CAPAS c ON c.idCapa = r.idCapa
        WHERE r.lote IS NULL AND COALESCE(r.idDetalleOrdenCompra, c.idDetalleOrdenCompra) IS NOT NULL
        GROUP BY idDetalle, r.createdAt
        ORDER BY r.createdAt, idDetalle`, { type: QueryTypes.SELECT });
    for (const g of grupos) {
        await db.transaction(async (transaction) => {
            await db.query("UPDATE SECUENCIAS SET valor = valor + 1 WHERE nombre = 'lote_tela'", { transaction });
            const [{ valor }] = await db.query("SELECT valor FROM SECUENCIAS WHERE nombre = 'lote_tela'", { type: QueryTypes.SELECT, transaction });
            await db.query(`UPDATE ${T} SET lote = :lote WHERE idRollo IN (:ids)`,
                { replacements: { lote: codigoLote(valor, g.createdAt), ids: g.ids.split(',') }, transaction });
        });
    }
    console.log(grupos.length ? `✓ ${grupos.length} lote(s) asignados a rollos ya recibidos` : '· No había rollos recibidos sin lote');

    // El lote reservado en el despacho declarado.
    const D = 'DESPACHOS_PROVEEDOR_ROLLOS';
    if (await existeColumna(D, 'lote')) console.log(`· ${D}.lote ya existe`);
    else { await db.query(`ALTER TABLE ${D} ADD COLUMN lote VARCHAR(20) NULL AFTER codigoRollo`); console.log(`✓ ${D}.lote agregada`); }
    // Los rollos declarados que ya llegaron toman el lote con que entraron a bodega.
    await db.query(`UPDATE ${D} r JOIN ${T} i ON i.codigoRollo = r.codigoRollo SET r.lote = i.lote WHERE r.lote IS NULL AND i.lote IS NOT NULL`);
    // Los que no han llegado, uno por línea de cada despacho enviado.
    const sinLote = await db.query(`
        SELECT r.idDespacho, r.idDetalleOrdenCompra, GROUP_CONCAT(r.idRolloDeclarado) ids
        FROM ${D} r JOIN DESPACHOS_PROVEEDOR d ON d.idDespacho = r.idDespacho
        WHERE d.estado = 'enviado' AND r.lote IS NULL
        GROUP BY r.idDespacho, r.idDetalleOrdenCompra
        ORDER BY MIN(d.enviadoEn), r.idDetalleOrdenCompra`, { type: QueryTypes.SELECT });
    for (const g of sinLote) {
        await db.transaction(async (transaction) => {
            await db.query("UPDATE SECUENCIAS SET valor = valor + 1 WHERE nombre = 'lote_tela'", { transaction });
            const [{ valor }] = await db.query("SELECT valor FROM SECUENCIAS WHERE nombre = 'lote_tela'", { type: QueryTypes.SELECT, transaction });
            await db.query(`UPDATE ${D} SET lote = :lote WHERE idRolloDeclarado IN (:ids)`,
                { replacements: { lote: codigoLote(valor), ids: g.ids.split(',').map(Number) }, transaction });
        });
    }
    console.log(sinLote.length ? `✓ ${sinLote.length} lote(s) reservados en despachos por recibir` : '· No había despachos por recibir sin lote');
    process.exit(0);
};

if (process.argv[1]?.endsWith('migracionMesasCorte.js')) run().catch((e) => { console.error('Migración fallida:', e); process.exit(1); });
