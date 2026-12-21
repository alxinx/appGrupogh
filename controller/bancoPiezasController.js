import { inventarioBancoPiezas } from '../helpers/bancoPiezas.js';
import { archivosApp } from '../helpers/appsReact.js';

// Banco de piezas (Insumos y materias primas): las piezas cortadas que sobraron al pasar una
// prenda a confección, por tela, prenda, color y rollo (decidido con el dueño el 2026-12-20).
// La pantalla es una app de React (frontend/src/apps/bancoPiezas) dentro del layout del panel;
// las reglas viven en helpers/bancoPiezas.js.

// GET /admin/insumos/banco-piezas (permiso "Banco de piezas" READ, seed/migracionPermisoBancoPiezas.js)
export function homeBancoPiezas(req, res) {
    return res.render('./administrador/produccion/bancoPiezas', {
        pagina: 'Insumos',
        subPagina: 'Banco de piezas',
        currentPath: '/insumos',
        appBanco: archivosApp('bancoPiezas')
    });
}

// GET /admin/insumos/banco-piezas/api — { prendas: [...] } (helpers/bancoPiezas.js)
export async function bancoPiezasJson(req, res) {
    try {
        return res.json({ ok: true, prendas: await inventarioBancoPiezas() });
    } catch (e) {
        console.error('bancoPiezasController(inventario):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo cargar el Banco de piezas. Intenta de nuevo.' });
    }
}
