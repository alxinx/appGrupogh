import { archivosApp } from '../helpers/appsReact.js';
import { talleresParaUbicar, guardarUbicacionTaller, geocodificarTaller } from '../helpers/ubicacionTalleres.js';

// Confeccionistas → Ubicación de talleres: revisar y corregir en un mapa las coordenadas de
// cada taller (decidido con el dueño el 2026-12-20). App de React (frontend/src/apps/ubicacionTalleres)
// dentro del layout del panel; las reglas viven en helpers/ubicacionTalleres.js.

const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
function fallo(res, e, contexto) {
    if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
    console.error(`ubicacionTalleresController(${contexto}):`, e);
    return res.status(500).json({ ok: false, mensaje: 'No se pudo completar. Intenta de nuevo.' });
}

// GET /admin/confeccionistas/ubicacion (Confeccionistas READ)
export function homeUbicacionTalleres(req, res) {
    return res.render('./administrador/produccion/ubicacionTalleres', {
        pagina: 'Confeccionistas',
        subPagina: 'Ubicación de talleres',
        currentPath: '/confeccionistas',
        appUbicacion: archivosApp('ubicacionTalleres'),
        // Clave de navegador del mapa: pública por naturaleza, restringida en Google Cloud al
        // dominio del panel. Nunca la de geocodificación, que es de servidor.
        claveMapa: process.env.GOOGLE_MAPS_BROWSER_KEY || ''
    });
}

// GET /admin/confeccionistas/ubicacion/api (Confeccionistas READ)
export async function talleresUbicacionJson(req, res) {
    try {
        return res.json({ ok: true, ...(await talleresParaUbicar()) });
    } catch (e) { return fallo(res, e, 'lista'); }
}

// POST /admin/confeccionistas/ubicacion/api/:idProveedor (Confeccionistas EDIT)
// { confirmar: true } o { latitud, longitud }
export async function guardarUbicacionJson(req, res) {
    const { idProveedor } = req.params;
    if (!UUID.test(idProveedor)) return res.status(404).json({ ok: false, mensaje: 'Ese taller no existe.' });
    try {
        const confirmar = req.body?.confirmar === true;
        const taller = await guardarUbicacionTaller({ idProveedor, confirmar, latitud: req.body?.latitud, longitud: req.body?.longitud });
        return res.json({ ok: true, taller });
    } catch (e) { return fallo(res, e, 'guardar'); }
}

// POST /admin/confeccionistas/ubicacion/api/:idProveedor/geocodificar (Confeccionistas EDIT)
export async function geocodificarJson(req, res) {
    const { idProveedor } = req.params;
    if (!UUID.test(idProveedor)) return res.status(404).json({ ok: false, mensaje: 'Ese taller no existe.' });
    try {
        return res.json({ ok: true, taller: await geocodificarTaller(idProveedor) });
    } catch (e) { return fallo(res, e, 'geocodificar'); }
}
