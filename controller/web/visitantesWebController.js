// Interesados en un producto ("avísame") con su baja, y seguimiento de visitantes del sitio.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { Productos, Interesados, VisitantesWeb, VisitasProducto } from '../../models/index.js';
import { idInteresDeTokenBaja } from '../../helpers/bajaInteresados.js';
import { WEB_STORE_URL, LOGO_URL, NOMBRE_EMPRESA, SOPORTE_EMAIL } from '../../config/marca.js';

// Crea o actualiza el visitante anónimo (cookieId) con los datos de identificación recibidos.
async function upsertVisitante(cookieId, datos) {
    const [visitante] = await VisitantesWeb.findOrCreate({ where: { cookieId }, defaults: datos });
    await visitante.update({ ...datos, ultimaVisita: new Date() });
    return visitante;
}

// POST /api/web/interesado
export const postInteresado = async (req, res) => {
    try {
        const { nombreCliente, canalContacto, canal, producto, cookieId, consentimiento } = req.body;
        if (!nombreCliente?.trim() || !canalContacto || !canal?.trim() || !producto) {
            return res.status(400).json({ success: false, message: 'Faltan campos obligatorios' });
        }
        if (!['whatsapp', 'email'].includes(canalContacto)) {
            return res.status(400).json({ success: false, message: 'canalContacto inválido' });
        }
        await Interesados.create({
            nombreCliente: nombreCliente.trim(),
            canalContacto,
            canal: canal.trim(),
            producto,
        });

        // El aviso de "notificarme" solo autoriza ese contacto puntual; solo se liga a
        // remarketing (VisitantesWeb) si el visitante marcó explícitamente el consentimiento.
        if (cookieId && typeof cookieId === 'string' && consentimiento) {
            const datos = { nombre: nombreCliente.trim(), consentimiento: true, consentimientoFecha: new Date() };
            if (canalContacto === 'email') datos.email = canal.trim();
            if (canalContacto === 'whatsapp') datos.telefono = canal.trim();
            await upsertVisitante(cookieId, datos);
        }

        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.postInteresado:', e);
        return res.status(500).json({ success: false, message: 'Error al guardar' });
    }
};

// La página que ve el cliente al darse de baja desde el correo. Es del sitio público, no del
// correo: misma letra y tokens que grupoghweb (DM Sans, negro #0A0A0A, texto atenuado
// #767676 y el rosa #D4158F del hover, src/app/globals.css) y la misma composición que su
// página de "no encontrado". Los textos son fijos, nunca vienen de la petición.
function paginaBaja({ titulo, mensaje }) {
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${titulo} · ${NOMBRE_EMPRESA}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700;900&display=swap">
<style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 48px 20px;
           font-family: 'DM Sans', system-ui, sans-serif; background: #fff; color: #0A0A0A; text-align: center; }
    main { max-width: 28rem; }
    img { width: 72px; height: 72px; border-radius: 50%; margin-bottom: 28px; }
    h1 { margin: 0 0 12px; font-size: clamp(1.5rem, 4vw, 1.875rem); font-weight: 900; letter-spacing: -0.025em; line-height: 1.15; }
    p { margin: 0; font-size: 1rem; line-height: 1.6; color: #767676; }
    a { display: inline-block; margin-top: 32px; font-size: .875rem; font-weight: 700; color: rgba(10,10,10,.6);
        text-decoration: underline; text-underline-offset: 4px; transition: color .15s; }
    a:hover, a:focus-visible { color: #D4158F; }
    a:focus-visible { outline: 2px solid #D4158F; outline-offset: 4px; border-radius: 2px; }
</style>
</head>
<body>
<main>
    <img src="${LOGO_URL}" alt="${NOMBRE_EMPRESA}">
    <h1>${titulo}</h1>
    <p>${mensaje}</p>
    <a href="${WEB_STORE_URL}">Volver a la tienda</a>
</main>
</body>
</html>`;
}

// GET /api/web/interesado/baja?token=... — clic desde el correo de "producto disponible".
// Nunca distingue "token inválido" de "ya estaba dado de baja" con detalle: cualquier caso
// que no sea éxito responde el mismo mensaje genérico, no hay nada que un atacante pueda
// aprender probando tokens acá.
export const darDeBajaInteresado = async (req, res) => {
    try {
        const idInteres = idInteresDeTokenBaja(req.query.token);
        await Interesados.update({ activo: false }, { where: { idInteres, activo: true } });
        return res.status(200).send(paginaBaja({ titulo: 'Listo, te diste de baja', mensaje: 'No vas a recibir más avisos de este producto.' }));
    } catch (e) {
        return res.status(400).send(paginaBaja({ titulo: 'Este enlace ya no sirve', mensaje: `No es válido o ya expiró. Si sigues recibiendo avisos, escríbenos a ${SOPORTE_EMAIL}.` }));
    }
};

// POST /api/web/visitante/track — registra la visita anónima y, opcionalmente, la vista de un producto.
export const trackVisita = async (req, res) => {
    try {
        const { cookieId, idProducto, utmSource, utmMedium, utmCampaign, referrer } = req.body;
        if (!cookieId || typeof cookieId !== 'string') {
            return res.status(400).json({ success: false, message: 'cookieId requerido' });
        }

        const visitante = await upsertVisitante(cookieId, { utmSource, utmMedium, utmCampaign, referrer });

        if (idProducto) {
            const existe = await Productos.findByPk(idProducto, { attributes: ['idProducto'] });
            if (existe) {
                await VisitasProducto.create({ idProducto, idVisitante: visitante.idVisitante });
            }
        }

        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.trackVisita:', e);
        return res.status(500).json({ success: false, message: 'Error al registrar visita' });
    }
};

// POST /api/web/visitante/identificar — liga el cookieId anónimo a datos de contacto reales.
export const identificarVisitante = async (req, res) => {
    try {
        const { cookieId, nombre, email, telefono, consentimiento } = req.body;
        if (!cookieId || typeof cookieId !== 'string') {
            return res.status(400).json({ success: false, message: 'cookieId requerido' });
        }
        if (!email?.trim() && !telefono?.trim()) {
            return res.status(400).json({ success: false, message: 'Se requiere email o teléfono' });
        }

        const datos = {};
        if (nombre?.trim()) datos.nombre = nombre.trim();
        if (email?.trim()) datos.email = email.trim();
        if (telefono?.trim()) datos.telefono = telefono.trim();
        if (consentimiento) {
            datos.consentimiento = true;
            datos.consentimientoFecha = new Date();
        }

        await upsertVisitante(cookieId, datos);
        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.identificarVisitante:', e);
        return res.status(500).json({ success: false, message: 'Error al guardar' });
    }
};
