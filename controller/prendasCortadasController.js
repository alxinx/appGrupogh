import db from '../config/bd.js';
import { tableroPrendasCortadas } from '../helpers/prendasCortadas.js';
import { confirmarTelasFicha } from '../helpers/fichasDeCorte.js';
import { vistaPreviaPase, pasarAConfeccion } from '../helpers/bancoPiezas.js';
import { actorDelPanel } from '../helpers/inventarioInsumos.js';
import { avisarPanelCorte } from '../helpers/tableroCorte.js';

// Tablero de lo cortado (admin/procesos): lo pinta la app de React frontend/src/apps/procesos,
// montada dentro de la pantalla Pug del listado de procesos. Reglas en helpers/prendasCortadas.js.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /admin/procesos/api/cortadas — { enCorte, cortadas }.
export async function tableroCortadasJson(req, res) {
    try {
        return res.json({ ok: true, ...(await tableroPrendasCortadas()) });
    } catch (e) {
        console.error('prendasCortadasController(tablero):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo cargar lo cortado. Intenta de nuevo.' });
    }
}

const fallo = (res, e, donde, mensaje) => {
    if (e.publico) return res.status(e.status || 422).json({ ok: false, mensaje: e.message });
    console.error(`prendasCortadasController(${donde}):`, e);
    return res.status(500).json({ ok: false, mensaje });
};
const fichaValida = (req, res) => {
    if (UUID.test(String(req.params.idFicha))) return true;
    res.status(404).json({ ok: false, mensaje: 'Esa ficha no existe.' });
    return false;
};

// POST /admin/procesos/api/fichas/:idFicha/confirmar-telas — "esta prenda lleva solo estas
// telas" (decidido con el dueño el 2026-12-19). Desde ahí puede pasar a confección.
export async function confirmarTelasJson(req, res) {
    if (!fichaValida(req, res)) return;
    try {
        await db.transaction((transaction) => confirmarTelasFicha({
            idFicha: req.params.idFicha, actor: actorDelPanel(req), idUsuario: req.usuario.idUsuario, transaction
        }));
    } catch (e) {
        return fallo(res, e, 'confirmarTelas', 'No se pudieron confirmar las telas. Intenta de nuevo.');
    }
    avisarPanelCorte();
    return res.json({ ok: true, mensaje: 'Telas confirmadas. Ya puedes pasar sus prendas a confección.' });
}

// GET /admin/procesos/api/fichas/:idFicha/pase — lo que pasaría a confección, sin guardar nada.
export async function vistaPreviaPaseJson(req, res) {
    if (!fichaValida(req, res)) return;
    try {
        return res.json({ ok: true, ...(await vistaPreviaPase(req.params.idFicha)) });
    } catch (e) {
        return fallo(res, e, 'vistaPreviaPase', 'No se pudo calcular el paso a confección. Intenta de nuevo.');
    }
}

// POST /admin/procesos/api/fichas/:idFicha/pase — "Pasar a proceso de confección" (decidido con
// el dueño el 2026-12-20): nace la orden de producción con las prendas completas y lo que sobra
// queda en el Banco de piezas.
export async function pasarAConfeccionJson(req, res) {
    if (!fichaValida(req, res)) return;
    let r;
    try {
        r = await db.transaction((transaction) => pasarAConfeccion({
            idFicha: req.params.idFicha, actor: actorDelPanel(req), idUsuario: req.usuario.idUsuario, transaction
        }));
    } catch (e) {
        return fallo(res, e, 'pasarAConfeccion', 'No se pudo pasar a confección. Intenta de nuevo.');
    }
    avisarPanelCorte();
    return res.json({
        ok: true,
        mensaje: `Nació la orden de confección ${r.orden.numeroProduccion} con ${r.prendas.toLocaleString('es-CO')} prenda(s).${r.alBanco ? ` ${r.alBanco.toLocaleString('es-CO')} pieza(s) quedaron en el Banco de piezas.` : ''}`,
        orden: { numero: r.orden.numeroProduccion, url: `/admin/procesos/ordenes/${r.orden.idOrdenProduccion}` }
    });
}
