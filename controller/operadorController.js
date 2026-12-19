// Portal del operador (personal de corte). Es una app de React (frontend/operador, CLAUDE.md
// §2 "Vistas"): este controlador solo entrega su página y su API JSON.
//
// Se abre en operador.grupogh.co (middlewares/hostOperador.js traduce ese host a `/operador`)
// o, en local, en `/operador`. Hoy: ingreso y el tablero de corte (solo lectura).

import path from 'path';
import { existsSync } from 'fs';
import { crearLogin } from '../helpers/crearLogin.js';
import { usuarioDeSesion } from '../middlewares/authMiddleware.js';
import { OPCIONES_COOKIE_SESION } from '../helpers/genToken.js';
import { PORTAL_URL } from '../config/marca.js';
import { tableroCorte, avisarPanelCorte, CANAL_PANEL_CORTE } from '../helpers/tableroCorte.js';
import { validarMedirYTender, medirYTenderLote, validarFinalizarExtendido, finalizarExtendidoLote, validarRollosConMotivo, leerCodigosRollos, LOTE_RE } from '../helpers/rollosTela.js';
import { separarRollosParaCorte, soltarRollosDeCorte } from '../helpers/ordenesCorte.js';
import { mensajeSeparados, leerLargosRollos, pasarACortarSeparados, mensajePasarACortar, leerAsignacionRollo, asignarRolloListo, mensajeAsignado, leerPiezasRollo, registrarPiezasRollo, mensajePiezasRollo, leerCorreccionAncho, corregirAnchoRollo, mensajeAnchoCorregido, leerCorreccionLargo, corregirLargoRollo, mensajeLargoCorregido, quitarRolloDeCorte, moverRolloDeCorte, leerMoverRollo, mensajeQuitado, mensajeMovido } from '../helpers/rollosCorte.js';
import { devolverRollosDeBodega } from '../helpers/despachosProveedor.js';
import { avisarPortal } from '../helpers/portalProveedor.js';
import { enviarDevolucionRollos } from '../helpers/mailPedidoProveedor.js';
import { abrirCanalSse } from '../helpers/sseManager.js';
import db from '../config/bd.js';
import { OrdenCorte } from '../models/index.js';
import { enviarPdfCorte } from '../helpers/detalleCorte.js';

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
    nombreUsuario: `${req.usuario.nombreUsuario} ${req.usuario.apellidoUsuario || ''}`.trim(),
    // El empleado que autorizó con su código (verificarCodigoEmpleadoAdmin), si la acción lo pide.
    empleado: req.empleadoVerificado ?? null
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
    return res.json({ ok: true, mensaje: `${lote}: ${n} rollo${n === 1 ? '' : 's'} en reposo${resultado.mesa ? ` en ${resultado.mesa}` : ''}.` });
};

/**
 * POST /operador/api/lotes/:lote/finalizar — { rollos: ['R-1', …], motivo }. "Finalizar
 * extendido": los rollos elegidos dejan el reposo y quedan listos para la orden de corte.
 * Con SU usuario y el código de empleado de esa misma sesión (verificarCodigoEmpleadoAdmin,
 * en la ruta); el motivo y el empleado quedan en la bitácora de cada rollo.
 */
