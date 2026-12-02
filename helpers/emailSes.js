import { SendEmailCommand } from "@aws-sdk/client-ses";
import dotenv from "dotenv";
import sesClient from "../config/ses.js";
import { COLORES_CORREO as C, SOPORTE_WHATSAPP } from "../config/marca.js";
import { plantillaMarca, ICONO_CORREO, filaCorreo, parrafoCorreo, botonCorreo, tablaProductosCorreo } from "./plantillaCorreo.js";
import { money } from "./formatMoney.js";
dotenv.config();

// Un remitente por caso de uso — nunca uno genérico para todo. Los tres son direcciones
// del dominio verificado en SES (notificaciones.grupogh.co); al ser una identidad de
// dominio, no hace falta verificar cada dirección por separado.
export const REMITENTE_EMPLEADOS = "empleados@notificaciones.grupogh.co";
export const REMITENTE_COMPRAS   = "compras@notificaciones.grupogh.co";
export const REMITENTE_ALERTAS   = "alertas@notificaciones.grupogh.co";

// Único punto de salida de correo del proyecto: arma el comando, manda y atrapa
// cualquier error ahí mismo. Ningún llamador necesita acordarse de envolverlo en
// try/catch — un correo que no sale nunca debe tumbar el flujo que lo disparó (crear
// una orden, dar de alta un empleado, cancelar un pedido).
//
// Lo usan también helpers/mailNewEmployer.js, helpers/mailPedidoCancelado.js y
// helpers/notificarQrPago.js, que antes abrían cada uno su propio transporte SMTP con
// nodemailer. Cada helper arma su HTML y delega el envío acá: un solo lugar donde mirar
// cuando el correo deja de salir, y uno solo donde tocar si cambia el proveedor.
//
// `texto` es opcional: la alternativa en texto plano para los clientes que no
// rendericen HTML (y un punto menos de spam score).
/**
 * Buzón de prueba para un tipo de correo: si la variable de entorno `variable` tiene un
 * correo y no estamos en producción, todo ese correo va ahí en vez de a `correo`. Desde
 * local SES entrega de verdad (CLAUDE.md §2), así que sin esto probar un alta le escribe a
 * la persona real. Con NODE_ENV=production se ignora siempre.
 *
 * Variables en uso: CORREO_PRUEBA_PROVEEDORES (portal de proveedores) y
 * CORREO_PRUEBA_OPERADORES (bienvenida del operador de corte).
 */
export function destinoCorreoPrueba(variable, correo) {
    const prueba = String(process.env[variable] || '').trim();
    if (prueba && process.env.NODE_ENV !== 'production') return prueba;
    return correo;
}

export async function enviarCorreoSes({ remitente, destinatario, asunto, html, texto, contexto }) {
    if (!destinatario) {
        console.warn(`[ses:${contexto}] sin destinatario; no se envía nada.`);
        return false;
    }

    const cuerpo = { Html: { Data: html, Charset: "UTF-8" } };
    if (texto) cuerpo.Text = { Data: texto, Charset: "UTF-8" };

    const comando = new SendEmailCommand({
        Source: remitente,
        Destination: { ToAddresses: [destinatario] },
        Message: {
            Subject: { Data: asunto, Charset: "UTF-8" },
            Body: cuerpo
        }
    });

    try {
        await sesClient.send(comando);
        return true;
    } catch (e) {
        console.error(`[ses:${contexto}] no se pudo enviar a ${destinatario}: ${e.message}`);
        return false;
    }
}

// Aviso a un empleado (turno, novedad de nómina, cambio de asignación, etc.).
// Devuelve true/false — nunca lanza.
export async function sendEmployeeNotification({ to, nombreEmpleado, asunto, mensajeHtml }) {
    const asuntoFinal = asunto || `Aviso para ${nombreEmpleado}`;
    const html = plantillaMarca({
        icono: { simbolo: '&#128276;', ...ICONO_CORREO.marca },
        titulo: asuntoFinal,
        saludo: `Hola ${nombreEmpleado} &#128075;`,
        filasHtml: filaCorreo(parrafoCorreo(mensajeHtml))
    });
    return enviarCorreoSes({ remitente: REMITENTE_EMPLEADOS, destinatario: to, asunto: asuntoFinal, html, contexto: 'empleado' });
}

