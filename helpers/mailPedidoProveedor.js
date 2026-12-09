import { SOPORTE_EMAIL, WHATSAPP_URL } from '../config/marca.js';
import { money, precioOPorDefinir } from './formatMoney.js';
import {
    plantillaMarca, ICONO_CORREO, filaCorreo, tarjetaCorreo, datosCorreo, avisoCorreo,
    tablaProductosCorreo, botonCorreo, botonContactoCorreo, fmtFechaCorta
} from './plantillaCorreo.js';
import { enviarCorreoSes, REMITENTE_COMPRAS } from './emailSes.js';
import { UNIDAD_COMPRA_CORTA } from './insumos.js';
import { escaparHtml } from '../src/js/escaparHtml.js';
import {
    DIAS_VIGENCIA_ENLACE, destinoCorreoProveedor, cargarPedidoProveedor, presentarPedidoProveedor, urlPedidoProveedor
} from './portalProveedor.js';
import { totalesPorLinea, resumenRollos } from './despachosProveedor.js';
import { OrdenCompraAcceso } from '../models/index.js';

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
        // Materia prima pedida sin precio: el proveedor la cotiza con su valor por kilo al despachar.
        ...(pedido.lineas.some(l => l.valorUnitario === null)
            ? [filaCorreo(avisoCorreo('Precios por definir', 'Las telas marcadas "Por definir" las cotizas tú: escribe tu valor por kilo en cada rollo cuando registres el despacho.'))]
            : []),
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
        invitacionBillware: true,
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
        `- ${l.material}${l.color ? ` (${l.color.nombre})` : ''}: ${cantidadTexto(l.cantidad, l.unidad)} a ${precioOPorDefinir(l.valorUnitario)}`);
    return [
        `Hola, ${pedido.proveedor.contacto || pedido.proveedor.razonSocial}.`,
        `Te enviamos la orden de compra ${pedido.numeroOrden} de ${pedido.comprador}.`,
        '', ...lineas, '', `Total con IVA: $${money(pedido.total)}`, '',
        `Ver el pedido: ${url}`,
        'Este enlace es solo para ti: no lo reenvíes.'
    ].join('\n');
}

