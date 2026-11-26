import { SOPORTE_EMAIL, WHATSAPP_URL } from '../config/marca.js';
import { money } from './formatMoney.js';
import {
    plantillaMarca, ICONO_CORREO, filaCorreo, tarjetaCorreo, datosCorreo, avisoCorreo,
    tablaProductosCorreo, botonCorreo, botonContactoCorreo, fmtFechaCorta
} from './plantillaCorreo.js';
import { enviarCorreoSes, REMITENTE_COMPRAS } from './emailSes.js';
import { UNIDAD_COMPRA_CORTA } from './insumos.js';
import { escaparHtml } from '../src/js/escaparHtml.js';
import { DIAS_VIGENCIA_ENLACE, destinoCorreoProveedor } from './portalProveedor.js';
import { totalesPorLinea, resumenRollos } from './despachosProveedor.js';

// "Tienes un pedido de Grupo GH": el correo con el enlace del portal de proveedores
// (helpers/portalProveedor.js). Diseño único de correo (plantillaMarca). Todo lo que
// escribió una persona —material, color, razón social— pasa por escaparHtml.

const cantidadTexto = (cantidad, unidad) =>
    `${Number(cantidad).toLocaleString('es-CO', { maximumFractionDigits: 3 })} ${UNIDAD_COMPRA_CORTA[unidad] || unidad || ''}`.trim();

/** HTML del correo. `pedido` es presentarPedidoProveedor(orden). */
export function construirHtmlPedidoProveedor({ pedido, url, reenvio = false }) {
    const nombre = pedido.proveedor.contacto || pedido.proveedor.razonSocial;
    const filas = [
        ['Fecha de la orden', fmtFechaCorta(pedido.fechaOrden)],
        ...(pedido.fechaEntregaEstimada ? [['Entrega estimada', fmtFechaCorta(pedido.fechaEntregaEstimada)]] : []),
        ['Total con IVA', `<span style="color:#E24C95;">$${money(pedido.total)}</span>`]
    ];

    const filasHtml = [
        filaCorreo(tarjetaCorreo({ titulo: `Orden ${escaparHtml(pedido.numeroOrden)}`, html: datosCorreo(filas) })),
        filaCorreo(tablaProductosCorreo('Lo que te pedimos', pedido.lineas.map(l => ({
            nombreProducto: escaparHtml(l.material),
            color: l.color ? escaparHtml(l.color.nombre) : null,
            colorHex: l.color?.hex && /^#[0-9a-f]{3,8}$/i.test(l.color.hex) ? l.color.hex : null,
            cantidad: cantidadTexto(l.cantidad, l.unidad),
            valorUnidad: l.valorUnitario,
            subTotal: l.valorTotal
        })))),
        filaCorreo(botonCorreo(url, 'Ver mi pedido'), { arriba: 26 }),
        filaCorreo(avisoCorreo('Este enlace es solo para ti', `
            Quien lo tenga puede ver este pedido, así que no lo reenvíes.
            Deja de funcionar cuando recibamos la mercancía, si te enviamos uno nuevo o a los ${DIAS_VIGENCIA_ENLACE} días.
            ${reenvio ? '<br><strong>El enlace que te enviamos antes ya no sirve: usa este.</strong>' : ''}`)),
        filaCorreo(`<div style="text-align:center;">
            <p style="margin:0 0 8px;font-size:13.5px;font-weight:700;color:#241f38;">¿Algo no cuadra con el pedido?</p>
            ${WHATSAPP_URL ? botonContactoCorreo(WHATSAPP_URL, 'Escribir por WhatsApp') : ''}
            ${botonContactoCorreo(`mailto:${SOPORTE_EMAIL}`, SOPORTE_EMAIL)}
        </div>`)
    ].join('');

    return plantillaMarca({
        icono: { simbolo: '&#128230;', ...ICONO_CORREO.marca },
        titulo: `Tienes un pedido de ${escaparHtml(pedido.comprador)}`,
        saludo: `Hola, ${escaparHtml(nombre)}`,
        intro: `Te enviamos la orden de compra ${escaparHtml(pedido.numeroOrden)}. Desde el botón puedes verla completa cuando quieras.`,
        filasHtml,
        despedida: 'Gracias por trabajar con nosotros'
    });
}

