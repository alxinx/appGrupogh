import db from '../config/bd.js';
import { crearLimitador, textoEspera } from '../middlewares/loginRateLimit.js';
import {
    crearEnlacePedido, revocarEnlacePedido, copiarEnlacePedido, ordenPorToken, cargarPedidoProveedor,
    presentarPedidoProveedor, ESTADOS_PORTAL, canalPortal, avisarPortal
} from '../helpers/portalProveedor.js';
import {
    LIMITES_DESPACHO, lineasDeclarables, guardarBorradorDespacho, enviarDespacho, despachosDeOrden, rollosEnviadosPorLinea, decidirDevolucion
} from '../helpers/despachosProveedor.js';
import { plantillaDespacho, leerExcelDespacho } from '../helpers/excelDespacho.js';
import { enviarCorreoDelEnlace, enviarDespachoRecibido } from '../helpers/mailPedidoProveedor.js';
import { broadcast, abrirCanalSse } from '../helpers/sseManager.js';
import { OrdenesCompra } from '../models/index.js';
import { avisarPanelCorte } from '../helpers/tableroCorte.js';

// Portal de pedidos de tela para proveedores (CLAUDE.md §6.3). Las reglas viven en
// helpers/portalProveedor.js; acá solo se recibe, se valida la forma y se responde.

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const responderError = (res, e, contexto, mensaje) => {
    if (e?.publico) return res.status(e.status || 400).json({ success: false, mensaje: e.message, ...(e.errores ? { errores: e.errores } : {}) });
    console.error(`portalProveedor(${contexto}):`, e);
    return res.status(500).json({ success: false, mensaje });
};

// ─── Panel ──────────────────────────────────────────────────────────────────

// POST /admin/insumos/compra/:idOrdenCompra/portal/enviar — envía o reenvía el enlace.
// El correo sale después del commit (CLAUDE.md §9): si SES falla, el enlace existe igual y
// el operador lo copia o lo reenvía.
export async function enviarEnlaceProveedor(req, res) {
    const { idOrdenCompra } = req.params;
    if (!RE_UUID.test(idOrdenCompra)) return res.status(404).json({ success: false, mensaje: 'Esa orden no existe.' });

    // El correo de este envío, si el operador lo cambió (solo esta orden; la ficha no cambia).
    const correo = req.body?.correo;
    if (correo !== undefined && correo !== null && typeof correo !== 'string') {
        return res.status(400).json({ success: false, mensaje: 'Escribe un correo válido.' });
    }

    let resultado;
    try {
        resultado = await db.transaction((transaction) => crearEnlacePedido({ idOrdenCompra, usuario: req.usuario, transaction, correo: correo ?? null }));
    } catch (e) {
        return responderError(res, e, 'enviar', 'No se pudo crear el enlace.');
    }

    // Un reenvío deja sin servir el enlace anterior: si estaba abierto, la página se entera.
    if (resultado.reenvio) avisarPortal(idOrdenCompra);
    const { enviado, url, destino, correoProveedor } = await enviarCorreoDelEnlace({ idOrdenCompra, enlace: resultado });
    return res.json({
        success: true,
        enviado,
        // El enlace se entrega UNA vez, para copiarlo si el proveedor lo pide por WhatsApp.
        url,
        mensaje: enviado
            ? `Le enviamos el enlace a ${destino}${destino !== correoProveedor ? ` (prueba: el correo del proveedor es ${correoProveedor})` : ''}.`
            : 'El enlace quedó creado, pero el correo no salió. Cópialo y envíaselo por otro medio, o inténtalo de nuevo.'
    });
}

// POST /admin/insumos/compra/:idOrdenCompra/portal/copiar — el enlace vigente, para copiarlo.
// POST y no GET: deja constancia en el historial, y el enlace no queda en cachés ni en logs de URL.
export async function copiarEnlaceProveedor(req, res) {
    const { idOrdenCompra } = req.params;
    if (!RE_UUID.test(idOrdenCompra)) return res.status(404).json({ success: false, mensaje: 'Esa orden no existe.' });
    try {
        const url = await db.transaction((transaction) => copiarEnlacePedido({ idOrdenCompra, usuario: req.usuario, transaction }));
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, url });
    } catch (e) {
        return responderError(res, e, 'copiar', 'No se pudo recuperar el enlace.');
    }
}