// Cambio de estado de un pedido/compra (confirmado, en camino, entregado, cancelado...).
// Devuelve true/false — nunca lanza: que falle este aviso no debe romper la creación
// ni el cambio de estado del pedido que lo dispara.
export async function sendPurchaseStatusUpdate({ to, nombreCliente, numeroPedido, estado, mensajeHtml }) {
    const asunto = `Tu pedido ${numeroPedido}: ${estado}`;
    const html = plantillaMarca({
        icono: { simbolo: '&#128717;', ...ICONO_CORREO.marca },
        titulo: `Pedido #${numeroPedido}: ${estado}`,
        saludo: `Hola ${nombreCliente} &#128075;`,
        filasHtml: filaCorreo(parrafoCorreo(mensajeHtml || `<p style="margin:0;">El estado de tu pedido <strong>${numeroPedido}</strong> cambió a <strong>${estado}</strong>.</p>`)),
        despedida: 'Gracias por confiar en nosotros &#128156;'
    });
    return enviarCorreoSes({ remitente: REMITENTE_COMPRAS, destinatario: to, asunto, html, contexto: 'pedido' });
}

// Aviso de "producto disponible de nuevo" a UN destinatario. Para avisar a varios a la
// vez (todos los que pidieron el mismo producto) no se llama esto en un loop: se usa
// encolarNotificacionesProducto() de helpers/colaEmailProducto.js, que reparte estos
// mismos envíos respetando el rate limit de SES.
//
// urlBaja es opcional pero se espera siempre que este correo salga por una lista (varios
// destinatarios): es la única de las notificaciones que no es 1-a-1 transaccional, así
// que es la que necesita forma de bajarse.
export async function sendProductAvailableNotification({ to, nombreProducto, urlProducto, urlBaja }) {
    const asunto = `¡${nombreProducto} ya está disponible!`;
    const html = plantillaMarca({
        icono: { simbolo: '&#10024;', ...ICONO_CORREO.ok },
        titulo: '¡Buenas noticias!',
        intro: `<strong style="color:#241f38;">${nombreProducto}</strong> volvió a tener stock.`,
        filasHtml: urlProducto ? filaCorreo(botonCorreo(urlProducto, 'Verlo ahora'), { arriba: 24 }) : '',
        despedida: 'Gracias por confiar en nosotros &#128156;',
        pieBaja: urlBaja
    });
    return enviarCorreoSes({ remitente: REMITENTE_COMPRAS, destinatario: to, asunto, html, contexto: 'producto-disponible' });
}

// ─── Confirmación de pedido web ─────────────────────────────────────────────
//
// Como todos los correos (plantillaMarca), va con tabla + estilos inline de punta a punta: es la que de verdad tiene que abrirse bien en
// Outlook/Gmail/Apple Mail, no solo en un navegador. flex/grid y <style> no sobreviven a
// Outlook de escritorio.

const NOMBRE_METODO_PAGO = {
    contraentrega: 'Pago contraentrega',
    tarjeta: 'Tarjeta de crédito/débito',
    pse: 'PSE — Pagos Seguros en Línea',
    nequi: 'Nequi'
};

function pasoTracker({ metodoPago }) {
    // Único caso que espera algo antes de arrancar: QR, porque nadie confirmó todavía
    // que la plata entró (ver CLAUDE.md §5.10-5.11 — nada se da por pagado sin ese paso
    // manual). Para el resto (pasarela o contraentrega), el pedido ya arranca su proceso.
    if (metodoPago === 'qr') {
        return {
            paso1: { label: 'Pago pendiente', estado: 'esperando' },
            paso2: { label: 'Preparando pedido', estado: 'pendiente' },
            paso3: { label: 'Completado', estado: 'pendiente' }
        };
    }
    return {
        paso1: { label: metodoPago === 'contraentrega' ? 'Pedido confirmado' : 'Pago confirmado', estado: 'hecho' },
        paso2: { label: 'Preparando pedido', estado: 'actual' },
        paso3: { label: 'Completado', estado: 'pendiente' }
    };
}

function circuloPaso(estado, numero) {
    const estilos = {
        hecho:     { bg: C.ok,   fg: '#ffffff', contenido: '&#10003;' },
        actual:    { bg: C.lila, fg: '#ffffff', contenido: String(numero) },
        esperando: { bg: '#fbf3dd', fg: '#b08d1a', contenido: String(numero) },
        pendiente: { bg: '#ffffff', fg: '#8a84a0', contenido: String(numero) }
    }[estado];
    const borde = estado === 'pendiente' ? '2px solid #ece8f3' : `2px solid ${estilos.bg}`;
    return `<div style="width:26px;height:26px;line-height:26px;border-radius:50%;margin:0 auto 6px;background:${estilos.bg};color:${estilos.fg};border:${borde};font-family:Helvetica,Arial,sans-serif;font-size:12px;font-weight:700;">${estilos.contenido}</div>`;
}

