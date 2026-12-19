import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { broadcast } from './sseManager.js';
import { adelantoMarcado, estadoVisible, ETIQUETA_ESTADO_ROLLO } from './rollosTela.js';
import { sumaPrendas, motivoNoSeparable } from './ordenesCorte.js';
import { clavePieza } from './rollosCorte.js';
import { etiquetaTalla } from './ordenesProduccion.js';

// Panel de corte y tendido (operador.grupogh.co, app de React frontend/src/apps/operador;
// diseño y reglas decididos con el dueño el 2026-12-01):
//   - Lotes pendientes de medir y tender: rollos sin tender, agrupados por lote (la tela +
//     color de una recepción, INSUMOS_ROLLOS.lote).
//   - Lotes extendidos en mesa: rollos tendidos (en reposo o ya listos), por lote y mesa.
//   - Por llegar (2026-12-02): lotes que un proveedor ya despachó (despacho enviado en su
//     portal) y que todavía no se reciben en bodega.
//   - Órdenes de corte (2026-12-02): las que esperan cortarse (borrador) y las cortadas en los
//     últimos DIAS_CORTADAS días, con su trazo, referencias, prendas por talla y rollos.
//     Solo lectura: el corte se registra en el panel (admin/procesos/cortes).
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
    try {
        broadcast(CANAL_PANEL_CORTE, 'tablero_actualizado', { en: Date.now() });
        // La pantalla del corte nuevo del panel (src/js/ordenCorteNueva.js) recarga sus rollos.
        broadcast('__ADMIN__', 'rollos_corte', { en: Date.now() });
    }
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

/**
 * "Finalizado manualmente por Diego P., 5 h 20 min antes de lo recomendado" (2026-12-02): solo
 * si se adelantó más que el margen (MARGEN_ADELANTO_MIN). Del empleado, nombre e inicial.
 */
const finalizadoManual = (r) => {
    const ms = r.finalizadoPor ? adelantoMarcado(r.listoProgramado, r.listoDesde) : null;
    return ms ? { por: nombreCorto(r.finalizadoPor), antesMin: Math.round(ms / 60000) } : null;
};

// Estados de una orden que todavía espera mercancía (las mismas en que el portal del proveedor
// sirve el pedido). Recibida o cancelada ya no espera nada.
const ORDEN_ESPERA = ['enviada', 'confirmada', 'en_transito'];

/**
 * Lotes por llegar: rollos de despachos enviados por el proveedor cuyo código todavía no está
 * en bodega (INSUMOS_ROLLOS), agrupados por lote. Lo que declaró el proveedor (kilos), no lo
 * medido: el rollo se confirma al recibir la orden.
 */
async function lotesPorLlegar() {
    const filas = await db.query(`
        SELECT COALESCE(r.lote, r.codigoRollo) lote, r.codigoRollo codigo, r.pesoKg,
               d.numero despacho, d.enviadoEn, o.numeroOrden, o.fechaEntregaEstimada, p.razonSocial proveedor,
               mat.nombre tela, a.valor color, a.codigo1 colorHex
        FROM DESPACHOS_PROVEEDOR_ROLLOS r
        JOIN DESPACHOS_PROVEEDOR d ON d.idDespacho = r.idDespacho AND d.estado = 'enviado'
        JOIN ORDENES_COMPRA o ON o.idOrdenCompra = d.idOrdenCompra AND o.estado IN (:estados)
        JOIN DETALLES_ORDEN_COMPRA det ON det.idDetalleOrdenCompra = r.idDetalleOrdenCompra
        JOIN MATERIAL mat ON mat.idMaterial = det.idMaterial
        LEFT JOIN ATRIBUTOS a ON a.idAtributo = det.idAtributoColor
        LEFT JOIN PROVEDORES p ON p.idProveedor = o.idProveedor
        WHERE r.codigoRollo IS NOT NULL AND r.devueltoEn IS NULL
          AND NOT EXISTS (SELECT 1 FROM INSUMOS_ROLLOS i WHERE i.codigoRollo = r.codigoRollo)
        ORDER BY d.enviadoEn, r.idRolloDeclarado`, { replacements: { estados: ORDEN_ESPERA }, type: QueryTypes.SELECT });

    const lotes = new Map();
    for (const f of filas) {
        const g = lotes.get(f.lote) || {
            lote: f.lote, tela: f.tela, color: f.color, colorHex: hexValido(f.colorHex), orden: f.numeroOrden, proveedor: f.proveedor,
            despacho: f.despacho, enviadoEn: iso(f.enviadoEn), fechaEstimada: diaIso(f.fechaEntregaEstimada),
            kg: 0, rollos: []
        };
        g.kg += n(f.pesoKg);
        g.rollos.push({ codigo: f.codigo, kg: n(f.pesoKg) });
        lotes.set(f.lote, g);
    }
    return [...lotes.values()].map(g => ({ ...g, kg: Number(g.kg.toFixed(3)) }));
}