// POST /admin/insumos/compra/:idOrdenCompra/portal/revocar — desactiva el enlace vigente.
export async function revocarEnlaceProveedor(req, res) {
    const { idOrdenCompra } = req.params;
    if (!RE_UUID.test(idOrdenCompra)) return res.status(404).json({ success: false, mensaje: 'Esa orden no existe.' });
    try {
        await db.transaction((transaction) => revocarEnlacePedido({ idOrdenCompra, motivo: req.body?.motivo, usuario: req.usuario, transaction }));
        avisarPortal(idOrdenCompra);
        return res.json({ success: true, mensaje: 'El enlace dejó de servir.' });
    } catch (e) {
        return responderError(res, e, 'revocar', 'No se pudo desactivar el enlace.');
    }
}

// ─── API pública (grupoghweb) ───────────────────────────────────────────────

// Tokens que no sirven, por IP: 10 en 15 minutos y se bloquea. Un token tiene 256 bits, así
// que esto no es lo que lo protege; es para que nadie use el endpoint como oráculo gratis.
const fallosToken = crearLimitador({
    max: 10,
    ventanaMs: 15 * 60 * 1000,
    claves: (req) => [`ip:${req.ip || req.socket?.remoteAddress || 'desconocida'}`]
});

const NO_DISPONIBLE = 'Este enlace no es válido o ya no está activo. Pídele a Grupo GH uno nuevo.';

// La orden se vuelve a revisar bajo bloqueo dentro de cada transacción: entre que el portal
// la cargó y el guardado, alguien del panel pudo recibirla o cancelarla.
const ordenSinPortal = (orden) => orden.tipo !== 'orden_compra' || !ESTADOS_PORTAL.includes(orden.estado);

const ipDe = (req) => req.ip || req.socket?.remoteAddress || null;
const navegadorDe = (req) => String(req.get('User-Agent') || '').slice(0, 300);

/**
 * Middleware de toda ruta del portal: resuelve el token del header X-Token-Pedido a su orden
 * (req.ordenPortal). Cualquier motivo de "no sirve" responde el mismo 404.
 */
export async function exigirPedidoPortal(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const espera = fallosToken.segundosBloqueo(req);
    if (espera) {
        res.set('Retry-After', String(espera));
        return res.status(429).json({ success: false, mensaje: `Demasiados intentos. Espera ${textoEspera(espera)}.` });
    }
    try {
        // "Abierto N veces" cuenta las aperturas, no las recargas en vivo (?recarga=1) ni el canal.
        const contarUso = req.method === 'GET' && req.path === '/proveedores/pedido' && req.query?.recarga !== '1';
        const orden = await ordenPorToken(req.get('X-Token-Pedido'), { contarUso });
        if (!orden) {
            fallosToken.registrar(req);
            return res.status(404).json({ success: false, mensaje: NO_DISPONIBLE });
        }
        req.ordenPortal = orden;
        return next();
    } catch (e) {
        console.error('portalProveedor(token):', e);
        return res.status(500).json({ success: false, mensaje: 'No pudimos cargar el pedido. Intenta de nuevo en un momento.' });
    }
}

/** Lo que la página necesita para declarar: los despachos y los topes con que valida. */
const datosDespacho = async (orden) => ({
    ...(await despachosDeOrden(orden.idOrdenCompra)),
    limites: LIMITES_DESPACHO
});