export async function sendOrderConfirmation({
    to, nombreCliente, numeroPedido, fecha,
    items, metodoPago, entidadQr,
    tipoEntrega, direccion, apto, ciudad, departamento, telefono,
    puntoRecogida,
    subtotal, envio, descuento, total
}) {
    const fechaTexto = new Intl.DateTimeFormat('es-CO', {
        day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit'
    }).format(fecha instanceof Date ? fecha : new Date(fecha));

    const esQrPendiente = metodoPago === 'qr';
    const tracker = pasoTracker({ metodoPago });
    const metodoPagoTexto = esQrPendiente
        ? `Transferencia por QR — ${entidadQr?.nombreEntidad || 'entidad bancaria'}`
        : (NOMBRE_METODO_PAGO[metodoPago] || metodoPago);

    const bloqueDireccion = tipoEntrega === 'domicilio'
        ? `
            <p style="margin:0;font-weight:700;color:#241f38;font-size:13px;">${nombreCliente}</p>
            <p style="margin:2px 0;color:#4b4560;font-size:13px;">${telefono || ''}</p>
            <p style="margin:2px 0;color:#4b4560;font-size:13px;">${direccion}${apto ? `, ${apto}` : ''}</p>
            <p style="margin:2px 0;color:#4b4560;font-size:13px;">${ciudad}, ${departamento}</p>
            <p style="margin:2px 0 12px;color:#4b4560;font-size:13px;">Colombia</p>
            <div style="background:${C.primarySoft};color:${C.primary};border-radius:9px;padding:9px 10px;font-size:11.5px;font-weight:600;">Enviaremos tu pedido a esta dirección.</div>`
        : `
            <p style="margin:0;font-weight:700;color:#241f38;font-size:13px;">${puntoRecogida?.nombreComercial || 'Tu tienda'}</p>
            <p style="margin:2px 0;color:#4b4560;font-size:13px;">${puntoRecogida?.direccionPrincipal || ''}</p>
            <p style="margin:2px 0 12px;color:#4b4560;font-size:13px;">${[puntoRecogida?.ciudad, puntoRecogida?.departamento].filter(Boolean).join(', ')}</p>
            <div style="background:${C.primarySoft};color:${C.primary};border-radius:9px;padding:9px 10px;font-size:11.5px;font-weight:600;">Recoges tu pedido en esta tienda.</div>`;

    const avisoQr = esQrPendiente ? `
    <tr><td style="padding:0 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fff6e5;border:1px solid #f6dfab;border-radius:14px;margin-top:22px;">
            <tr>
                <td style="padding:18px;font-family:Helvetica,Arial,sans-serif;">
                    <p style="margin:0 0 6px;font-size:13.5px;font-weight:700;color:#7a4d00;">Importante: pago por transferencia (QR)</p>
                    <p style="margin:0 0 8px;font-size:12.8px;line-height:1.6;color:#8a5a00;">Recibimos tu pedido, pero todavía estamos esperando la confirmación de la transferencia. En cuanto la verifiquemos, tu pedido pasa a empaque.</p>
                    <p style="margin:0;font-size:12.8px;line-height:1.6;color:#8a5a00;">Si ya hiciste la transferencia, envíanos el comprobante a <a href="mailto:${REMITENTE_COMPRAS}" style="color:${C.primary};font-weight:700;text-decoration:none;">${REMITENTE_COMPRAS}</a>${SOPORTE_WHATSAPP ? ` o por WhatsApp al <b>${SOPORTE_WHATSAPP}</b>` : ''}.</p>
                </td>
            </tr>
        </table>
    </td></tr>` : '';

    const filasHtml = `
    <tr><td style="padding:22px 32px 0;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #ece8f3;border-radius:12px;">
            <tr>
                <td style="width:44px;padding:14px 8px 14px 16px;vertical-align:middle;">
                    <div style="width:30px;height:30px;border-radius:9px;background:${C.primarySoft};color:${C.primary};text-align:center;line-height:30px;font-family:Helvetica,Arial,sans-serif;font-size:14px;">&#128717;</div>
                </td>
                <td style="padding:14px 16px 14px 4px;font-family:Helvetica,Arial,sans-serif;">
                    <div style="font-size:14px;font-weight:700;color:${C.primary};">Pedido #${numeroPedido}</div>
                    <div style="font-size:12.5px;color:#8a84a0;">Realizado el ${fechaTexto}</div>
                </td>
            </tr>
        </table>
    </td></tr>

    <tr><td style="padding:22px 32px 0;font-family:Helvetica,Arial,sans-serif;">
        <p style="margin:0 0 12px;font-size:13.5px;font-weight:700;color:#241f38;">Estado del pedido</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${esQrPendiente ? '#fbf3dd' : '#f7f2fc'};border-radius:14px;">
            <tr><td style="padding:18px;">
                <p style="margin:0 0 4px;font-size:14.5px;font-weight:700;color:#241f38;">${esQrPendiente ? 'Esperando confirmación de pago' : (metodoPago === 'contraentrega' ? '¡Tu pedido fue recibido!' : '¡Tu pedido se está empacando!')}</p>
                <p style="margin:0 0 16px;font-size:13px;color:#4b4560;line-height:1.55;">${esQrPendiente
                    ? 'Todavía no verificamos tu transferencia. Ni bien la confirmemos, tu pedido pasa a empaque automáticamente.'
                    : (metodoPago === 'contraentrega' ? 'Pagas al recibirlo. Ya estamos preparando tu pedido con mucho cuidado.' : 'Tu pago fue recibido y estamos preparando tu pedido con mucho cuidado.')}</p>

                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                        <td width="33%" style="text-align:center;">
                            ${circuloPaso(tracker.paso1.estado, 1)}
                            <div style="font-family:Helvetica,Arial,sans-serif;font-size:11.5px;font-weight:700;color:#241f38;">${tracker.paso1.label}</div>
                        </td>
                        <td width="33%" style="text-align:center;">
                            ${circuloPaso(tracker.paso2.estado, 2)}
                            <div style="font-family:Helvetica,Arial,sans-serif;font-size:11.5px;font-weight:700;color:#241f38;">${tracker.paso2.label}</div>
                        </td>
                        <td width="33%" style="text-align:center;">
                            ${circuloPaso(tracker.paso3.estado, 3)}
                            <div style="font-family:Helvetica,Arial,sans-serif;font-size:11.5px;font-weight:700;color:#241f38;">${tracker.paso3.label}</div>
                        </td>
                    </tr>
                </table>

                <p style="margin:16px 0 0;padding-top:14px;border-top:1px dashed #ece8f3;text-align:center;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#8a84a0;">Te notificaremos por correo cuando tu pedido avance.</p>
            </td></tr>
        </table>
    </td></tr>

    <tr><td style="padding:22px 32px 0;font-family:Helvetica,Arial,sans-serif;">${tablaProductosCorreo('Productos pedidos', items)}
    </td></tr>

    <tr><td style="padding:22px 32px 0;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="50%" valign="top" style="padding-right:8px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #ece8f3;border-radius:12px;">
                    <tr><td style="padding:16px 18px;font-family:Helvetica,Arial,sans-serif;">
                        <p style="margin:0 0 12px;font-size:12.5px;font-weight:700;color:#241f38;">Resumen del pedido</p>
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                            <tr><td style="font-size:13px;color:#4b4560;padding:3px 0;">Subtotal</td><td align="right" style="font-size:13px;color:#4b4560;padding:3px 0;">$${money(subtotal)}</td></tr>
                            <tr><td style="font-size:13px;color:#4b4560;padding:3px 0;">Envío</td><td align="right" style="font-size:13px;color:#4b4560;padding:3px 0;">${envio ? `$${money(envio)}` : 'Gratis'}</td></tr>
                            ${descuento ? `<tr><td style="font-size:13px;color:${C.primary};padding:3px 0;">Descuento</td><td align="right" style="font-size:13px;color:${C.primary};padding:3px 0;">-$${money(descuento)}</td></tr>` : ''}
                            <tr><td style="font-size:15px;font-weight:800;color:#241f38;padding-top:10px;border-top:1px solid #ece8f3;">Total</td><td align="right" style="font-size:15px;font-weight:800;color:${C.primary};padding-top:10px;border-top:1px solid #ece8f3;">$${money(total)}</td></tr>
                        </table>
                        <p style="margin:12px 0 0;font-size:12px;color:#8a84a0;">Método de pago: ${metodoPagoTexto}</p>
                    </td></tr>
                </table>
            </td>
            <td width="50%" valign="top" style="padding-left:8px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #ece8f3;border-radius:12px;">
                    <tr><td style="padding:16px 18px;font-family:Helvetica,Arial,sans-serif;">
                        <p style="margin:0 0 12px;font-size:12.5px;font-weight:700;color:#241f38;">${tipoEntrega === 'domicilio' ? 'Dirección de entrega' : 'Punto de recogida'}</p>
                        ${bloqueDireccion}
                    </td></tr>
                </table>
            </td>
        </tr></table>
    </td></tr>

    ${avisoQr}`;

    const html = plantillaMarca({
        icono: { simbolo: '&#10003;', ...ICONO_CORREO.ok },
        titulo: '¡Pedido confirmado!',
        saludo: `Hola ${nombreCliente} &#128075;`,
        intro: 'Gracias por tu compra. Recibimos tu pedido correctamente y está siendo procesado.',
        filasHtml,
        despedida: 'Gracias por confiar en nosotros &#128156;'
    });

    return enviarCorreoSes({ remitente: REMITENTE_COMPRAS, destinatario: to, asunto: `Pedido confirmado #${numeroPedido}`, html, contexto: 'confirmacion-pedido' });
}
