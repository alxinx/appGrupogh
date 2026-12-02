import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { DespachoProveedorEstado } from '../models/index.js';
import { migrarTablaAppendOnly } from './tablaAppendOnly.js';

dotenv.config();

// Portal de pedidos de tela para proveedores (decidido con el dueño el 2026-11-25).
// ADITIVA e idempotente:
//
//   Entrega 1
//   ORDENES_COMPRA_ACCESOS               nueva: enlaces del portal (solo el SHA-256 del token)
//   ORDENES_COMPRA_HISTORIAL.accion      + 'enlace_proveedor' (al final del ENUM)
//
//   Entrega 2
//   DESPACHOS_PROVEEDOR                  nueva: despacho declarado por el proveedor
//   DESPACHOS_PROVEEDOR_ROLLOS           nueva: sus rollos (peso, metros, código)
//   DESPACHOS_PROVEEDOR_ESTADOS          nueva, append-only (triggers)
//   ORDENES_COMPRA_HISTORIAL.accion      + 'despacho_proveedor'
//   ORDENES_COMPRA_HISTORIAL.idUsuario   NULL permitido: lo que hace el proveedor no tiene usuario
//
//   Copiar enlace (2026-11-26)
//   ORDENES_COMPRA_ACCESOS.tokenCifrado  nueva, NULL: el enlace cifrado (helpers/cifrado.js)
//
//   Valor por kilo declarado (2026-11-26)
//   DESPACHOS_PROVEEDOR_ROLLOS.valorKg   nueva, DECIMAL(15,2) NULL, CHECK > 0
//
//   Etiqueta del rollo antes de recibir (2026-11-26)
//   DESPACHOS_PROVEEDOR_ROLLOS.codigoRollo  nueva, VARCHAR(20) NULL UNIQUE: el código R-N
//   reservado. Los rollos de despachos ya enviados reciben el suyo aquí.
//
//   npm run db:migrar-portal-proveedores
//   npm run db:migrar-portal-proveedores -- --revertir     (solo si nunca se envió un enlace)

