import dotenv from 'dotenv';
import db from '../config/bd.js';
import { QueryTypes } from 'sequelize';
import { INDICE_NOMBRE_MATERIAL } from '../helpers/insumos.js';

dotenv.config();

// El nombre de un material (insumo o tela) es único (decidido con el dueño el 2026-11-30).
// Antes de crear el índice se juntan los espacios repetidos y se recortan los extremos, como
// lo hace normalizarNombreMaterial al guardar. La columna usa utf8mb4_0900_ai_ci, así que el
// índice tampoco distingue mayúsculas ni tildes.
//
// Si ya hay nombres repetidos NO toca nada: los lista y termina con error. Se corrigen a mano
// (renombrando uno de cada par en su perfil) y se vuelve a correr. Aditiva e idempotente.
//
//   npm run db:migrar-material-nombre-unico
//   node ./seed/migracionMaterialNombreUnico.js --revertir   (quita el índice)

const TABLA = 'MATERIAL';

const tieneIndice = async () => (await db.query(
    `SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND INDEX_NAME = :i LIMIT 1`,
    { replacements: { t: TABLA, i: INDICE_NOMBRE_MATERIAL }, type: QueryTypes.SELECT })).length > 0;

const run = async () => {
    await db.authenticate();

    if (process.argv.includes('--revertir')) {
        if (await tieneIndice()) {
            await db.query(`ALTER TABLE ${TABLA} DROP INDEX ${INDICE_NOMBRE_MATERIAL}`);
            console.log(`✓ índice ${INDICE_NOMBRE_MATERIAL} eliminado`);
        } else console.log('· el índice no existe, nada que revertir');
        process.exit(0);
    }

    if (await tieneIndice()) {
        console.log(`· ${TABLA} ya tiene ${INDICE_NOMBRE_MATERIAL}, se omite`);
        process.exit(0);
    }

    const repetidos = await db.query(`
        SELECT LOWER(TRIM(REGEXP_REPLACE(nombre, '[[:space:]]+', ' '))) clave, COUNT(*) n,
               GROUP_CONCAT(CONCAT(codigoMaterial, ' «', nombre, '»') ORDER BY codigoMaterial SEPARATOR ' · ') materiales
        FROM ${TABLA} GROUP BY clave HAVING n > 1`, { type: QueryTypes.SELECT });
    if (repetidos.length) {
        console.error(`✗ Hay ${repetidos.length} nombre(s) repetido(s). Renombra uno de cada grupo y vuelve a correr:`);
        repetidos.forEach(r => console.error(`   ${r.materiales}`));
        process.exit(1);
    }

    const [, meta] = await db.query(
        `UPDATE ${TABLA} SET nombre = TRIM(REGEXP_REPLACE(nombre, '[[:space:]]+', ' ')) WHERE nombre <> TRIM(REGEXP_REPLACE(nombre, '[[:space:]]+', ' '))`);
    console.log(`✓ espacios normalizados en ${meta?.affectedRows ?? 0} nombre(s)`);

    await db.query(`ALTER TABLE ${TABLA} ADD UNIQUE INDEX ${INDICE_NOMBRE_MATERIAL} (nombre)`);
    console.log(`✓ índice único ${INDICE_NOMBRE_MATERIAL} creado en ${TABLA}.nombre`);
    process.exit(0);
};

run().catch((e) => { console.error('Migración fallida:', e); process.exit(1); });
