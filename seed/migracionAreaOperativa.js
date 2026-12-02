import dotenv from 'dotenv';
import db from '../config/bd.js';
import { QueryTypes } from 'sequelize';

dotenv.config();

// Área operativa del empleado y rol OPERADOR (decidido con el dueño el 2026-12-01).
//
// - EMPLEADOS.areaOperativa: sub-área de un cargo 'operario' (corte, confección, despacho).
// - USUARIOS.permisos suma 'OPERADOR': el operario de corte entra al portal del operador.
//
// Aditiva e idempotente. --revertir se niega si ya hay usuarios OPERADOR o empleados con área.
//
//   npm run db:migrar-area-operativa
//   node ./seed/migracionAreaOperativa.js --revertir

const columna = async (tabla, col) => (await db.query(
    `SELECT COLUMN_TYPE tipo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tabla AND COLUMN_NAME = :col`,
    { replacements: { tabla, col }, type: QueryTypes.SELECT }))[0]?.tipo || null;

const ROLES_ANTES = "'ADMIN','STORE','EMPLOYER'";
const ROLES_AHORA = "'ADMIN','STORE','EMPLOYER','OPERADOR'";

const run = async () => {
    await db.authenticate();

    if (process.argv.includes('--revertir')) {
        const [{ n: operadores }] = await db.query(`SELECT COUNT(*) n FROM USUARIOS WHERE permisos = 'OPERADOR'`, { type: QueryTypes.SELECT });
        const conArea = (await columna('EMPLEADOS', 'areaOperativa'))
            ? (await db.query(`SELECT COUNT(*) n FROM EMPLEADOS WHERE areaOperativa IS NOT NULL`, { type: QueryTypes.SELECT }))[0].n
            : 0;
        if (Number(operadores) || Number(conArea)) {
            console.error(`✗ No se revierte: hay ${operadores} usuario(s) OPERADOR y ${conArea} empleado(s) con área operativa.`);
            process.exit(1);
        }
        if (await columna('EMPLEADOS', 'areaOperativa')) {
            await db.query(`ALTER TABLE EMPLEADOS DROP COLUMN areaOperativa`);
            console.log('✓ EMPLEADOS.areaOperativa eliminada');
        }
        await db.query(`ALTER TABLE USUARIOS MODIFY permisos ENUM(${ROLES_ANTES}) DEFAULT 'ADMIN'`);
        console.log('✓ USUARIOS.permisos sin OPERADOR');
        process.exit(0);
    }

    if (await columna('EMPLEADOS', 'areaOperativa')) {
        console.log('· EMPLEADOS.areaOperativa ya existe, se omite');
    } else {
        await db.query(`ALTER TABLE EMPLEADOS ADD COLUMN areaOperativa ENUM('corte','confeccion','despacho') NULL DEFAULT NULL AFTER cargo`);
        console.log('✓ EMPLEADOS.areaOperativa creada');
    }

    const tipoPermisos = await columna('USUARIOS', 'permisos');
    if (tipoPermisos?.includes("'OPERADOR'")) {
        console.log('· USUARIOS.permisos ya admite OPERADOR, se omite');
    } else {
        await db.query(`ALTER TABLE USUARIOS MODIFY permisos ENUM(${ROLES_AHORA}) DEFAULT 'ADMIN'`);
        console.log('✓ USUARIOS.permisos admite OPERADOR');
    }
    process.exit(0);
};

run().catch((e) => { console.error('Migración fallida:', e); process.exit(1); });
