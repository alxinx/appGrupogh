// Portal del operador (personal de corte). Es una app de React (frontend/operador, CLAUDE.md
// §2 "Vistas"): este controlador solo entrega su página y su API JSON.
//
// Se abre en operador.grupogh.co (middlewares/hostOperador.js traduce ese host a `/operador`)
// o, en local, en `/operador`. Por ahora: ingreso y bienvenida (decidido con el dueño el
// 2026-12-01; lo que hará el portal se define después).

import path from 'path';
import { existsSync } from 'fs';
import { crearLogin } from './loginControllers.js';
import { usuarioDeSesion } from '../middlewares/authMiddleware.js';
import { OPCIONES_COOKIE_SESION } from '../helpers/genToken.js';
import { PORTAL_URL } from '../config/marca.js';

export const ROL_OPERADOR = 'OPERADOR';

// La compila Vite (`npm run front:build`) dentro de public/apps; el Dockerfile la compila en
// la imagen. No se sirve como estático: así cada ruta del portal recibe la misma página.
const PAGINA_APP = path.resolve('public/apps/operador/index.html');

/** Lo que la app necesita saber de la sesión. Sin datos de más: solo el nombre. */
const presentarOperador = (usuario) => ({ nombre: usuario.nombreUsuario });

/** GET /operador y cualquier ruta del portal que no sea de la API: la app de React. */
export const paginaOperador = (req, res) => {
    if (!existsSync(PAGINA_APP)) {
        return res.status(503).type('text').send('El portal del operador no está compilado. Corre `npm run front:build`.');
    }
    res.set('Cache-Control', 'no-store');
    return res.sendFile(PAGINA_APP);
};

/**
 * GET /operador/api/sesion — quién está adentro (o null) y el enlace para recuperar la
 * contraseña, que vive en el portal: en el subdominio del operador esa ruta no existe.
 * Una sesión de otro rol cuenta como "nadie": esta puerta es solo para operadores.
 */
export const sesionOperador = async (req, res) => {
    const usuario = await usuarioDeSesion(req, res);
    res.set('Cache-Control', 'no-store');
    return res.json({
        usuario: usuario?.permisos === ROL_OPERADOR ? presentarOperador(usuario) : null,
        enlaceOlvido: `${PORTAL_URL}/forgot`
    });
};

/** POST /operador/api/ingresar — el mismo login del portal (crearLogin), en JSON y solo para OPERADOR. */
export const ingresarOperador = crearLogin({
    json: true,
    destino: (usuario) => (usuario.permisos === ROL_OPERADOR ? '/' : null),
    mensajeOtraPuerta: 'Esta entrada es solo para el personal de corte. Ingresa por el portal de Grupo GH.'
});

/** POST /operador/api/salir — cierra la sesión. */
export const salirOperador = (req, res) => {
    res.clearCookie('_token', OPCIONES_COOKIE_SESION);
    return res.json({ ok: true });
};
