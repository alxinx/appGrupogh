import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';

dotenv.config();

// Recurso de permiso "Banco de piezas" (pedido por el dueño el 2026-12-20), para dárselo a un
// empleado sin darle todo Insumos. Mismo patrón que migracionPermisosProduccion.js:
// tipo='administrativo'; el folder es lo que permisosAdmin.js usa para abrir la página
// (/admin/insumos/banco-piezas). Sus acciones son las de siempre (CREATE, READ, EDIT, DELETE):
// la ficha del empleado, en Personal, las ofrece solas. Hoy solo hay pantalla de consulta
// (READ); las piezas entran y salen con "Pasar a proceso de confección" (permiso Procesos).
//
// No se le asigna a nadie: es un módulo sin dueño, así que lo puede otorgar quien tenga el
// permiso de Personal (verificarPermisosAsignables, helpers/empleados.js).
//
//   npm run db:migrar-permiso-banco-piezas
//   npm run db:migrar-permiso-banco-piezas -- --revertir   (solo si nadie lo tiene asignado)

export const RECURSO_BANCO_PIEZAS = 'Banco de piezas';
const FOLDER = '/insumos/banco-piezas';

export async function migrarPermisoBancoPiezas({ revertir = false } = {}) {
    const [existente] = await db.query(
        "SELECT idRecurso FROM PERMISOS_RECURSOS WHERE tipo = 'administrativo' AND nombreRecurso = :n",
        { replacements: { n: RECURSO_BANCO_PIEZAS }, type: QueryTypes.SELECT });
    if (revertir) {
        if (!existente) return console.log(`· "${RECURSO_BANCO_PIEZAS}" no existe`);
        const [{ n }] = await db.query('SELECT COUNT(*) n FROM USER_PERMISOS WHERE idRecurso = :id',
            { replacements: { id: existente.idRecurso }, type: QueryTypes.SELECT });
        if (Number(n)) throw new Error(`No se revierte: ${n} permiso(s) asignados a empleados. Quítalos primero desde Personal.`);
        await db.query('DELETE FROM PERMISOS_RECURSOS WHERE idRecurso = :id', { replacements: { id: existente.idRecurso } });
        return console.log(`✓ Recurso "${RECURSO_BANCO_PIEZAS}" eliminado`);
    }
    if (existente) return console.log(`· El recurso "${RECURSO_BANCO_PIEZAS}" ya existe`);
    await db.query(
        "INSERT INTO PERMISOS_RECURSOS (idRecurso, nombreRecurso, tipo, folder, createdAt) VALUES (UUID(), :n, 'administrativo', :f, NOW())",
        { replacements: { n: RECURSO_BANCO_PIEZAS, f: FOLDER } });
    console.log(`✓ Recurso "${RECURSO_BANCO_PIEZAS}" creado (folder ${FOLDER}). Nadie lo tiene: se otorga desde Personal.`);
}

if (process.argv[1]?.endsWith('migracionPermisoBancoPiezas.js')) {
    db.authenticate()
        .then(() => migrarPermisoBancoPiezas({ revertir: process.argv.includes('--revertir') }))
        .then(() => process.exit(0))
        .catch((e) => { console.error('✗ Migración fallida:', e.message); process.exit(1); });
}
