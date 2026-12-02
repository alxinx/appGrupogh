import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { broadcast } from './sseManager.js';

// Panel de corte y tendido (operador.grupogh.co, app de React frontend/src/apps/operador;
// diseño y reglas decididos con el dueño el 2026-12-01):
//   - Lotes pendientes de medir y tender: rollos sin tender, agrupados por lote (la tela +
//     color de una recepción, INSUMOS_ROLLOS.lote).
//   - Lotes extendidos en mesa: rollos tendidos (en reposo o ya listos), por lote y mesa.
//   - De las mesas (MESAS_CORTE), solo el nombre de la de un lote tendido en una (el panel ya
//     no elige mesa desde el 2026-12-02).
//
// Lo que sale de acá llega al navegador del operador, así que va lo justo para pintar la
// pantalla y hacer sus acciones (regla del dueño: ningún dato ni token que no sea
// estrictamente necesario en el frontend). Sin ids internos, rutas de archivos ni costos: un
// lote se identifica por su código (LOT-…), un rollo por su código (R-…) y una mesa por su
// número (la acción de tender lo necesita). Del responsable, solo nombre e inicial.
//
// Consultas fijas, sin importar cuántos lotes o rollos haya (CLAUDE.md §7).

/** Canal en vivo del panel: un evento sin datos; la pantalla vuelve a pedir el tablero. */
export const CANAL_PANEL_CORTE = 'panel_corte';

/**
 * Avisa al panel de corte que algo de los rollos cambió (recepción, tendido, medición, corte,
 * ajuste). DESPUÉS del commit y nunca lanza (CLAUDE.md §9 y §13).
 */
export function avisarPanelCorte() {
    try { broadcast(CANAL_PANEL_CORTE, 'tablero_actualizado', { en: Date.now() }); }
    catch (e) { console.error('tableroCorte(avisar):', e); }
}

const n = (v) => Number(v) || 0;
const m2 = (cm) => Number((n(cm) / 100).toFixed(2));
const iso = (f) => (f ? new Date(f).toISOString() : null);
/** "Carlos Mendoza" → "Carlos M.": quién, sin el nombre completo. */
const nombreCorto = (nombre) => {
    const [primero, segundo] = String(nombre || '').trim().split(/\s+/);
    return primero ? `${primero}${segundo ? ` ${segundo[0]}.` : ''}` : null;
};