// GET /api/web/proveedores/pedido/eventos — canal en vivo de la orden (Server-Sent Events).
// Llega detrás de exigirPedidoPortal: sin un token que sirva no se abre. La página lo abre con
// fetch (no con EventSource, que no manda el header del token) y, cuando llega
// 'pedido_actualizado', vuelve a pedir el pedido y compara. No viaja ningún dato del pedido.
// Se cierra solo a los 30 minutos para que el token se revise de nuevo al reconectar.
const MAX_CONEXIONES_POR_ORDEN = 10;
const VIDA_CANAL_MS = 30 * 60 * 1000;
export function eventosPedidoPortal(req, res) {
    return abrirCanalSse(req, res, canalPortal(req.ordenPortal.idOrdenCompra), {
        maxConexiones: MAX_CONEXIONES_POR_ORDEN, vidaMs: VIDA_CANAL_MS, mensajeLleno: 'Hay demasiadas ventanas abiertas con este pedido.'
    });
}

// GET /api/web/proveedores/pedido — el pedido del enlace y sus despachos.
export async function verPedidoPortal(req, res) {
    try {
        return res.json({ success: true, pedido: presentarPedidoProveedor(req.ordenPortal), despacho: await datosDespacho(req.ordenPortal) });
    } catch (e) {
        return responderError(res, e, 'ver', 'No pudimos cargar el pedido. Intenta de nuevo en un momento.');
    }
}

// POST /api/web/proveedores/pedido/borrador — guarda los rollos del borrador. Body:
// { rollos: [{ idLinea, pesoKg, metros?, codigo? }], origen?: 'excel' }. Todo se valida acá
// (helpers/despachosProveedor.js); un error de fila vuelve con su índice y campo.
export async function guardarBorradorPortal(req, res) {
    const orden = req.ordenPortal;
    try {
        await db.transaction((transaction) => guardarBorradorDespacho({
            idOrdenCompra: orden.idOrdenCompra,
            rollos: req.body?.rollos,
            origen: req.body?.origen === 'excel' ? 'excel' : 'guardado',
            ip: ipDe(req), navegador: navegadorDe(req), transaction, validarOrden: ordenSinPortal
        }));
        return res.json({ success: true, mensaje: 'Guardamos tus rollos.', despacho: await datosDespacho(orden) });
    } catch (e) {
        return responderError(res, e, 'borrador', 'No pudimos guardar los rollos. Intenta de nuevo.');
    }
}

// GET /api/web/proveedores/pedido/plantilla — Excel con las telas de la orden.
export async function plantillaPortal(req, res) {
    const orden = req.ordenPortal;
    try {
        const [{ borrador }, enviados] = await Promise.all([despachosDeOrden(orden.idOrdenCompra), rollosEnviadosPorLinea(orden.idOrdenCompra)]);
        const archivo = await plantillaDespacho({ numeroOrden: orden.numeroOrden, declarables: lineasDeclarables(orden.detalles), borrador: borrador?.rollos || [], enviados });
        res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.set('Content-Disposition', `attachment; filename="rollos-${orden.numeroOrden}.xlsx"`);
        return res.send(archivo);
    } catch (e) {
        return responderError(res, e, 'plantilla', 'No pudimos armar la plantilla.');
    }
}

// POST /api/web/proveedores/pedido/excel — lee el Excel y devuelve la vista previa. No guarda
// nada: el proveedor revisa y agrega los rollos válidos, y eso pasa por el borrador.
export async function leerExcelPortal(req, res) {
    if (!req.file?.buffer) return res.status(422).json({ success: false, mensaje: 'No llegó ningún archivo.' });
    try {
        const vista = await leerExcelDespacho(req.file.buffer, lineasDeclarables(req.ordenPortal.detalles), { enviados: await rollosEnviadosPorLinea(req.ordenPortal.idOrdenCompra) });
        return res.json({ success: true, ...vista });
    } catch (e) {
        return responderError(res, e, 'excel', 'No pudimos leer el archivo.');
    }
}