/** Texto plano del mismo correo, para los clientes que no muestran HTML. */
function textoPedidoProveedor({ pedido, url }) {
    const lineas = pedido.lineas.map(l =>
        `- ${l.material}${l.color ? ` (${l.color.nombre})` : ''}: ${cantidadTexto(l.cantidad, l.unidad)} a $${money(l.valorUnitario)}`);
    return [
        `Hola, ${pedido.proveedor.contacto || pedido.proveedor.razonSocial}.`,
        `Te enviamos la orden de compra ${pedido.numeroOrden} de ${pedido.comprador}.`,
        '', ...lineas, '', `Total con IVA: $${money(pedido.total)}`, '',
        `Ver el pedido: ${url}`,
        'Este enlace es solo para ti: no lo reenvíes.'
    ].join('\n');
}

/** Envía el correo. Nunca lanza (contrato de enviarCorreoSes): devuelve true/false. */
export function enviarPedidoProveedor({ pedido, correo, url, reenvio }) {
    return enviarCorreoSes({
        remitente: REMITENTE_COMPRAS,
        destinatario: destinoCorreoProveedor(correo),
        asunto: `${reenvio ? 'Enlace nuevo · ' : ''}Orden de compra ${pedido.numeroOrden} de ${pedido.comprador}`,
        texto: textoPedidoProveedor({ pedido, url }),
        html: construirHtmlPedidoProveedor({ pedido, url, reenvio }),
        contexto: 'pedido-proveedor'
    });
}

// ─── "Recibimos tu despacho" ────────────────────────────────────────────────
// Le llega al proveedor cuando envía su despacho desde el portal: lo que declaró, por tela.

const kg = (n) => `${Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 })} kg`;

/** `despacho` es uno de despachosDeOrden().enviados; `pedido`, presentarPedidoProveedor(orden). */
export function construirHtmlDespachoRecibido({ pedido, despacho }) {
    const totales = totalesPorLinea(despacho.rollos);
    const filas = pedido.lineas.filter(l => totales.has(l.idLinea)).map(l => {
        const t = totales.get(l.idLinea);
        return [
            `${escaparHtml(l.material)}${l.color ? ` · ${escaparHtml(l.color.nombre)}` : ''}`,
            `${t.rollos} rollo${t.rollos === 1 ? '' : 's'} · ${kg(t.kg)}${t.conMetros ? ` · ${t.metros.toLocaleString('es-CO', { maximumFractionDigits: 2 })} m` : ''}`
        ];
    });

    const filasHtml = [
        filaCorreo(tarjetaCorreo({
            titulo: `Despacho ${despacho.numero} de la orden ${escaparHtml(pedido.numeroOrden)}`,
            html: datosCorreo([
                ...filas,
                ['Total', `<span style="color:#E24C95;">${resumenRollos(despacho.rollos.map(r => ({ pesoKg: r.pesoKg, metrajeCm: r.metros === null ? null : r.metros * 100 })))}</span>`],
                ['Firmó', escaparHtml(despacho.firmadoPor)]
            ])
        })),
        filaCorreo(avisoCorreo('Qué sigue', `
            Cuando la tela llegue, la pesamos y medimos rollo por rollo. Si algo no coincide con lo
            que declaraste, te escribimos.`))
    ].join('');

    return plantillaMarca({
        icono: { simbolo: '&#10003;', ...ICONO_CORREO.ok },
        titulo: 'Recibimos tu despacho',
        saludo: `Hola, ${escaparHtml(pedido.proveedor.contacto || pedido.proveedor.razonSocial)}`,
        intro: `Quedó registrado lo que nos envías para la orden ${escaparHtml(pedido.numeroOrden)}.`,
        filasHtml,
        despedida: 'Gracias por trabajar con nosotros'
    });
}

/** Nunca lanza: devuelve true/false (enviarCorreoSes). */
export function enviarDespachoRecibido({ pedido, despacho, correo }) {
    if (!despacho) return false;
    return enviarCorreoSes({
        remitente: REMITENTE_COMPRAS,
        destinatario: destinoCorreoProveedor(correo),
        asunto: `Recibimos tu despacho ${despacho.numero} · Orden ${pedido.numeroOrden}`,
        texto: `Quedó registrado tu despacho ${despacho.numero} de la orden ${pedido.numeroOrden}: ${despacho.rollos.length} rollos. Firmó ${despacho.firmadoPor}.`,
        html: construirHtmlDespachoRecibido({ pedido, despacho }),
        contexto: 'despacho-proveedor'
    });
}