export async function tableroCorte() {
    const [mesas, rollos] = await Promise.all([
        db.query('SELECT m.idMesa, m.nombre FROM MESAS_CORTE m', { type: QueryTypes.SELECT }),
        // Los rollos en bodega (sin tender o tendidos), con su tela, color, orden y proveedor.
        // El responsable del tendido es el último "tendido" de la bitácora del rollo.
        db.query(`
            SELECT r.codigoRollo codigo, COALESCE(r.lote, r.codigoRollo) lote, r.estado, r.idMesa,
                   r.metrajeActualCm cm, r.pesoKg, r.anchoCm, r.createdAt, r.tendidoEn, r.listoDesde,
                   mat.nombre tela, mat.reposoHoras, a.valor color, a.codigo1 colorHex,
                   o.numeroOrden, p.razonSocial proveedor,
                   (SELECT e.nombreUsuario FROM INSUMOS_ROLLOS_ESTADOS e
                     WHERE e.idRollo = r.idRollo AND e.accion = 'tendido' ORDER BY e.idRegistro DESC LIMIT 1) responsable
            FROM INSUMOS_ROLLOS r
            JOIN MATERIAL mat ON mat.idMaterial = r.idMaterial
            LEFT JOIN ATRIBUTOS a ON a.idAtributo = r.idAtributoColor
            LEFT JOIN INSUMOS_CAPAS c ON c.idCapa = r.idCapa
            LEFT JOIN DETALLES_ORDEN_COMPRA d ON d.idDetalleOrdenCompra = COALESCE(r.idDetalleOrdenCompra, c.idDetalleOrdenCompra)
            LEFT JOIN ORDENES_COMPRA o ON o.idOrdenCompra = d.idOrdenCompra
            LEFT JOIN PROVEDORES p ON p.idProveedor = o.idProveedor
            WHERE r.estado IN ('sin_tender', 'tendido')
            ORDER BY r.createdAt, r.codigoRollo`, { type: QueryTypes.SELECT })
    ]);

    const nombreMesa = new Map(mesas.map(m => [m.idMesa, m.nombre]));
    const base = (r) => ({
        lote: r.lote, tela: r.tela, color: r.color, colorHex: /^#[0-9a-f]{3,8}$/i.test(r.colorHex || '') ? r.colorHex : null,
        orden: r.numeroOrden, proveedor: r.proveedor
    });

    // Pendientes: un grupo por lote.
    const pendientes = new Map();
    // Extendidos: un grupo por lote + mesa (un lote puede tenderse en partes).
    const extendidos = new Map();
    for (const r of rollos) {
        if (r.estado === 'sin_tender') {
            // reposoHoras: las recomendadas de la tela; el modal las propone y se pueden cambiar.
            const g = pendientes.get(r.lote) || { ...base(r), confirmado: r.createdAt, kg: 0, reposoHoras: n(r.reposoHoras), rollos: [] };
            if (r.createdAt < g.confirmado) g.confirmado = r.createdAt;
            g.kg += n(r.pesoKg);
            g.rollos.push({ codigo: r.codigo, kg: r.pesoKg === null ? null : n(r.pesoKg), metros: r.cm === null ? null : m2(r.cm) });
            pendientes.set(r.lote, g);
        } else {
            const clave = `${r.lote}|${r.idMesa ?? ''}`;
            const g = extendidos.get(clave) || {
                ...base(r), mesa: nombreMesa.get(r.idMesa) ?? null, tendidoEn: r.tendidoEn, listoDesde: r.listoDesde,
                reposoHoras: n(r.reposoHoras), rollos: [], kg: 0, metros: 0, anchoMinM: null, anchoMaxM: null, responsable: nombreCorto(r.responsable)
            };
            // Cada rollo tiene su ancho: el lote muestra el rango (el más angosto y el más ancho).
            if (r.anchoCm !== null) {
                const a = m2(r.anchoCm);
                g.anchoMinM = g.anchoMinM === null ? a : Math.min(g.anchoMinM, a);
                g.anchoMaxM = g.anchoMaxM === null ? a : Math.max(g.anchoMaxM, a);
            }
            // El lote está listo cuando lo está su último rollo; tendido desde el primero.
            if (r.tendidoEn && (!g.tendidoEn || r.tendidoEn < g.tendidoEn)) g.tendidoEn = r.tendidoEn;
            if (r.listoDesde && (!g.listoDesde || r.listoDesde > g.listoDesde)) g.listoDesde = r.listoDesde;
            // Cada rollo con su ancho, kilos, metros (null sin medir) y cuándo queda listo: el
            // panel muestra cuánto le falta a cada uno (2026-12-02).
            g.rollos.push({
                codigo: r.codigo, anchoM: r.anchoCm === null ? null : m2(r.anchoCm), kg: r.pesoKg === null ? null : n(r.pesoKg),
                metros: r.cm === null ? null : m2(r.cm), tendidoEn: iso(r.tendidoEn), listoDesde: iso(r.listoDesde)
            });
            g.kg += n(r.pesoKg);
            g.metros += m2(r.cm);
            extendidos.set(clave, g);
        }
    }

    const listaPendientes = [...pendientes.values()].map(g => ({
        ...g, kg: Number(g.kg.toFixed(3)), confirmado: iso(g.confirmado),
        sinMedir: g.rollos.filter(r => r.metros === null).length
    }));
    const listaExtendidos = [...extendidos.values()]
        .map(g => ({ ...g, kg: Number(g.kg.toFixed(3)), metros: Number(g.metros.toFixed(2)), tendidoEn: iso(g.tendidoEn), listoDesde: iso(g.listoDesde),
            rollos: g.rollos.sort((a, b) => String(a.listoDesde).localeCompare(String(b.listoDesde)) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true })) }))
        // El que queda listo primero, arriba.
        .sort((a, b) => String(a.listoDesde).localeCompare(String(b.listoDesde)));

    // Las mesas no van al navegador (2026-12-02: el panel ya no las elige); el nombre de la
    // mesa de un lote tendido sí, si se tendió en una.
    return {
        ahora: new Date().toISOString(),
        pendientes: listaPendientes,
        extendidos: listaExtendidos
    };
}