// Cortadas que se siguen mostrando, para que el cortador vea lo que acaba de salir.
const DIAS_CORTADAS = 7;
const MAX_CORTADAS = 30;
/** Desde cuándo se muestran las órdenes cortadas: hace DIAS_CORTADAS días. */
export const inicioCortadas = (ahora) => new Date(ahora.getTime() - DIAS_CORTADAS * 86_400_000);

/**
 * Órdenes de corte para el operador: por cortar (todas) y cortadas hace poco. Tres consultas
 * fijas (cortes, referencias, rollos). Sin ids, costos ni la ruta del trazo: el corte se
 * nombra por su número (CT-N) y el rollo por su código.
 */
/**
 * Las órdenes para el portal y, aparte (no sale al navegador), las que pueden recibir rollos:
 * todas las por cortar, con su tela y su ancho, y si siguen sin tela (`sinTela`: a ésas se les
 * separan los rollos en reposo) o ya llevan rollos (a ésas solo se les suman rollos ya listos;
 * 2026-12-18). Se las ofrece aptoPara.
 * @returns { cortes, esperandoTela: [{ numero, idMaterial, anchoCm, sinTela }] }
 */
async function ordenesDeCorte(ahora) {
    const desde = inicioCortadas(ahora);
    const cortes = await db.query(`
        (SELECT c.idOrdenCorte, c.idMaterial, c.numeroCorte, c.estado, c.largoCm, c.anchoCm, c.fechaRequerida, c.notas, c.createdAt, c.cortadaEn, m.nombre tela
         FROM ORDENES_CORTE c JOIN MATERIAL m ON m.idMaterial = c.idMaterial
         WHERE c.deletedAt IS NULL AND c.estado = 'borrador')
        UNION ALL
        (SELECT c.idOrdenCorte, c.idMaterial, c.numeroCorte, c.estado, c.largoCm, c.anchoCm, c.fechaRequerida, c.notas, c.createdAt, c.cortadaEn, m.nombre tela
         FROM ORDENES_CORTE c JOIN MATERIAL m ON m.idMaterial = c.idMaterial
         WHERE c.deletedAt IS NULL AND c.estado = 'cortada' AND c.cortadaEn >= :desde
         ORDER BY c.cortadaEn DESC, c.idOrdenCorte LIMIT :max)`,
    { replacements: { desde, max: MAX_CORTADAS }, type: QueryTypes.SELECT });
    if (!cortes.length) return { cortes: [], esperandoTela: [] };

    const ids = cortes.map(c => c.idOrdenCorte);
    const [refs, rollos, piezas, sacadas] = await Promise.all([
        db.query(`SELECT idOrdenCorte, estilo, prendasPorCapa FROM ORDENES_CORTE_REFERENCIAS
                  WHERE idOrdenCorte IN (:ids) ORDER BY orden`, { replacements: { ids }, type: QueryTypes.SELECT }),
        db.query(`SELECT oc.idOrdenCorte, oc.capas, oc.cmUsados, r.codigoRollo codigo, COALESCE(r.lote, r.codigoRollo) lote,
                         r.estado, r.listoDesde, r.anchoCm, a.valor color, a.codigo1 colorHex,
                         oc.piezasRegistradasEn, oc.piezasRegistradasPor, oc.motivoFaltantes
                  FROM ORDENES_CORTE_ROLLOS oc
                  JOIN INSUMOS_ROLLOS r ON r.idRollo = oc.idRollo
                  LEFT JOIN ATRIBUTOS a ON a.idAtributo = oc.idAtributoColor
                  WHERE oc.idOrdenCorte IN (:ids) ORDER BY oc.idDetalle`, { replacements: { ids }, type: QueryTypes.SELECT }),
        // Las piezas que se cortan (sin las referencias excluidas) y lo que salió de cada rollo
        // (2026-12-15): el portal las nombra por referencia|pieza|talla, sin ids.
        db.query(`SELECT f.idOrdenCorte, f.estilo, p.nombrePieza pieza, p.talla, p.colocadas
                  FROM ORDENES_CORTE_PIEZAS p JOIN ORDENES_CORTE_REFERENCIAS f ON f.idReferencia = p.idReferencia
                  WHERE f.idOrdenCorte IN (:ids) AND (f.piezasSueltas IS NULL OR f.piezasSueltas <> 'excluir')
                  ORDER BY f.orden, p.idDetalle`, { replacements: { ids }, type: QueryTypes.SELECT }),
        db.query(`SELECT r.codigoRollo codigo, f.estilo, p.nombrePieza pieza, p.talla, x.sacadas
                  FROM ORDENES_CORTE_ROLLOS_PIEZAS x
                  JOIN ORDENES_CORTE_ROLLOS oc ON oc.idDetalle = x.idOrdenCorteRollo
                  JOIN INSUMOS_ROLLOS r ON r.idRollo = oc.idRollo
                  JOIN ORDENES_CORTE_PIEZAS p ON p.idDetalle = x.idPieza
                  JOIN ORDENES_CORTE_REFERENCIAS f ON f.idReferencia = p.idReferencia
                  WHERE oc.idOrdenCorte IN (:ids)`, { replacements: { ids }, type: QueryTypes.SELECT })
    ]);
    const piezasDe = piezas.reduce((m, p) => m.set(p.idOrdenCorte, [...(m.get(p.idOrdenCorte) || []), p]), new Map());
    const sacadasDe = sacadas.reduce((m, x) => {
        const de = m.get(x.codigo) || {};
        de[clavePieza(x.estilo, x.pieza, x.talla)] = n(x.sacadas);
        return m.set(x.codigo, de);
    }, new Map());
    const agrupar = (filas) => filas.reduce((m, f) => m.set(f.idOrdenCorte, [...(m.get(f.idOrdenCorte) || []), f]), new Map());
    const refsDe = agrupar(refs);
    const rollosDe = agrupar(rollos);
    const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v) || {};

    // Por cortar primero, la que se necesita antes arriba; después las cortadas, la última arriba.
    const clave = (c) => (c.estado === 'borrador' ? `0${diaIso(c.fechaRequerida)}${iso(c.createdAt)}` : `1${-new Date(c.cortadaEn).getTime()}`);
    cortes.sort((a, b) => clave(a).localeCompare(clave(b)));
    const esperandoTela = cortes.filter(c => c.estado === 'borrador')
        .map(c => ({ numero: c.numeroCorte, idMaterial: c.idMaterial, anchoCm: n(c.anchoCm), sinTela: !(rollosDe.get(c.idOrdenCorte) || []).length }));
    return { esperandoTela, cortes: cortes.map(c => {
        const susRollos = rollosDe.get(c.idOrdenCorte) || [];
        const capas = susRollos.reduce((s, r) => s + n(r.capas), 0);
        const referencias = (refsDe.get(c.idOrdenCorte) || []).map(r => {
            const porTalla = json(r.prendasPorCapa);
            return {
                estilo: r.estilo,
                prendas: sumaPrendas(porTalla) * capas,
                // Prendas por talla del corte entero (por capa × capas).
                tallas: Object.entries(porTalla).filter(([, x]) => n(x) > 0).map(([t, x]) => ({ talla: etiquetaTalla(t), prendas: n(x) * capas }))
            };
        });
        return {
            numero: c.numeroCorte, estado: c.estado, tela: c.tela,
            largoM: m2(c.largoCm), anchoM: m2(c.anchoCm), fechaRequerida: diaIso(c.fechaRequerida),
            notas: c.notas || null, creadaEn: iso(c.createdAt), cortadaEn: iso(c.cortadaEn),
            capas, prendas: referencias.reduce((s, r) => s + r.prendas, 0), referencias,
            // Las piezas que salen de una capa (lo esperado de un rollo es × sus capas).
            piezas: (piezasDe.get(c.idOrdenCorte) || []).map(p => ({
                clave: clavePieza(p.estilo, p.pieza, p.talla), estilo: p.estilo, pieza: p.pieza, talla: etiquetaTalla(p.talla), porCapa: n(p.colocadas)
            })),
            // Guardada sin tela (2026-12-11): todavía no tiene rollos; se le eligen en el panel.
            sinTela: c.estado === 'borrador' && !susRollos.length,
            // Cada rollo con sus capas y los metros que gasta, y si ya está listo para cortar.
            rollos: susRollos.map(r => {
                const visible = estadoVisible(r, ahora);
                return {
                    codigo: r.codigo, lote: r.lote, color: r.color, colorHex: hexValido(r.colorHex), capas: n(r.capas),
                    anchoM: r.anchoCm === null ? null : m2(r.anchoCm),   // el medido al tender (null = sin medir)
                    metros: m2(r.cmUsados), estado: ETIQUETA_ESTADO_ROLLO[visible] || visible, listo: visible === 'listo',
                    // Lo que salió de verdad, si el cortador ya lo anotó (2026-12-15).
                    piezas: r.piezasRegistradasEn ? {
                        sacadas: sacadasDe.get(r.codigo) || {}, motivo: r.motivoFaltantes || null,
                        en: iso(r.piezasRegistradasEn), por: nombreCorto(r.piezasRegistradasPor)
                    } : null
                };
            })
        };
    }) };
}

