// Pago con Wompi: iniciar el pago y recibir su webhook.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { PedidosWeb, PagosPedidoWeb } from '../../models/index.js';
import { getPublicKey, getCheckoutBaseUrl, generarFirmaIntegridad, verificarChecksumWebhook } from '../../helpers/wompi.js';
import { WEB_STORE_URL } from '../../config/marca.js';
import { procesarPagoAprobado } from '../../helpers/pagoPedidoWeb.js';

// POST /api/web/pedidos/:idPedido/pago — genera el link firmado del Web Checkout de Wompi.
export const iniciarPagoWompi = async (req, res) => {
    try {
        const { idPedido } = req.params;
        const pedido = await PedidosWeb.findByPk(idPedido);
        if (!pedido) return res.status(404).json({ success: false, message: 'Pedido no encontrado.' });
        if (pedido.estado !== 'pendiente_pago') {
            return res.status(400).json({ success: false, message: 'Este pedido ya no está pendiente de pago.' });
        }

        const intentosPrevios = await PagosPedidoWeb.count({ where: { idPedido } });
        const referenciaWompi = intentosPrevios === 0 ? pedido.numeroPedido : `${pedido.numeroPedido}-${intentosPrevios + 1}`;
        const amountInCents = Math.round(parseFloat(pedido.total) * 100);

        await PagosPedidoWeb.create({
            idPedido,
            referenciaWompi,
            estado: 'PENDING',
            monto: pedido.total,
            metodoPago: pedido.metodoPago
        });

        const firma = generarFirmaIntegridad(referenciaWompi, amountInCents, 'COP');
        const redirectUrl = `${WEB_STORE_URL}/checkout/resultado?pedido=${pedido.numeroPedido}`;

        const params = new URLSearchParams({
            'public-key': getPublicKey(),
            currency: 'COP',
            'amount-in-cents': String(amountInCents),
            reference: referenciaWompi,
            'signature:integrity': firma,
            'redirect-url': redirectUrl,
            'customer-data:email': pedido.email
        });

        return res.json({ success: true, checkoutUrl: `${getCheckoutBaseUrl()}?${params.toString()}` });
    } catch (e) {
        console.error('webApi.iniciarPagoWompi:', e);
        return res.status(500).json({ success: false, message: 'Error al iniciar el pago.' });
    }
};

const ESTADOS_FINALES_WOMPI = ['APPROVED', 'DECLINED', 'VOIDED', 'ERROR'];

// POST /api/web/webhooks/wompi
export const webhookWompi = async (req, res) => {
    try {
        const payload = req.body;

        if (!verificarChecksumWebhook(payload)) {
            console.warn('webhookWompi: checksum inválido, evento descartado.', payload?.data?.transaction?.reference);
            return res.status(400).json({ success: false, message: 'Firma inválida.' });
        }

        const transaccion = payload?.data?.transaction;
        if (!transaccion?.reference || !transaccion?.id || !transaccion?.status) {
            return res.status(400).json({ success: false, message: 'Payload incompleto.' });
        }

        const pago = await PagosPedidoWeb.findOne({ where: { referenciaWompi: transaccion.reference } });
        if (!pago) {
            // No reconocemos esta referencia — no tiene sentido que Wompi reintente algo que nunca vamos a procesar.
            console.warn('webhookWompi: referencia no encontrada.', transaccion.reference);
            return res.status(200).json({ success: true });
        }

        // Idempotencia: mismo evento (misma transacción, mismo estado) ya procesado.
        if (pago.idTransaccionWompi === transaccion.id && pago.estado === transaccion.status) {
            return res.json({ success: true });
        }

        await pago.update({
            idTransaccionWompi: transaccion.id,
            estado: transaccion.status,
            metodoPago: transaccion.payment_method_type || pago.metodoPago,
            payloadWebhook: JSON.stringify(payload),
            fechaConfirmacion: ESTADOS_FINALES_WOMPI.includes(transaccion.status) ? new Date() : null
        });

        const pedido = await PedidosWeb.findByPk(pago.idPedido);
        if (pedido && pedido.estado === 'pendiente_pago') {
            if (transaccion.status === 'APPROVED') {
                await procesarPagoAprobado(pedido);
            } else if (['DECLINED', 'VOIDED', 'ERROR'].includes(transaccion.status)) {
                await pedido.update({ estado: 'cancelado', fechaCambioEstado: new Date() });
            }
        }

        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.webhookWompi:', e);
        // 500 (no 200): si fue un error transitorio nuestro, que Wompi reintente más tarde.
        return res.status(500).json({ success: false });
    }
};
