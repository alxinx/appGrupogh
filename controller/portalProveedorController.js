import db from '../config/bd.js';
import { crearLimitador, textoEspera } from '../middlewares/loginRateLimit.js';
import {
    crearEnlacePedido, revocarEnlacePedido, pedidoPorToken, cargarPedidoProveedor,
    presentarPedidoProveedor, urlPedidoProveedor, destinoCorreoProveedor
} from '../helpers/portalProveedor.js';
import { enviarPedidoProveedor } from '../helpers/mailPedidoProveedor.js';

// Portal de pedidos de tela para proveedores (CLAUDE.md §6.3). Las reglas viven en
// helpers/portalProveedor.js; acá solo se recibe, se valida la forma y se responde.

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const responderError = (res, e, contexto, mensaje) => {
    if (e?.publico) return res.status(e.status || 400).json({ success: false, mensaje: e.message });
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

    let resultado;
    try {
        resultado = await db.transaction((transaction) => crearEnlacePedido({ idOrdenCompra, usuario: req.usuario, transaction }));
    } catch (e) {
        return responderError(res, e, 'enviar', 'No se pudo crear el enlace.');
    }

    const url = urlPedidoProveedor(resultado.token);
    let enviado = false;
    try {
        const orden = await cargarPedidoProveedor(idOrdenCompra);
        enviado = await enviarPedidoProveedor({
            pedido: presentarPedidoProveedor(orden),
            correo: resultado.acceso.enviadoA,
            url,
            reenvio: resultado.reenvio
        });
    } catch (e) {
        console.error('portalProveedor(correo):', e);
    }

    const destino = destinoCorreoProveedor(resultado.acceso.enviadoA);
    return res.json({
        success: true,
        enviado,
        // El enlace se entrega UNA vez, para copiarlo si el proveedor lo pide por WhatsApp.
        url,
        mensaje: enviado
            ? `Le enviamos el enlace a ${destino}${destino !== resultado.acceso.enviadoA ? ` (prueba: el correo del proveedor es ${resultado.acceso.enviadoA})` : ''}.`
            : 'El enlace quedó creado, pero el correo no salió. Cópialo y envíaselo por otro medio, o inténtalo de nuevo.'
    });
}

// POST /admin/insumos/compra/:idOrdenCompra/portal/revocar — desactiva el enlace vigente.
export async function revocarEnlaceProveedor(req, res) {
    const { idOrdenCompra } = req.params;
    if (!RE_UUID.test(idOrdenCompra)) return res.status(404).json({ success: false, mensaje: 'Esa orden no existe.' });
    try {
        await db.transaction((transaction) => revocarEnlacePedido({ idOrdenCompra, motivo: req.body?.motivo, usuario: req.usuario, transaction }));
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

// GET /api/web/proveedores/pedido — el pedido del enlace. El token llega en X-Token-Pedido,
// nunca en la URL. Todos los motivos de "no sirve" responden el mismo 404.
export async function verPedidoPortal(req, res) {
    res.set('Cache-Control', 'no-store');
    const espera = fallosToken.segundosBloqueo(req);
    if (espera) {
        res.set('Retry-After', String(espera));
        return res.status(429).json({ success: false, mensaje: `Demasiados intentos. Espera ${textoEspera(espera)}.` });
    }
    try {
        const pedido = await pedidoPorToken(req.get('X-Token-Pedido'));
        if (!pedido) {
            fallosToken.registrar(req);
            return res.status(404).json({ success: false, mensaje: NO_DISPONIBLE });
        }
        return res.json({ success: true, pedido });
    } catch (e) {
        console.error('portalProveedor(ver):', e);
        return res.status(500).json({ success: false, mensaje: 'No pudimos cargar el pedido. Intenta de nuevo en un momento.' });
    }
}