/** Un DATEONLY como 'AAAA-MM-DD' (el driver puede darlo como texto o como fecha). */
export const diaIso = (d) => (!d ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const hexValido = (h) => (/^#[0-9a-f]{3,8}$/i.test(h || '') ? h : null);

/** Lo común de un lote, pendiente o extendido. */
const baseLote = (r) => ({
    lote: r.lote, tela: r.tela, color: r.color, colorHex: hexValido(r.colorHex),
    orden: r.numeroOrden, proveedor: r.proveedor
});

/**
 * Lotes pendientes de medir y reposar: los rollos sin tender, un grupo por lote, con sus kilos,
 * cuándo se confirmó (el rollo más viejo) y cuántos faltan por medir. Pura: recibe las filas
 * de la consulta del tablero, que vienen por createdAt, así que el primero de cada lote es el
 * más viejo.
 */
export function agruparPendientes(rollos) {
    const pendientes = new Map();
    for (const r of rollos.filter(f => f.estado === 'sin_tender')) {
        // reposoHoras: las recomendadas de la tela; el modal las propone y se pueden cambiar.
        const g = pendientes.get(r.lote) || { ...baseLote(r), confirmado: r.createdAt, kg: 0, reposoHoras: n(r.reposoHoras), rollos: [] };
        g.kg += n(r.pesoKg);
        g.rollos.push({ codigo: r.codigo, kg: r.pesoKg === null ? null : n(r.pesoKg), metros: r.cm === null ? null : m2(r.cm) });
        pendientes.set(r.lote, g);
    }
    return [...pendientes.values()].map(g => ({
        ...g, kg: Number(g.kg.toFixed(3)), confirmado: iso(g.confirmado),
        sinMedir: g.rollos.filter(r => r.metros === null).length
    }));
}

/** El rango de ancho de un lote: el rollo más angosto y el más ancho (cada rollo mide distinto). */
function sumarAncho(g, anchoCm) {
    if (anchoCm === null) return;
    const a = m2(anchoCm);
    g.anchoMinM = g.anchoMinM === null ? a : Math.min(g.anchoMinM, a);
    g.anchoMaxM = g.anchoMaxM === null ? a : Math.max(g.anchoMaxM, a);
}

/**
 * Los cortes (su número) a los que este rollo tendido les sirve: en reposo, solo los que siguen
 * sin tela (se le separa); ya listo, también los que ya llevan rollos (se le suma: 2026-12-18).
 */
export const aptoPara = (r, esperandoTela, ahora) => esperandoTela
    .filter(c => (c.sinTela || estadoVisible(r, ahora) === 'listo') && !motivoNoSeparable({ codigo: r.codigo, estado: r.estado, listoDesde: r.listoDesde, idMaterial: r.idMaterial,
        idAtributoColor: r.idAtributoColor, anchoCm: r.anchoCm === null ? null : n(r.anchoCm) }, c, ahora, { conListos: true }))
    .map(c => c.numero);

/** Del que queda listo primero al último; a la misma hora, por código (R-9 antes que R-10). */
const porListo = (a, b) => String(a.listoDesde).localeCompare(String(b.listoDesde)) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true });

