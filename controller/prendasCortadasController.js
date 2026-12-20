import { tableroPrendasCortadas } from '../helpers/prendasCortadas.js';

// Tablero de lo cortado (admin/procesos): lo pinta la app de React frontend/src/apps/procesos,
// montada dentro de la pantalla Pug del listado de procesos. Reglas en helpers/prendasCortadas.js.

// GET /admin/procesos/api/cortadas — { enCorte, cortadas }.
export async function tableroCortadasJson(req, res) {
    try {
        return res.json({ ok: true, ...(await tableroPrendasCortadas()) });
    } catch (e) {
        console.error('prendasCortadasController(tablero):', e);
        return res.status(500).json({ ok: false, mensaje: 'No se pudo cargar lo cortado. Intenta de nuevo.' });
    }
}
