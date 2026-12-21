import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const existe = async (tipo, tabla, columna) => Number((await uno(
    `SELECT COUNT(*) n FROM information_schema.${tipo}
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tabla${columna ? ' AND COLUMN_NAME = :columna' : ''}`,
    { tabla, ...(columna ? { columna } : {}) })).n) > 0;
const collation = async (tabla, columna) => {
    const fila = await uno(
        `SELECT COLLATION_NAME coll FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tabla AND COLUMN_NAME = :columna`,
        { tabla, columna }
    );
    if (!fila?.coll) throw new Error(`No se pudo leer la collation de ${tabla}.${columna}`);
    return fila.coll;
};
const uuid = (coll) => `CHAR(36) CHARACTER SET utf8mb4 COLLATE ${coll}`;

export async function migrarAsignacionConfeccionistasOrdenes({ revertir = false } = {}) {
    if (revertir) {
        const tablas = ['ORDENES_PRODUCCION_TALLERES_CANTIDADES', 'ORDENES_PRODUCCION_TALLERES'];
        for (const tabla of tablas) {
            if (await existe('TABLES', tabla)) {
                const { n } = await uno(`SELECT COUNT(*) n FROM ${tabla}`);
                if (Number(n)) throw new Error(`No se revierte: ${tabla} tiene ${n} fila(s).`);
            }
        }
        const columnasPresentes = [];
        for (const columna of ['latitud', 'longitud']) {
            if (await existe('COLUMNS', 'PROVEDORES', columna)) columnasPresentes.push(columna);
        }
        if (columnasPresentes.length) {
            const condicion = columnasPresentes.map(columna => `${columna} IS NOT NULL`).join(' OR ');
            const { n } = await uno(`SELECT COUNT(*) n FROM PROVEDORES WHERE ${condicion}`);
            if (Number(n)) throw new Error('No se revierten las coordenadas porque ya hay proveedores ubicados.');
        }
        for (const tabla of tablas) if (await existe('TABLES', tabla)) await db.query(`DROP TABLE ${tabla}`);
        if (columnasPresentes.length) {
            await db.query(`ALTER TABLE PROVEDORES ${columnasPresentes.map(columna => `DROP COLUMN ${columna}`).join(', ')}`);
        }
        console.log('✓ Revertida la asignación de confeccionistas por orden');
        return;
    }

    if (!(await existe('COLUMNS', 'PROVEDORES', 'latitud'))) {
        await db.query('ALTER TABLE PROVEDORES ADD COLUMN latitud DECIMAL(10,7) NULL');
        console.log('✓ PROVEDORES.latitud');
    }
    if (!(await existe('COLUMNS', 'PROVEDORES', 'longitud'))) {
        await db.query('ALTER TABLE PROVEDORES ADD COLUMN longitud DECIMAL(10,7) NULL');
        console.log('✓ PROVEDORES.longitud');
    }

    const [collOrden, collProveedor] = await Promise.all([
        collation('ORDENES_PRODUCCION', 'idOrdenProduccion'),
        collation('PROVEDORES', 'idProveedor')
    ]);
    if (!(await existe('TABLES', 'ORDENES_PRODUCCION_TALLERES'))) {
        await db.query(`CREATE TABLE ORDENES_PRODUCCION_TALLERES (
            idDetalle INT NOT NULL AUTO_INCREMENT,
            idOrdenProduccion ${uuid(collOrden)} NOT NULL,
            idProveedor ${uuid(collProveedor)} NOT NULL,
            orden INT NOT NULL,
            createdAt DATETIME NOT NULL,
            updatedAt DATETIME NOT NULL,
            PRIMARY KEY (idDetalle),
            UNIQUE KEY ordenes_produccion_talleres_orden_proveedor_uk (idOrdenProduccion, idProveedor),
            INDEX ordenes_produccion_talleres_proveedor_ix (idProveedor),
            CONSTRAINT ordenes_produccion_talleres_orden_fk FOREIGN KEY (idOrdenProduccion) REFERENCES ORDENES_PRODUCCION(idOrdenProduccion) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT ordenes_produccion_talleres_proveedor_fk FOREIGN KEY (idProveedor) REFERENCES PROVEDORES(idProveedor) ON DELETE RESTRICT ON UPDATE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        console.log('✓ ORDENES_PRODUCCION_TALLERES');
    }

    if (!(await existe('TABLES', 'ORDENES_PRODUCCION_TALLERES_CANTIDADES'))) {
        await db.query(`CREATE TABLE ORDENES_PRODUCCION_TALLERES_CANTIDADES (
            idDetalle INT NOT NULL AUTO_INCREMENT,
            idTaller INT NOT NULL,
            idAtributoColor INT NOT NULL,
            talla VARCHAR(20) NOT NULL,
            cantidad INT NOT NULL,
            createdAt DATETIME NOT NULL,
            updatedAt DATETIME NOT NULL,
            PRIMARY KEY (idDetalle),
            UNIQUE KEY ordenes_produccion_talleres_cantidades_uk (idTaller, idAtributoColor, talla),
            CONSTRAINT ordenes_produccion_talleres_cantidades_taller_fk FOREIGN KEY (idTaller) REFERENCES ORDENES_PRODUCCION_TALLERES(idDetalle) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT ordenes_produccion_talleres_cantidades_color_fk FOREIGN KEY (idAtributoColor) REFERENCES ATRIBUTOS(idAtributo) ON DELETE RESTRICT ON UPDATE CASCADE,
            CONSTRAINT ordenes_produccion_talleres_cantidades_ck CHECK (cantidad > 0)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        console.log('✓ ORDENES_PRODUCCION_TALLERES_CANTIDADES');
    }
}

if (process.argv[1]?.endsWith('migracionAsignacionConfeccionistasOrdenes.js')) {
    db.authenticate()
        .then(() => migrarAsignacionConfeccionistasOrdenes({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