/**
 * Lotes en reposo: los rollos tendidos, un grupo por lote + mesa (un lote puede tenderse en
 * partes), con el rango de ancho, kilos, metros y cada rollo con cuándo queda listo. El lote
 * está tendido desde su primer rollo y listo con el último; el que queda listo primero, arriba.
 * Pura: recibe las filas de la consulta y el nombre de cada mesa.
 */
export function agruparExtendidos(rollos, nombreMesa, esperandoTela = [], ahora = new Date()) {
    const extendidos = new Map();
    for (const r of rollos.filter(f => f.estado !== 'sin_tender')) {
        const clave = `${r.lote}|${r.idMesa}`;
        const g = extendidos.get(clave) || {
            ...baseLote(r), mesa: nombreMesa.get(r.idMesa) ?? null, tendidoEn: r.tendidoEn, listoDesde: r.listoDesde,
            reposoHoras: n(r.reposoHoras), rollos: [], kg: 0, metros: 0, anchoMinM: null, anchoMaxM: null, responsable: nombreCorto(r.responsable)
        };
        sumarAncho(g, r.anchoCm);
        if (r.tendidoEn && (!g.tendidoEn || r.tendidoEn < g.tendidoEn)) g.tendidoEn = r.tendidoEn;
        if (r.listoDesde && (!g.listoDesde || r.listoDesde > g.listoDesde)) g.listoDesde = r.listoDesde;
        // Cada rollo con su ancho, kilos, metros (null sin medir) y cuándo queda listo: el
        // panel muestra cuánto le falta a cada uno (2026-12-02).
        g.rollos.push({
            codigo: r.codigo, anchoM: r.anchoCm === null ? null : m2(r.anchoCm), kg: r.pesoKg === null ? null : n(r.pesoKg),
            metros: r.cm === null ? null : m2(r.cm), tendidoEn: iso(r.tendidoEn), listoDesde: iso(r.listoDesde),
            finalizadoManual: finalizadoManual(r),
            // Separar para un corte sin tela (2026-12-11): para cuál está apartado y, si está
            // libre, para cuáles sirve (misma regla que el servidor al separar).
            // Ya está en una orden por cortar (con su largo y capas): no se devuelve (2026-12-12).
            enCorte: r.enCorte || null,
            separadoPara: r.separadoPara || null,
            aptoPara: r.separadoPara ? [] : aptoPara(r, esperandoTela, ahora)
        });
        g.kg += n(r.pesoKg);
        g.metros += m2(r.cm);
        extendidos.set(clave, g);
    }
    return [...extendidos.values()]
        .map(g => ({ ...g, kg: Number(g.kg.toFixed(3)), metros: Number(g.metros.toFixed(2)), tendidoEn: iso(g.tendidoEn), listoDesde: iso(g.listoDesde), rollos: g.rollos.sort(porListo) }))
        .sort((a, b) => String(a.listoDesde).localeCompare(String(b.listoDesde)));
}

