import http from 'node:http';
import { randomUUID } from 'crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import db from '../config/bd.js';
import { generarJwt } from '../helpers/genToken.js';
import verificarOrigen from '../middlewares/verificarOrigen.js';

// Piezas para probar rutas por HTTP de verdad, con la misma cadena de index.js:
// express.json → urlencoded → cookieParser → verificarOrigen → los montajes que pida el test.
// Lo usan los tests de rutas (portal del operador, dinero del panel y de la tienda).

/**
 * Levanta una app en un puerto libre de 127.0.0.1. `montar(app)` agrega las rutas como en
 * index.js. Devuelve { base, cerrar }.
 */
export async function levantarApp(montar) {
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use(cookieParser());
    app.use(verificarOrigen);
    montar(app);
    const servidor = http.createServer(app);
    await new Promise(r => servidor.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${servidor.address().port}`;
    const cerrar = async () => {
        servidor.closeAllConnections();
        await new Promise(r => servidor.close(r));
    };
    return { base, cerrar };
}

/** La cookie de sesión del panel (`_token`) para ese usuario. */
export const cookieDe = (idUsuario) => `_token=${generarJwt(idUsuario)}`;

/**
 * Una petición como la hace el navegador desde la propia app: Accept JSON, la sesión que se
 * le pase y, en lo que escribe, el Origin propio (verificarOrigen). `cuerpo` va como JSON;
 * `formulario` (objeto) como multipart, que es como viajan los abonos y movimientos.
 */
export const pedirCon = (base) => (ruta, { cookie = null, metodo = 'GET', cuerpo, formulario, cabeceras = {}, origenPropio = true } = {}) => {
    let body;
    const headers = { Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}) };
    if (cuerpo !== undefined) {
        body = JSON.stringify(cuerpo);
        headers['Content-Type'] = 'application/json';
    } else if (formulario) {
        body = new FormData();
        for (const [k, v] of Object.entries(formulario)) if (v !== undefined && v !== null) body.append(k, String(v));
    }
    if (origenPropio && metodo !== 'GET') headers.Origin = base;
    // Sin seguir redirecciones: un rebote del panel (302 a /) es una respuesta que se prueba.
    return fetch(`${base}${ruta}`, { method: metodo, headers: { ...headers, ...cabeceras }, body, redirect: 'manual' });
};

/** Un id del catálogo de permisos; lo crea si la base de prueba no lo tiene (se clona sin datos). */
async function idDe(tabla, columnaId, where, valores) {
    const condicion = Object.keys(where).map(k => `${k} = :${k}`).join(' AND ');
    const buscar = async () => (await db.query(`SELECT ${columnaId} id FROM ${tabla} WHERE ${condicion} LIMIT 1`, { replacements: where }))[0][0]?.id;
    const ya = await buscar();
    if (ya) return ya;
    const fila = { [columnaId]: randomUUID(), ...where, ...valores };
    const columnas = Object.keys(fila);
    await db.query(`INSERT INTO ${tabla} (${columnas.join(', ')}) VALUES (${columnas.map(c => `:${c}`).join(', ')})`, { replacements: fila });
    return buscar();
}

/**
 * El recurso y la acción en el catálogo de permisos, como en producción (sin dárselos a
 * nadie). Sin ellos los middlewares responden 500 "Configuración de permisos inválida".
 * `folder` es la carpeta del recurso (las páginas la usan; la API no).
 */
export async function permisoEnCatalogo(nombreRecurso, tipo, nombreAccion, folder = null) {
    const idRecurso = await idDe('PERMISOS_RECURSOS', 'idRecurso', { nombreRecurso, tipo }, { folder });
    const idAccion = await idDe('PERMISOS_ACCIONES', 'idAccion', { nombreAccion }, {});
    return { idRecurso, idAccion };
}

/** Le da a ese usuario un permiso fino (USER_PERMISOS), sembrando el catálogo si falta. */
export async function darPermiso(idUsuario, nombreRecurso, tipo, nombreAccion, folder = null) {
    const { idRecurso, idAccion } = await permisoEnCatalogo(nombreRecurso, tipo, nombreAccion, folder);
    await db.query('INSERT INTO USER_PERMISOS (idPermiso, idUsuario, idRecurso, idAccion) VALUES (UUID(), :u, :r, :a)',
        { replacements: { u: idUsuario, r: idRecurso, a: idAccion } });
}