// POST /api/web/proveedores/pedido/enviar — firma y envía el borrador. Body:
// { firmadoPor, confirmo: true }. Después del commit: correo al proveedor y aviso al panel.
export async function enviarDespachoPortal(req, res) {
    const orden = req.ordenPortal;
    // "Envíame esta lista de despacho a mi correo": si el correo de constancia lleva además la
    // lista rollo por rollo. Solo un booleano; sin el campo, la constancia va sin la lista.
    const enviarLista = req.body?.enviarLista;
    if (enviarLista !== undefined && typeof enviarLista !== 'boolean') {
        return res.status(422).json({ success: false, mensaje: 'Indica si quieres recibir la lista por correo.' });
    }
    let enviado;
    try {
        enviado = await db.transaction((transaction) => enviarDespacho({
            idOrdenCompra: orden.idOrdenCompra,
            firmadoPor: req.body?.firmadoPor,
            confirmo: req.body?.confirmo,
            razonSocial: orden.proveedor.razonSocial,
            ip: ipDe(req), navegador: navegadorDe(req), transaction, validarOrden: ordenSinPortal
        }));
    } catch (e) {
        return responderError(res, e, 'enviar', 'No pudimos enviar el despacho. Intenta de nuevo.');
    }

    // Avisos: nunca tumban la respuesta (CLAUDE.md §9).
    try {
        broadcast('__ADMIN__', 'despacho_proveedor', {
            idOrdenCompra: orden.idOrdenCompra, numeroOrden: orden.numeroOrden,
            proveedor: orden.proveedor.razonSocial, resumen: enviado.resumen
        });
    } catch (e) { console.error('portalProveedor(sse):', e.message); }
    // Los lotes del despacho salen en "Por llegar" del panel de corte (nunca lanza).
    avisarPanelCorte();
    try {
        const actualizada = await cargarPedidoProveedor(orden.idOrdenCompra);
        const despachos = await despachosDeOrden(orden.idOrdenCompra);
        await enviarDespachoRecibido({
            pedido: presentarPedidoProveedor(actualizada),
            despacho: despachos.enviados.find(d => d.numero === enviado.numero),
            correo: orden.proveedor.emailProvedor,
            conLista: enviarLista === true
        });
    } catch (e) { console.error('portalProveedor(correo despacho):', e.message); }

    return res.json({ success: true, mensaje: 'Recibimos tu despacho.', enviado, despacho: await datosDespacho(orden).catch(() => null) });
}

// POST /api/web/proveedores/pedido/devolucion — { despacho, idLinea, consecutivo, decision }.
// Con un rollo que Grupo GH le devolvió, el proveedor elige: 'reponer' (lo reemplaza con otro
// del mismo color) o 'descontar' (no lo repone: baja de la línea y del total de la orden).
// Reglas en decidirDevolucion (helpers/despachosProveedor.js); la orden va bloqueada.
export async function decidirDevolucionPortal(req, res) {
    const orden = req.ordenPortal;
    const { despacho, idLinea, consecutivo, decision } = req.body || {};
    let r;
    try {
        r = await db.transaction(async (transaction) => {
            const bloqueada = await OrdenesCompra.findByPk(orden.idOrdenCompra, { lock: transaction.LOCK.UPDATE, transaction });
            return decidirDevolucion({ orden: bloqueada, despacho, idLinea, consecutivo, decision, razonSocial: orden.proveedor.razonSocial, transaction });
        });
    } catch (e) {
        return responderError(res, e, 'devolucion', 'No pudimos guardar tu elección. Intenta de nuevo.');
    }
    // Avisos después del commit (CLAUDE.md §9): el panel ve la elección y la otra pestaña del
    // proveedor se actualiza.
    try {
        broadcast('__ADMIN__', 'despacho_proveedor', { idOrdenCompra: orden.idOrdenCompra, numeroOrden: orden.numeroOrden, proveedor: orden.proveedor.razonSocial });
    } catch (e) { console.error('portalProveedor(sse devolucion):', e.message); }
    avisarPortal(orden.idOrdenCompra);

    const mensaje = r.decision === 'reponer'
        ? 'Listo: declara el rollo de reemplazo en tu próximo despacho.'
        : `Listo: lo descontamos de la factura${r.descuento !== null ? ` ($${Number(r.descuento).toLocaleString('es-CO')})` : ''}.`;
    return res.json({ success: true, mensaje, decision: r.decision, despacho: await datosDespacho(orden).catch(() => null) });
}
