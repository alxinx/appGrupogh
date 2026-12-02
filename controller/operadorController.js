// Portal del operador (personal de corte). Es una app de React (frontend/operador, CLAUDE.md
// §2 "Vistas"): este controlador solo entrega su página y su API JSON.
//
// Se abre en operador.grupogh.co (middlewares/hostOperador.js traduce ese host a `/operador`)
// o, en local, en `/operador`. Hoy: ingreso y el tablero de corte (solo lectura).

import path from 'path';
import { existsSync } from 'fs';
import { crearLogin } from './loginControllers.js';
import { usuarioDeSesion } from '../middlewares/authMiddleware.js';
import { OPCIONES_COOKIE_SESION } from '../helpers/genToken.js';
import { PORTAL_URL } from '../config/marca.js';
import { tableroCorte, avisarPanelCorte, CANAL_PANEL_CORTE } from '../helpers/tableroCorte.js';
import { validarMedirYTender, medirYTenderLote, LOTE_RE } from '../helpers/rollosTela.js';
import { abrirCanalSse } from '../helpers/sseManager.js';
import db from '../config/bd.js';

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

/**
 * GET /operador/api/tablero — el tablero de corte: cortes por hacer y rollos por tela
 * (helpers/tableroCorte.js). Solo lectura y solo lo que la pantalla pinta.
 */
export const tableroOperador = async (req, res) => {
    try {
        return res.json(await tableroCorte());
    } catch (e) {
        console.error('operadorController(tablero):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo cargar el tablero. Intenta de nuevo.' });
    }
};

/**
 * GET /operador/api/eventos — canal en vivo del panel (SSE): avisa cuando algo de los rollos
 * cambia y la pantalla vuelve a pedir el tablero. Sin datos en el evento. Se cierra a los 30
 * minutos y la app reconecta, así la sesión se revisa de nuevo.
 */
export const eventosOperador = (req, res) =>
    abrirCanalSse(req, res, CANAL_PANEL_CORTE, { maxConexiones: 50, mensajeLleno: 'Hay demasiadas pantallas del panel abiertas.' });

/** Quién hace la acción en el portal: su usuario (decidido con el dueño, sin código de empleado). */
const actorDelOperador = (req) => ({
    origen: 'portal',
    idUsuario: req.usuario.idUsuario,
    nombreUsuario: `${req.usuario.nombreUsuario} ${req.usuario.apellidoUsuario || ''}`.trim()
});

/**
 * POST /operador/api/lotes/:lote/tender — "Medir y Tender": metros de cada rollo sin medir,
 * ancho de la tela y mesa. Body { idMesa, anchoM, rollos: [{ codigo, metros? }] }. Todo se
 * valida acá (helpers/rollosTela.js), aunque la app ya lo validó.
 */
export const tenderLoteOperador = async (req, res) => {
    const lote = String(req.params.lote || '');
    if (!LOTE_RE.test(lote)) return res.status(404).json({ ok: false, mensaje: 'Ese lote no existe.' });
    const { datos, error } = validarMedirYTender(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let resultado;
    try {
        resultado = await db.transaction(transaction =>
            medirYTenderLote({ lote, ...datos, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(tender):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo tender el lote. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    const n = resultado.rollos;
    return res.json({ ok: true, mensaje: `${lote}: ${n} rollo${n === 1 ? '' : 's'} tendido${n === 1 ? '' : 's'}${resultado.mesa ? ` en ${resultado.mesa}` : ''}.` });
};

/** POST /operador/api/salir — cierra la sesión. */
export const salirOperador = (req, res) => {
    res.clearCookie('_token', OPCIONES_COOKIE_SESION);
    return res.json({ ok: true });
};