const REVERTIR = process.argv.includes('--revertir');
const TABLA = 'ORDENES_COMPRA_ACCESOS';
const ACCIONES_ANTES = ['creacion', 'edicion', 'conversion', 'recepcion'];
const ACCIONES = [...ACCIONES_ANTES, 'enlace_proveedor', 'despacho_proveedor'];
const TABLAS_DESPACHO = ['DESPACHOS_PROVEEDOR_ESTADOS', 'DESPACHOS_PROVEEDOR_ROLLOS', 'DESPACHOS_PROVEEDOR'];
const MENSAJE_ESTADOS = 'DESPACHOS_PROVEEDOR_ESTADOS es append-only: no se edita ni se borra.';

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

    if (await columna(TABLA, 'tokenCifrado')) {
        console.log(`· ${TABLA}.tokenCifrado ya existe`);
    } else {
        await db.query(`ALTER TABLE ${TABLA} ADD COLUMN tokenCifrado VARCHAR(160) NULL AFTER tokenHash`);
        console.log(`✓ ${TABLA}.tokenCifrado agregada`);
    }

    const accion = await columna('ORDENES_COMPRA_HISTORIAL', 'accion');
    if (ACCIONES.every(a => accion.tipo.includes(`'${a}'`))) {
        console.log('· ORDENES_COMPRA_HISTORIAL.accion ya tiene las acciones del portal');
    } else {
        await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN accion ${enumSql(ACCIONES)} NOT NULL`);
        console.log("✓ ORDENES_COMPRA_HISTORIAL.accion + 'enlace_proveedor', 'despacho_proveedor'");
    }

    // ── Entrega 2: despachos ──
    const usuario = await uno(
        `SELECT IS_NULLABLE nulo, COLLATION_NAME coll FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ORDENES_COMPRA_HISTORIAL' AND COLUMN_NAME = 'idUsuario'`);
    if (usuario.nulo === 'YES') {
        console.log('· ORDENES_COMPRA_HISTORIAL.idUsuario ya admite NULL');
    } else {
        // MODIFY conserva la FK a USUARIOS: mismo tipo y misma collation, solo cambia NULL.
        await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN idUsuario CHAR(36) COLLATE ${usuario.coll} NULL`);
        console.log('✓ ORDENES_COMPRA_HISTORIAL.idUsuario admite NULL');
    }

    await crear('DESPACHOS_PROVEEDOR', `
        CREATE TABLE DESPACHOS_PROVEEDOR (
            idDespacho      CHAR(36) COLLATE ${ref.coll} NOT NULL,
            idOrdenCompra   CHAR(36) COLLATE ${ref.coll} NOT NULL,
            numero          INT UNSIGNED NOT NULL,
            estado          ENUM('borrador','enviado') NOT NULL DEFAULT 'borrador',
            firmadoPor      VARCHAR(120) NULL,
            enviadoEn       DATETIME NULL,
            createdAt       DATETIME NOT NULL,
            updatedAt       DATETIME NOT NULL,
            PRIMARY KEY (idDespacho),
            UNIQUE KEY despachos_orden_numero_uq (idOrdenCompra, numero),
            CONSTRAINT despachos_orden_fk FOREIGN KEY (idOrdenCompra)
                REFERENCES ORDENES_COMPRA (idOrdenCompra) ON UPDATE CASCADE ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await crear('DESPACHOS_PROVEEDOR_ROLLOS', `
        CREATE TABLE DESPACHOS_PROVEEDOR_ROLLOS (
            idRolloDeclarado     INT NOT NULL AUTO_INCREMENT,
            idDespacho           CHAR(36) COLLATE ${ref.coll} NOT NULL,
            idDetalleOrdenCompra INT NOT NULL,
            consecutivo          INT UNSIGNED NOT NULL,
            pesoKg               DECIMAL(10,3) NOT NULL,
            metrajeCm            DECIMAL(15,4) NULL,
            codigoProveedor      VARCHAR(40) NULL,
            createdAt            DATETIME NOT NULL,
            updatedAt            DATETIME NOT NULL,
            PRIMARY KEY (idRolloDeclarado),
            KEY despachos_rollos_despacho_idx (idDespacho),
            CONSTRAINT despachos_rollos_despacho_fk FOREIGN KEY (idDespacho)
                REFERENCES DESPACHOS_PROVEEDOR (idDespacho) ON UPDATE CASCADE ON DELETE CASCADE,
            CONSTRAINT despachos_rollos_linea_fk FOREIGN KEY (idDetalleOrdenCompra)
                REFERENCES DETALLES_ORDEN_COMPRA (idDetalleOrdenCompra) ON UPDATE CASCADE ON DELETE RESTRICT,
            CONSTRAINT despachos_rollos_peso_ck CHECK (pesoKg > 0),
            CONSTRAINT despachos_rollos_metraje_ck CHECK (metrajeCm IS NULL OR metrajeCm > 0)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await crear('DESPACHOS_PROVEEDOR_ESTADOS', `
        CREATE TABLE DESPACHOS_PROVEEDOR_ESTADOS (
            idRegistro  INT NOT NULL AUTO_INCREMENT,
            idDespacho  CHAR(36) COLLATE ${ref.coll} NOT NULL,
            accion      ENUM('guardado','excel','enviado') NOT NULL,
            resumen     VARCHAR(300) NOT NULL,
            firmadoPor  VARCHAR(120) NULL,
            ip          VARCHAR(64) NULL,
            navegador   VARCHAR(300) NULL,
            createdAt   DATETIME NOT NULL,
            PRIMARY KEY (idRegistro),
            KEY despachos_estados_despacho_idx (idDespacho),
            CONSTRAINT despachos_estados_despacho_fk FOREIGN KEY (idDespacho)
                REFERENCES DESPACHOS_PROVEEDOR (idDespacho) ON UPDATE CASCADE ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    if (await columna('DESPACHOS_PROVEEDOR_ROLLOS', 'valorKg')) {
        console.log('· DESPACHOS_PROVEEDOR_ROLLOS.valorKg ya existe');
    } else {
        await db.query(`ALTER TABLE DESPACHOS_PROVEEDOR_ROLLOS
            ADD COLUMN valorKg DECIMAL(15,2) NULL AFTER pesoKg,
            ADD CONSTRAINT despachos_rollos_valor_ck CHECK (valorKg IS NULL OR valorKg > 0)`);
        console.log('✓ DESPACHOS_PROVEEDOR_ROLLOS.valorKg agregada');
    }

    if (await columna('DESPACHOS_PROVEEDOR_ROLLOS', 'codigoRollo')) {
        console.log('· DESPACHOS_PROVEEDOR_ROLLOS.codigoRollo ya existe');
    } else {
        await db.query(`ALTER TABLE DESPACHOS_PROVEEDOR_ROLLOS
            ADD COLUMN codigoRollo VARCHAR(20) NULL AFTER consecutivo,
            ADD UNIQUE KEY despachos_rollos_codigo_uq (codigoRollo)`);
        console.log('✓ DESPACHOS_PROVEEDOR_ROLLOS.codigoRollo agregada');
    }
    // Los rollos de despachos ya enviados toman su código (solo llena la columna nueva).
    const { reservarCodigosRollos } = await import('../helpers/despachosProveedor.js');
    const sinCodigo = await db.query(`SELECT r.idRolloDeclarado FROM DESPACHOS_PROVEEDOR_ROLLOS r
        JOIN DESPACHOS_PROVEEDOR d ON d.idDespacho = r.idDespacho
        WHERE d.estado = 'enviado' AND r.codigoRollo IS NULL
        ORDER BY d.enviadoEn, d.numero, r.idDetalleOrdenCompra, r.consecutivo`, { type: QueryTypes.SELECT });
    if (sinCodigo.length) {
        await db.transaction(t => reservarCodigosRollos(sinCodigo.map(r => r.idRolloDeclarado), t));
        console.log(`✓ ${sinCodigo.length} rollo(s) declarados con su código reservado`);
    }

    // La tabla ya existe: esto solo pone los dos triggers que la sellan.
    await migrarTablaAppendOnly({ modelo: DespachoProveedorEstado, tabla: 'DESPACHOS_PROVEEDOR_ESTADOS', mensaje: MENSAJE_ESTADOS, argv: [] });
}

async function crear(tabla, sql) {
    if (await existeTabla(tabla)) { console.log(`· ${tabla} ya existe`); return; }
    await db.query(sql);
    console.log(`✓ ${tabla} creada`);
}

async function revertir() {
    for (const t of TABLAS_DESPACHO) {
        if (!(await existeTabla(t))) continue;
        const { n } = await uno(`SELECT COUNT(*) n FROM ${t}`);
        if (n > 0) { console.error(`✗ ABORTADO: ${t} tiene ${n} fila(s): son declaraciones de proveedores.`); return 1; }
    }
    for (const tg of ['DESPACHOS_PROVEEDOR_ESTADOS_sin_update', 'DESPACHOS_PROVEEDOR_ESTADOS_sin_delete']) await db.query(`DROP TRIGGER IF EXISTS \`${tg}\``);
    for (const t of TABLAS_DESPACHO) {
        if (await existeTabla(t)) { await db.query(`DROP TABLE ${t}`); console.log(`✓ ${t} eliminada`); }
    }
    const sinUsuario = await uno('SELECT COUNT(*) n FROM ORDENES_COMPRA_HISTORIAL WHERE idUsuario IS NULL');
    if (sinUsuario.n === 0) {
        const { coll } = await columna('ORDENES_COMPRA_HISTORIAL', 'idUsuario');
        await db.query(`ALTER TABLE ORDENES_COMPRA_HISTORIAL MODIFY COLUMN idUsuario CHAR(36) COLLATE ${coll} NOT NULL`);
        console.log('✓ ORDENES_COMPRA_HISTORIAL.idUsuario vuelve a NOT NULL');
    }

    const usado = await uno("SELECT COUNT(*) n FROM ORDENES_COMPRA_HISTORIAL WHERE accion IN ('enlace_proveedor', 'despacho_proveedor')");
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