export async function tableroCorte() {
    const ahora = new Date();
    const [mesas, rollos, porLlegar, { cortes, esperandoTela }] = await Promise.all([
        db.query('SELECT m.idMesa, m.nombre FROM MESAS_CORTE m', { type: QueryTypes.SELECT }),
        // Los rollos en bodega (sin tender o tendidos), con su tela, color, orden y proveedor.
        // El responsable del tendido es el último "tendido" de la bitácora del rollo.
        db.query(`
            SELECT r.codigoRollo codigo, COALESCE(r.lote, r.codigoRollo) lote, r.estado, r.idMesa, r.idMaterial, r.idAtributoColor,
                   sep.numeroCorte separadoPara,
                   -- La orden de corte por cortar que ya tiene este rollo (2026-12-12): no se devuelve.
                   (SELECT oc.numeroCorte FROM ORDENES_CORTE_ROLLOS ocr JOIN ORDENES_CORTE oc ON oc.idOrdenCorte = ocr.idOrdenCorte
                     WHERE ocr.idRollo = r.idRollo AND oc.estado = 'borrador' AND oc.deletedAt IS NULL LIMIT 1) enCorte,
                   r.metrajeActualCm cm, r.pesoKg, r.anchoCm, r.createdAt, r.tendidoEn, r.listoDesde, r.listoProgramado,
                   mat.nombre tela, mat.reposoHoras, a.valor color, a.codigo1 colorHex,
                   o.numeroOrden, p.razonSocial proveedor,
                   (SELECT e.nombreUsuario FROM INSUMOS_ROLLOS_ESTADOS e
                     WHERE e.idRollo = r.idRollo AND e.accion = 'tendido' ORDER BY e.idRegistro DESC LIMIT 1) responsable,
                   -- Quién finalizó el extendido antes de tiempo (el empleado del código), en este tendido.
                   (SELECT COALESCE(e.nombreEmpleado, e.nombreUsuario) FROM INSUMOS_ROLLOS_ESTADOS e
                     WHERE e.idRollo = r.idRollo AND e.accion = 'listo_adelantado' AND e.createdAt >= r.tendidoEn
                     ORDER BY e.idRegistro DESC LIMIT 1) finalizadoPor
            FROM INSUMOS_ROLLOS r
            JOIN MATERIAL mat ON mat.idMaterial = r.idMaterial
            LEFT JOIN ATRIBUTOS a ON a.idAtributo = r.idAtributoColor
            LEFT JOIN INSUMOS_CAPAS c ON c.idCapa = r.idCapa
            LEFT JOIN DETALLES_ORDEN_COMPRA d ON d.idDetalleOrdenCompra = COALESCE(r.idDetalleOrdenCompra, c.idDetalleOrdenCompra)
            LEFT JOIN ORDENES_COMPRA o ON o.idOrdenCompra = d.idOrdenCompra
            LEFT JOIN PROVEDORES p ON p.idProveedor = o.idProveedor
            LEFT JOIN ORDENES_CORTE sep ON sep.idOrdenCorte = r.idOrdenCorteSeparado AND sep.deletedAt IS NULL
            WHERE r.estado IN ('sin_tender', 'tendido')
            ORDER BY r.createdAt, r.codigoRollo`, { type: QueryTypes.SELECT }),
        lotesPorLlegar(),
        ordenesDeCorte(ahora)
    ]);

    const nombreMesa = new Map(mesas.map(m => [m.idMesa, m.nombre]));

    // Las mesas no van al navegador (2026-12-02: el panel ya no las elige); el nombre de la
    // mesa de un lote tendido sí, si se tendió en una.
    return {
        ahora: ahora.toISOString(),
        pendientes: agruparPendientes(rollos),
        extendidos: agruparExtendidos(rollos, nombreMesa, esperandoTela, ahora),
        porLlegar,
        cortes
    };
}