/** Envía el correo. Nunca lanza (contrato de enviarCorreoSes): devuelve true/false. */
function enviarPedidoProveedor({ pedido, correo, url, reenvio }) {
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
/**
 * La lista de despacho rollo por rollo (tela, rollo, peso y precio por kilo que declaró el
 * proveedor), agrupada por tela. Va en el correo de constancia si el proveedor la pidió.
 */
function listaDeRollos(pedido, despacho) {
    const celda = 'padding:6px 8px;border-bottom:1px solid #eef0f4;font-size:13px;color:#1f2937;';
    const derecha = `${celda}text-align:right;white-space:nowrap;`;
    const filas = pedido.lineas.flatMap(l => {
        const rollos = despacho.rollos.filter(r => r.idLinea === l.idLinea);
        if (!rollos.length) return [];
        const nombre = `${escaparHtml(l.material)}${l.color ? ` · ${escaparHtml(l.color.nombre)}` : ''}`;
        return [
            `<tr><td colspan="3" style="padding:10px 8px 4px;font-size:13px;font-weight:700;color:#111827;">${nombre}</td></tr>`,
            ...rollos.map((r, i) => `<tr>
                <td style="${celda}color:#6b7280;">Rollo ${i + 1}</td>
                <td style="${derecha}">${kg(r.pesoKg)}</td>
                <td style="${derecha}">${r.valorKg === null || r.valorKg === undefined ? '—' : `$${money(r.valorKg)}/kg`}</td>
            </tr>`)
        ];
    }).join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${filas}</table>`;
}

export function construirHtmlDespachoRecibido({ pedido, despacho, conLista = false }) {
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
        ...(conLista ? [filaCorreo(tarjetaCorreo({ titulo: 'Lista de despacho', html: listaDeRollos(pedido, despacho) }))] : []),
        filaCorreo(avisoCorreo('Qué sigue', `
            Cuando la tela llegue, la pesamos y medimos rollo por rollo. Si algo no coincide con lo
            que declaraste, te escribimos.`))
    ].join('');

    return plantillaMarca({
        invitacionBillware: true,
        icono: { simbolo: '&#10003;', ...ICONO_CORREO.ok },
        titulo: 'Recibimos tu despacho',
        saludo: `Hola, ${escaparHtml(pedido.proveedor.contacto || pedido.proveedor.razonSocial)}`,
        intro: `Quedó registrado lo que nos envías para la orden ${escaparHtml(pedido.numeroOrden)}.`,
        filasHtml,
        despedida: 'Gracias por trabajar con nosotros'
    });
}

/** Nunca lanza: devuelve true/false (enviarCorreoSes). */
export function enviarDespachoRecibido({ pedido, despacho, correo, conLista = false }) {
    if (!despacho) return false;
    return enviarCorreoSes({
        remitente: REMITENTE_COMPRAS,
        destinatario: destinoCorreoProveedor(correo),
        asunto: `Recibimos tu despacho ${despacho.numero} · Orden ${pedido.numeroOrden}`,
        texto: `Quedó registrado tu despacho ${despacho.numero} de la orden ${pedido.numeroOrden}: ${despacho.rollos.length} rollos. Firmó ${despacho.firmadoPor}.`,
        html: construirHtmlDespachoRecibido({ pedido, despacho, conLista }),
        contexto: 'despacho-proveedor'
    });
}

/**
 * Manda el correo del enlace que acaba de crear `crearEnlacePedido` (ya con commit). Lo usan
 * "Enviar al proveedor" del detalle y el envío automático al crear la orden. Nunca lanza
 * (CLAUDE.md §9): si el correo no sale, el enlace existe igual y se puede reenviar.
 * Devuelve { enviado, url, destino, correoProveedor }.
 */
export async function enviarCorreoDelEnlace({ idOrdenCompra, enlace }) {
    const url = urlPedidoProveedor(enlace.token);
    const correoProveedor = enlace.acceso.enviadoA;
    let enviado = false;
    try {
        const orden = await cargarPedidoProveedor(idOrdenCompra);
        enviado = await enviarPedidoProveedor({ pedido: presentarPedidoProveedor(orden), correo: correoProveedor, url, reenvio: enlace.reenvio });
    } catch (e) {
        console.error('portalProveedor(correo):', e);
    }
    return { enviado, url, destino: destinoCorreoProveedor(correoProveedor), correoProveedor };
}

// ─── "Te devolvimos rollos" (2026-12-02) ────────────────────────────────────
// Al recibir la orden, Grupo GH devolvió rollos que el proveedor declaró: cuáles, por qué y
// que puede mandar el reemplazo del mismo color desde su portal (si no, se descuenta de la
// factura).

/** `devueltos`: [{ idDetalleOrdenCompra, codigo, motivo, pesoKg }]. `pedido`: presentarPedidoProveedor(orden). */
export function construirHtmlDevolucion({ pedido, devueltos }) {
    const filas = devueltos.map(d => {
        const l = pedido.lineas.find(x => x.idLinea === d.idDetalleOrdenCompra);
        const tela = l ? `${escaparHtml(l.material)}${l.color ? ` · ${escaparHtml(l.color.nombre)}` : ''}` : 'Tela';
        return [`${tela} · ${kg(d.pesoKg)}`, escaparHtml(d.motivo)];
    });
    const n = devueltos.length;
    return plantillaMarca({
        icono: { simbolo: '&#8617;', ...ICONO_CORREO.alerta },
        titulo: n === 1 ? 'Te devolvimos un rollo' : `Te devolvimos ${n} rollos`,
        saludo: `Hola, ${escaparHtml(pedido.proveedor.contacto || pedido.proveedor.razonSocial)}`,
        intro: `Al recibir la orden ${escaparHtml(pedido.numeroOrden)}, ${n === 1 ? 'este rollo no se recibió' : 'estos rollos no se recibieron'} y ${n === 1 ? 'vuelve' : 'vuelven'} a tus manos.`,
        filasHtml: [
            filaCorreo(tarjetaCorreo({ titulo: n === 1 ? 'Rollo devuelto y motivo' : 'Rollos devueltos y motivos', html: datosCorreo(filas) })),
            filaCorreo(avisoCorreo('Elige qué hacemos', `
                Entra a tu enlace del pedido y, por cada rollo, elige <b>reponerlo con otro rollo</b> del mismo
                color (ya tienes el cupo para declararlo en otro despacho) o <b>descontarlo de la factura</b>.
                Mientras no elijas, esperamos el reemplazo.`))
        ].join(''),
        despedida: 'Gracias por trabajar con nosotros'
    });
}

/**
 * Manda el aviso de devolución al correo del enlace vigente de la orden (o al de la ficha).
 * Nunca lanza (CLAUDE.md §9). Devuelve true si salió.
 */
export async function enviarDevolucionRollos({ idOrdenCompra, devueltos }) {
    try {
        if (!devueltos?.length) return false;
        const orden = await cargarPedidoProveedor(idOrdenCompra);
        if (!orden) return false;
        const pedido = presentarPedidoProveedor(orden);
        const acceso = await OrdenCompraAcceso.findOne({ where: { idOrdenCompra }, order: [['createdAt', 'DESC']], attributes: ['enviadoA'] });
        const correo = acceso?.enviadoA || orden.proveedor?.emailProvedor;
        if (!correo) return false;
        const n = devueltos.length;
        return await enviarCorreoSes({
            remitente: REMITENTE_COMPRAS,
            destinatario: destinoCorreoProveedor(correo),
            asunto: `${n === 1 ? 'Te devolvimos un rollo' : `Te devolvimos ${n} rollos`} · Orden ${pedido.numeroOrden}`,
            texto: `Al recibir la orden ${pedido.numeroOrden} devolvimos: ${devueltos.map(d => `${d.codigo} (${d.motivo})`).join('; ')}. En tu enlace del pedido elige, por cada rollo, reponerlo con otro del mismo color o descontarlo de la factura.`,
            html: construirHtmlDevolucion({ pedido, devueltos }),
            contexto: 'devolucion-proveedor'
        });
    } catch (e) {
        console.error('portalProveedor(correo devolucion):', e);
        return false;
    }
}