export const finalizarExtendidoOperador = async (req, res) => {
    const lote = String(req.params.lote || '');
    if (!LOTE_RE.test(lote)) return res.status(404).json({ ok: false, mensaje: 'Ese lote no existe.' });
    const { datos, error } = validarFinalizarExtendido(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let n;
    try {
        n = await db.transaction(transaction =>
            finalizarExtendidoLote({ lote, ...datos, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(finalizar):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo finalizar el reposo. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje: `${lote}: ${n} rollo${n === 1 ? '' : 's'} listo${n === 1 ? '' : 's'} para cortar.` });
};

/**
 * POST /operador/api/lotes/:lote/devolver — { rollos: ['R-1', …], motivo, codigoEmpleado }.
 * "Devolver rollo" (2026-12-02): el cortador, al tender, encuentra un defecto. Los rollos salen
 * de bodega y vuelven al proveedor, que ve el motivo (correo y portal) y recupera el cupo para
 * reemplazarlos por otros del mismo color. Código de empleado de ESTA sesión (en la ruta).
 */
export const devolverRollosOperador = async (req, res) => {
    const lote = String(req.params.lote || '');
    if (!LOTE_RE.test(lote)) return res.status(404).json({ ok: false, mensaje: 'Ese lote no existe.' });
    const { datos, error } = validarRollosConMotivo(req.body, 'se devuelve');
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let ordenes;
    try {
        ordenes = await db.transaction(transaction => devolverRollosDeBodega({
            lote, codigos: datos.codigos, motivo: datos.motivo, actor: actorDelOperador(req),
            usuario: req.usuario, empleado: req.empleadoVerificado, transaction
        }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(devolver):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo devolver el rollo. Intenta de nuevo.' });
    }
    // Después del commit (CLAUDE.md §9): panel, portal y correo nunca lanzan.
    avisarPanelCorte();
    let avisado = false;
    for (const o of ordenes) {
        avisarPortal(o.idOrdenCompra);
        avisado = (await enviarDevolucionRollos(o)) || avisado;
    }
    const n = datos.codigos.length;
    return res.json({ ok: true, mensaje: `${n === 1 ? datos.codigos[0] : `${n} rollos`} devuelto${n === 1 ? '' : 's'} al proveedor${avisado ? ': le llegó el aviso con el motivo' : ''}.` });
};

/**
 * POST /operador/api/codigo/verificar — { codigoEmpleado }. Revisa el código al terminar de
 * escribirlo (como las cajitas del panel), para habilitar la acción. Pasa por el mismo
 * verificarCodigoEmpleadoAdmin de la ruta: solo sirve el código del empleado de ESTA sesión y
 * los fallos cuentan para el bloqueo. La acción lo vuelve a verificar al enviarse.
 */
export const verificarCodigoOperador = (req, res) =>
    res.json({ ok: true, nombre: req.empleadoVerificado.nombre });

/** POST /operador/api/salir — cierra la sesión. */
export const salirOperador = (req, res) => {
    res.clearCookie('_token', OPCIONES_COOKIE_SESION);
    return res.json({ ok: true });
};

// ── Separar rollos en reposo para un corte sin tela (2026-12-11) ─────────────────────────

const CORTE_RE = /^CT-\d+$/;

/**
 * POST /operador/api/cortes/:numero/separar y …/soltar — { rollos: ['R-1', …], codigoEmpleado }.
 * Separar aparta rollos en reposo, que sirven por ancho, para un corte guardado sin tela;
 * soltar los deja libres otra vez (helpers/ordenesCorte.js). Código de empleado de ESTA sesión
 * (en la ruta); cada paso queda en la bitácora del rollo.
 */
const accionSeparar = (separar) => async (req, res) => {
    const numeroCorte = String(req.params.numero || '');
    if (!CORTE_RE.test(numeroCorte)) return res.status(404).json({ ok: false, mensaje: 'Esa orden de corte no existe.' });
    const { codigos, error } = leerCodigosRollos(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let rollos;
    try {
        ({ rollos } = await db.transaction(transaction => (separar ? separarRollosParaCorte : soltarRollosDeCorte)({
            numeroCorte, codigos, actor: actorDelOperador(req), transaction
        })));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error(`operadorController(${separar ? 'separar' : 'soltar'}):`, e);
        return res.status(500).json({ ok: false, mensaje: separar ? 'No se pudo separar el rollo. Intenta de nuevo.' : 'No se pudo soltar el rollo. Intenta de nuevo.' });
    }
    avisarPanelCorte();   // el portal y la pantalla de rollos del panel lo ven en vivo
    return res.json({ ok: true, mensaje: mensajeSeparados(rollos, numeroCorte, separar) });
};
export const separarRollosOperador = accionSeparar(true);
export const soltarRollosOperador = accionSeparar(false);

/**
 * POST /operador/api/cortes/:numero/rollos — { rollos: [{ codigo, metros? }] } (2026-12-12).
 * Un corte sin tela toma sus rollos separados ya listos, cada uno con el largo que escribió el
 * cortador (si estaba sin medir) y todas las capas que le caben (helpers/ordenesCorte.js
 * pasarACortarSeparados → asignarRollosCorte, lo mismo que el panel). Con su usuario, sin
 * código: igual que medir al tender. Queda en la bitácora del corte y de cada rollo.
 */
export const pasarACortarOperador = async (req, res) => {
    const numeroCorte = String(req.params.numero || '');
    if (!CORTE_RE.test(numeroCorte)) return res.status(404).json({ ok: false, mensaje: 'Esa orden de corte no existe.' });
    const { rollos, error } = leerLargosRollos(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let hecho;
    try {
        hecho = await db.transaction(transaction => pasarACortarSeparados({ numeroCorte, rollos, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(pasar a cortar):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo guardar el largo. Intenta de nuevo.' });
    }
    avisarPanelCorte();   // el portal y el panel lo ven en vivo
    return res.json({ ok: true, mensaje: mensajePasarACortar(numeroCorte, hecho.rollos, hecho.capas) });
};

/**
 * POST /operador/api/rollos/:codigo/asignar — { metros?, corte? } (2026-12-15). Desde la tarjeta
 * de un rollo listo: su largo (si estaba sin medir) y/o el corte sin tela al que va
 * (asignarRolloListo). Con su usuario, sin código: igual que escribir el largo en la orden.
 */
export const asignarRolloOperador = async (req, res) => {
    const codigo = String(req.params.codigo || '');
    if (!/^R-\d+$/.test(codigo)) return res.status(404).json({ ok: false, mensaje: 'Ese rollo no existe.' });
    const { cm, numeroCorte, error } = leerAsignacionRollo(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let hecho;
    try {
        hecho = await db.transaction(transaction => asignarRolloListo({ codigo, cm, numeroCorte, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(asignar rollo):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo guardar. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje: mensajeAsignado(hecho) });
};

/**
 * POST /operador/api/rollos/:codigo/largo — { metros, motivo } (2026-12-18). Corrige el largo de
 * un rollo ya medido mientras no se haya confirmado su despiece ni registrado el corte
 * (corregirLargoRollo). Con su usuario, sin código; el motivo queda en la constancia del rollo.
 */
export const corregirLargoOperador = async (req, res) => {
    const codigo = String(req.params.codigo || '');
    if (!/^R-\d+$/.test(codigo)) return res.status(404).json({ ok: false, mensaje: 'Ese rollo no existe.' });
    const { cm, motivo, error } = leerCorreccionLargo(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let hecho;
    try {
        hecho = await db.transaction(transaction => corregirLargoRollo({ codigo, cm, motivo, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(corregir largo):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo guardar. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje: mensajeLargoCorregido(hecho) });
};

/**
 * POST /operador/api/rollos/:codigo/ancho — { anchoM, motivo } (2026-12-16). Corrige el ancho de
 * un rollo tendido que no está en ninguna orden (corregirAnchoRollo). Con su usuario, sin código,
 * igual que medir al tender; el motivo queda en la constancia del rollo.
 */
export const corregirAnchoOperador = async (req, res) => {
    const codigo = String(req.params.codigo || '');
    if (!/^R-\d+$/.test(codigo)) return res.status(404).json({ ok: false, mensaje: 'Ese rollo no existe.' });
    const { anchoCm, motivo, error } = leerCorreccionAncho(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let hecho;
    try {
        hecho = await db.transaction(transaction => corregirAnchoRollo({ codigo, anchoCm, motivo, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(corregir ancho):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo guardar. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje: mensajeAnchoCorregido(hecho) });
};

/**
 * POST /operador/api/cortes/:numero/rollos/:codigo/piezas — { piezas: [{ clave, sacadas }], motivo? }
 * (2026-12-15). Lo que de verdad salió de un rollo de la orden, por pieza del trazo, y por qué
 * faltaron (registrarPiezasRollo). Solo constancia; con su usuario, sin código.
 */
export const piezasRolloOperador = async (req, res) => {
    const numeroCorte = String(req.params.numero || '');
    const codigo = String(req.params.codigo || '');
    if (!CORTE_RE.test(numeroCorte) || !/^R-\d+$/.test(codigo)) return res.status(404).json({ ok: false, mensaje: 'Ese rollo no está en esta orden.' });
    const { piezas, motivo, error } = leerPiezasRollo(req.body);
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let hecho;
    try {
        hecho = await db.transaction(transaction => registrarPiezasRollo({ numeroCorte, codigo, piezas, motivo, actor: actorDelOperador(req), transaction }));
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(piezas del rollo):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudieron guardar las piezas. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje: mensajePiezasRollo(hecho) });
};

/**
 * POST /operador/api/cortes/:numero/rollos/:codigo/quitar y /mover — { corte } (2026-12-18).
 * Un rollo de una orden por cortar, antes de confirmar su despiece: vuelve a "listo para cortar"
 * (quitarRolloDeCorte) o pasa a otro corte de su tela (moverRolloDeCorte). Con su usuario, sin código.
 */
const sacarRolloDeCorte = (mover) => async (req, res) => {
    const numeroCorte = String(req.params.numero || '');
    const codigo = String(req.params.codigo || '');
    if (!CORTE_RE.test(numeroCorte) || !/^R-\d+$/.test(codigo)) return res.status(404).json({ ok: false, mensaje: 'Ese rollo no está en esta orden.' });
    const { numeroCorte: hacia, error } = mover ? leerMoverRollo(req.body) : {};
    if (error) return res.status(400).json({ ok: false, mensaje: error });
    let mensaje;
    try {
        mensaje = await db.transaction(async transaction => {
            const actor = actorDelOperador(req);
            return mover
                ? mensajeMovido(await moverRolloDeCorte({ desde: numeroCorte, hacia, codigo, actor, transaction }))
                : mensajeQuitado(await quitarRolloDeCorte({ numeroCorte, codigo, actor, transaction }));
        });
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('operadorController(sacar rollo del corte):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo guardar. Intenta de nuevo.' });
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje });
};
export const quitarRolloOperador = sacarRolloDeCorte(false);
export const moverRolloOperador = sacarRolloDeCorte(true);

/**
 * GET /operador/api/cortes/:numero/pdf — la hoja de la orden de corte, la misma del panel
 * (enviarPdfCorte, 2026-12-12). Solo de las órdenes que el portal muestra (por cortar o
 * cortadas); la app la pide con fetch, la muestra en una ventana y desde ahí se descarga (la
 * URL escrita en la barra da 404).
 */
export const pdfCorteOperador = async (req, res) => {
    const fallo = (status, mensaje) => res.status(status).json({ ok: false, mensaje });
    const numeroCorte = String(req.params.numero || '');
    if (!CORTE_RE.test(numeroCorte)) return fallo(404, 'Esa orden de corte no existe.');
    try {
        const corte = await OrdenCorte.findOne({ where: { numeroCorte, estado: ['borrador', 'cortada'] }, attributes: ['idOrdenCorte'] });
        if (!corte) return fallo(404, 'Esa orden de corte no existe.');
        return enviarPdfCorte(res, corte.idOrdenCorte, { fallo });
    } catch (e) {
        console.error('operadorController(pdf):', e);
        return fallo(500, 'No se pudo generar el PDF del corte.');
    }
};
