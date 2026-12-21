// El detalle de una orden de corte ya presentado (`detalleCorte`) y su hoja en PDF
// (`enviarPdfCorte`). Una sola copia para el panel (controller/ordenCorteController.js) y el
// portal del operador (controller/operadorController.js); salió del controlador del panel
// para que ningún controlador importe de otro.
import { OrdenCorte, OrdenCorteReferencia, OrdenCortePieza, OrdenCorteRollo, FichaConfeccion, FichaConfeccionDxf, Material, InsumoRollo, Atributos, OrdenProduccion, Familia, InsumoCapa, DetallesOrdenCompra, OrdenesCompra, Provedores } from '../models/index.js';
import { pdfOrdenCorte } from './ordenCortePdf.js';
import { estadoVisible, ETIQUETA_ESTADO_ROLLO } from './rollosTela.js';
import { resultadoReferencia } from './trazo.js';
import { etiquetaTalla } from './ordenesProduccion.js';
import { cantidadesDeCorte, faltantesFicha } from './ordenesCorte.js';
import { dec } from './unidadesInsumo.js';

// Piezas que sobran por capa con lo que se guardó (prendasPorCapa ya tiene las respuestas).
const sueltasCon = (ref, porPrenda) => ref.piezas
    .map(p => {
        const usadas = (ref.prendasPorCapa?.[p.talla] || 0) * (porPrenda[`${p.nombrePieza}|${p.talla}`] || 1);
        return { nombre: p.nombrePieza, talla: p.talla, cantidad: p.colocadas - usadas };
    })
    .filter(s => s.cantidad > 0);

