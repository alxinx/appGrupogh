// Reservas del carrito web y la demanda de otros carritos sobre un producto.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { sincronizarReservas, demandaDeOtrosJson, ajustarPorStock } from '../../helpers/reservasCarrito.js';

// ─── Reservas blandas de carrito ──────────────────────────────────────────────
// No bloquean stock: la unidad es del primero que confirme. Solo permiten avisar al
// comprador que hay competencia por esa prenda, en la web y en el POS.

// POST /api/web/carrito/reservas
// El carrito web vive en localStorage, así que el servidor solo se entera si el cliente
// se lo cuenta. Cada cambio del carrito llama acá y de paso renueva la vigencia.
export const sincronizarReservasWeb = async (req, res) => {
    try {
        const { cookieId, items } = req.body;
        if (!cookieId || typeof cookieId !== 'string') {
            return res.status(400).json({ success: false, message: 'Falta el identificador de visitante.' });
        }
        // Antes de registrar nada se recorta lo que ya no alcanza: si otro cliente o el POS
        // se llevó las últimas unidades, este carrito tiene que enterarse ahora y no al pagar.
        const { items: ajustados, ajustes } = await ajustarPorStock(Array.isArray(items) ? items : []);

        await sincronizarReservas({ origen: 'web', referencia: cookieId, items: ajustados });

        // Se responde la demanda ajena de lo que quedó cargado: el cliente ya puede
        // pintar el aviso sin una segunda petición.
        const demanda = await demandaDeOtrosJson(
            ajustados.map(i => i.idProducto),
            { origen: 'web', referencia: cookieId }
        );
        return res.json({ success: true, demanda, ajustes });
    } catch (e) {
        console.error('webApi.sincronizarReservasWeb:', e);
        return res.status(500).json({ success: false, message: 'Error al registrar el carrito.' });
    }
};

// GET /api/web/carrito/demanda?ids=a,b,c&cookieId=xxx
// Cuántas personas más tienen estos productos cargados ahora mismo.
export const demandaCarritoWeb = async (req, res) => {
    try {
        const ids = String(req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!ids.length) return res.json({ success: true, demanda: {} });
        const demanda = await demandaDeOtrosJson(ids, {
            origen: 'web',
            referencia: req.query.cookieId ? String(req.query.cookieId) : null
        });
        return res.json({ success: true, demanda });
    } catch (e) {
        console.error('webApi.demandaCarritoWeb:', e);
        return res.status(500).json({ success: false, message: 'Error al consultar la demanda.' });
    }
};
