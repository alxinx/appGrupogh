import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Banco de piezas y paso a confección (decidido con el dueño el 2026-12-20, wiki "Proceso de
// confección", "Después del corte"). "Pasar a proceso de confección" junta las piezas cortadas
// de una prenda (de todas sus telas) más las que esperan en el banco, arma las prendas completas
// según la receta del DXF de la ficha y crea la orden de producción; lo que sobra queda en el
// banco por tela, prenda, color y rollo. ADITIVA e idempotente:
//
//   BANCO_PIEZAS                        lo que hay: una fila por pieza + talla + rollo
//   BANCO_PIEZAS_MOVIMIENTOS            entradas y consumos (append-only con triggers)
//   ORDENES_CORTE_REFERENCIAS.idOrdenProduccionPase   la referencia de un corte ya pasó
//
//   npm run db:migrar-banco-piezas
//   npm run db:migrar-banco-piezas -- --revertir   (solo si el banco nunca se usó)

const uno = async (sql, replacements = {}) => (await db.query(sql, { replacements, type: QueryTypes.SELECT }))[0];
const existeTabla = async (t) => Number((await uno(
    'SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t', { t })).n) > 0;
const existeColumna = async (t, c) => Number((await uno(
    'SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c', { t, c })).n) > 0;

export async function migrarBancoPiezas({ revertir = false } = {}) {
    if (revertir) {
        if (await existeTabla('BANCO_PIEZAS_MOVIMIENTOS')) {
            const { n } = await uno('SELECT COUNT(*) n FROM BANCO_PIEZAS_MOVIMIENTOS');
            if (Number(n)) throw new Error(`No se revierte: el banco tiene ${n} movimiento(s).`);
        }
        await db.query('DROP TRIGGER IF EXISTS BANCO_PIEZAS_MOVIMIENTOS_sin_update');
        await db.query('DROP TRIGGER IF EXISTS BANCO_PIEZAS_MOVIMIENTOS_sin_delete');
        await db.query('DROP TABLE IF EXISTS BANCO_PIEZAS_MOVIMIENTOS');
        await db.query('DROP TABLE IF EXISTS BANCO_PIEZAS');
        if (await existeColumna('ORDENES_CORTE_REFERENCIAS', 'idOrdenProduccionPase')) {
            await db.query('ALTER TABLE ORDENES_CORTE_REFERENCIAS DROP FOREIGN KEY ordenes_corte_ref_pase_fk');
            await db.query('ALTER TABLE ORDENES_CORTE_REFERENCIAS DROP COLUMN idOrdenProduccionPase');
        }
        console.log('✓ Revertido');
        return;
    }

    if (await existeColumna('ORDENES_CORTE_REFERENCIAS', 'idOrdenProduccionPase')) console.log('· ORDENES_CORTE_REFERENCIAS.idOrdenProduccionPase ya existe');
    else {
        await db.query(`ALTER TABLE ORDENES_CORTE_REFERENCIAS
            ADD COLUMN idOrdenProduccionPase CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
            ADD CONSTRAINT ordenes_corte_ref_pase_fk FOREIGN KEY (idOrdenProduccionPase) REFERENCES ORDENES_PRODUCCION (idOrdenProduccion) ON DELETE RESTRICT`);
        console.log('✓ ORDENES_CORTE_REFERENCIAS.idOrdenProduccionPase');
    }

    if (await existeTabla('BANCO_PIEZAS')) console.log('· BANCO_PIEZAS ya existe');
    else {
        await db.query(`CREATE TABLE BANCO_PIEZAS (
            idPiezaBanco CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
            idFicha CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
            idMaterial CHAR(36) NOT NULL,
            nombrePieza VARCHAR(120) NOT NULL,
            talla VARCHAR(20) NOT NULL,
            idAtributoColor INT NULL,
            idRollo CHAR(36) NOT NULL,
            idOrdenCorte CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
            cantidad INT NOT NULL,
            cantidadInicial INT NOT NULL,
            createdAt DATETIME NOT NULL,
            updatedAt DATETIME NOT NULL,
            CONSTRAINT banco_piezas_cantidad_ck CHECK (cantidad >= 0 AND cantidad <= cantidadInicial),
            CONSTRAINT banco_piezas_ficha_fk FOREIGN KEY (idFicha) REFERENCES FICHAS_CONFECCION (idFicha) ON DELETE RESTRICT,
            CONSTRAINT banco_piezas_material_fk FOREIGN KEY (idMaterial) REFERENCES MATERIAL (idMaterial) ON DELETE RESTRICT,
            CONSTRAINT banco_piezas_color_fk FOREIGN KEY (idAtributoColor) REFERENCES ATRIBUTOS (idAtributo) ON DELETE RESTRICT,
            CONSTRAINT banco_piezas_rollo_fk FOREIGN KEY (idRollo) REFERENCES INSUMOS_ROLLOS (idRollo) ON DELETE RESTRICT,
            CONSTRAINT banco_piezas_corte_fk FOREIGN KEY (idOrdenCorte) REFERENCES ORDENES_CORTE (idOrdenCorte) ON DELETE RESTRICT,
            KEY banco_piezas_ficha_ix (idFicha, cantidad)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
        console.log('✓ BANCO_PIEZAS');
    }

    if (await existeTabla('BANCO_PIEZAS_MOVIMIENTOS')) console.log('· BANCO_PIEZAS_MOVIMIENTOS ya existe');
    else {
        await db.query(`CREATE TABLE BANCO_PIEZAS_MOVIMIENTOS (
            idMovimiento INT AUTO_INCREMENT PRIMARY KEY,
            idPiezaBanco CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
            tipo ENUM('entrada', 'consumo') NOT NULL,
            cantidad INT NOT NULL,
            idOrdenProduccion CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
            idUsuario CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
            nombreUsuario VARCHAR(160) NULL,
            createdAt DATETIME NOT NULL,
            CONSTRAINT banco_mov_cantidad_ck CHECK (cantidad > 0),
            CONSTRAINT banco_mov_pieza_fk FOREIGN KEY (idPiezaBanco) REFERENCES BANCO_PIEZAS (idPiezaBanco) ON DELETE RESTRICT,
            CONSTRAINT banco_mov_op_fk FOREIGN KEY (idOrdenProduccion) REFERENCES ORDENES_PRODUCCION (idOrdenProduccion) ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
        console.log('✓ BANCO_PIEZAS_MOVIMIENTOS');
    }
    // Los triggers aparte: una tabla clonada (la base de pruebas) llega sin ellos.
    for (const op of ['UPDATE', 'DELETE']) {
        const nombre = `BANCO_PIEZAS_MOVIMIENTOS_sin_${op.toLowerCase()}`;
        const { n } = await uno('SELECT COUNT(*) n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = :nombre', { nombre });
        if (Number(n)) continue;
        await db.query(`CREATE TRIGGER ${nombre} BEFORE ${op} ON BANCO_PIEZAS_MOVIMIENTOS
            FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'BANCO_PIEZAS_MOVIMIENTOS es append-only'`);
        console.log(`✓ ${nombre} (append-only)`);
    }
}

if (process.argv[1]?.endsWith('migracionBancoPiezas.js')) {
    db.authenticate()
        .then(() => migrarBancoPiezas({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