// El detalle de un corte, ya presentado: una sola copia para la pantalla y el PDF. null si no
// existe. Consultas fijas: referencias y rollos van con `separate` (una consulta cada uno).
export async function detalleCorte(idOrdenCorte) {
    const corte = await OrdenCorte.findByPk(idOrdenCorte, {
        include: [
            { model: Material, as: 'material', attributes: ['idMaterial', 'nombre', 'codigoMaterial'] },
            {
                model: OrdenCorteReferencia, as: 'referencias', separate: true, order: [['orden', 'ASC']],
                include: [
                    { model: OrdenCortePieza, as: 'piezas' },
                    {
                        model: FichaConfeccion, as: 'ficha', attributes: ['idFicha', 'referencia', 'estado', 'idMolde', 'telasConfirmadas'],
                        include: [{
                            model: FichaConfeccionDxf, as: 'dxf', attributes: ['idFamiliaAsociada'],
                            include: [{ model: Familia, as: 'familiaAsociada', attributes: ['nombreFamilia'] }]
                        }]
                    }
                ]
            },
            {
                model: OrdenCorteRollo, as: 'rollos', separate: true, order: [['idDetalle', 'ASC']],
                include: [
                    {
                        model: InsumoRollo, as: 'rollo', attributes: ['idRollo', 'codigoRollo', 'estado', 'listoDesde', 'metrajeActualCm'],
                        // El proveedor de la tela: la compra que hizo entrar la capa del rollo
                        // (un rollo que entró por ajuste no tiene).
                        include: [{
                            model: InsumoCapa, as: 'capa', attributes: ['idCapa'],
                            include: [{
                                model: DetallesOrdenCompra, as: 'detalleOrdenCompra', attributes: ['idDetalleOrdenCompra'],
                                include: [{
                                    model: OrdenesCompra, as: 'orden', attributes: ['idOrdenCompra'],
                                    include: [{ model: Provedores, as: 'proveedor', attributes: ['razonSocial'] }]
                                }]
                            }]
                        }]
                    },
                    { model: Atributos, as: 'color', attributes: ['idAtributo', 'valor', 'codigo1'] }
                ]
            },
            { model: OrdenProduccion, as: 'ordenesConfeccion', attributes: ['idOrdenProduccion', 'numeroProduccion', 'referencia', 'estado'] }
        ]
    });
    if (!corte) return null;

    const capasTotal = corte.rollos.reduce((s, r) => s + r.capas, 0);
    const colores = [];
    for (const r of corte.rollos) {
        if (!colores.some(c => c.idAtributo === r.idAtributoColor)) colores.push({ idAtributo: r.idAtributoColor, valor: r.color?.valor || '—', hex: r.color?.codigo1 || null });
    }
    const ahora = new Date();
    const rollos = corte.rollos.map(r => {
        const visible = r.rollo ? estadoVisible(r.rollo, ahora) : 'agotado';
        return {
            codigo: r.rollo?.codigoRollo || '—', color: r.color?.valor || '—', colorHex: r.color?.codigo1 || null,
            capas: r.capas, metros: Number(r.cmUsados) / 100, costo: r.costo,
            estado: ETIQUETA_ESTADO_ROLLO[visible] || visible,
            // En borrador: ¿todavía se puede cortar?
            problema: corte.estado !== 'borrador' ? null
                : visible !== 'listo' ? 'ya no está listo para cortar'
                    : Number(r.rollo.metrajeActualCm) < Number(r.cmUsados) ? 'ya no le alcanza la tela' : null
        };
    });

    const referencias = corte.referencias.map(ref => {
        const colocadas = ref.piezas.map(p => ({ nombre: p.nombrePieza, talla: p.talla, colocadas: p.colocadas, porPrenda: p.porPrenda }));
        const tallas = Object.keys(ref.prendasPorCapa || {});
        const resultado = resultadoReferencia({ colocadas, receta: null, faltanPiezas: ref.faltanPiezas, piezasSueltas: ref.piezasSueltas });
        const cantidades = ref.piezasSueltas === 'excluir' ? [] : cantidadesDeCorte(ref.prendasPorCapa, corte.rollos);
        const celda = new Map(cantidades.map(c => [`${c.idAtributoColor}|${c.talla}`, c.cantidad]));
        const porPrenda = Object.fromEntries(colocadas.map(p => [`${p.nombre}|${p.talla}`, p.porPrenda]));
        const areaReferenciaConCapas = dec(ref.areaCm2).times(capasTotal);
        const costoTelaPorPieza = (p) => {
            if (ref.costoTela === null || p.colocadas <= 0 || !areaReferenciaConCapas.gt(0)) return null;
            return dec(ref.costoTela).times(dec(p.areaCm2))
                .div(dec(p.colocadas).times(areaReferenciaConCapas))
                .toDecimalPlaces(2).toFixed(2);
        };
        return {
            estilo: ref.estilo,
            ficha: ref.ficha ? { idFicha: ref.ficha.idFicha, referencia: ref.ficha.referencia, estado: ref.ficha.estado, faltan: faltantesFicha(ref.ficha) } : null,
            fichaCreadaEnCorte: ref.fichaCreadaEnCorte,
            excluida: ref.piezasSueltas === 'excluir',
            pendientes: ref.piezasSueltas === 'pendientes',
            faltanPiezas: ref.faltanPiezas,
            tallas: tallas.map(t => ({ codigo: t, etiqueta: etiquetaTalla(t), porCapa: ref.prendasPorCapa[t] })),
            grilla: colores.map(c => ({ color: c, porTalla: Object.fromEntries(tallas.map(t => [t, celda.get(`${c.idAtributo}|${t}`) || 0])) })),
            prendas: cantidades.reduce((s, c) => s + c.cantidad, 0),
            piezas: ref.piezas.map(p => ({
                nombre: p.nombrePieza, talla: etiquetaTalla(p.talla), porCapa: p.colocadas, porPrenda: p.porPrenda,
                total: ref.piezasSueltas === 'excluir' ? 0 : p.colocadas * capasTotal,
                costoTelaPorPieza: costoTelaPorPieza(p)
            })),
            sueltas: ref.piezasSueltas === 'excluir' ? [] : (ref.faltanPiezas ? resultado.sueltas : sueltasCon(ref, porPrenda)).map(s => ({ ...s, talla: etiquetaTalla(s.talla), total: s.cantidad * capasTotal })),
            cmTela: ref.cmTela, costoTela: ref.costoTela,
            tipoPrenda: ref.ficha?.dxf?.familiaAsociada?.nombreFamilia || null
        };
    });

    return {
        corte,
        aprovechamiento: (Number(corte.areaPiezasCm2) / (Number(corte.largoCm) * Number(corte.anchoCm)) * 100).toFixed(1),
        capasTotal,
        metrosTotal: corte.rollos.reduce((s, r) => s + Number(r.cmUsados), 0) / 100,
        colores,
        rollos,
        proveedores: [...new Set(corte.rollos.map(r => r.rollo?.capa?.detalleOrdenCompra?.orden?.proveedor?.razonSocial).filter(Boolean))],
        referencias
    };
}

/**
 * Envía la hoja de la orden de corte para el cortador (el formato que se usaba a mano:
 * referencia, tallas, veces por talla, piezas y qué separar), con los datos del corte. En
 * streaming (§11). Una sola copia: la usan el panel y el portal del operador (2026-12-12).
 * `fallo(status, mensaje)`: cómo responde cada uno un error (texto en el panel, JSON en el portal).
 * `adjunto`: descarga en vez de abrirse en el navegador.
 */
export async function enviarPdfCorte(res, idOrdenCorte, { fallo, adjunto = false }) {
    try {
        const detalle = await detalleCorte(idOrdenCorte);
        if (!detalle) return fallo(404, 'Esa orden de corte no existe.');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${adjunto ? 'attachment' : 'inline'}; filename="orden-corte-${detalle.corte.numeroCorte}.pdf"`);
        res.setHeader('Cache-Control', 'no-store');
        pdfOrdenCorte(detalle, res);
    } catch (e) {
        console.error('ordenCorteController(pdf):', e);
        if (!res.headersSent) return fallo(500, 'No se pudo generar el PDF del corte.');
        res.end();
    }
}
