// Checkout de la tienda web: crear el pedido, consultar su estado y subir el comprobante de transferencia.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { Op, fn, col } from 'sequelize';
import { TIPOS_DOC_CLIENTE_NATURAL } from '../../helpers/clientes.js';
import db from '../../config/bd.js';
import { Productos, Imagenes, Stock, PuntosDeVenta, VisitantesWeb, PedidosWeb, DetallesPedidoWeb, PagosPedidoWeb, Clientes, Entidades, Departamentos, Municipios } from '../../models/index.js';
import { siguienteNumero } from '../../helpers/secuencias.js';
import { invalidarContadoresAdmin } from '../../middlewares/adminMenuMiddleware.js';
import { Upload } from '@aws-sdk/lib-storage';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import s3Client from '../../config/r2.js';
import { validarImagen, aWebp } from '../../helpers/imagenSegura.js';
import { sendOrderConfirmation } from '../../helpers/emailSes.js';
import { SOPORTE_EMAIL, SOPORTE_WHATSAPP } from '../../config/marca.js';
import { TIPOS_PUNTO_VENDIBLE, imagenPrincipal } from '../../helpers/catalogoWeb.js';

// Tipos de documento aceptados en el checkout web, con el mismo vocabulario que CLIENTES
// y que el formulario de admin/clientes/nuevo. Una persona jurídica siempre es NIT.
// Mismo set que CLIENTES.tipoDocumento (ENUM) — faltaba PPT acá, así que un comprador con
// Permiso por Protección Temporal no podía pasar esta validación aunque el checkout no
// tuviera ningún otro problema.
// Mismos tipos que el formulario del panel para una persona natural (src/json/tipoIdentificacionPersonas.json).
const TIPOS_DOC_NATURAL = TIPOS_DOC_CLIENTE_NATURAL;

const TIPOS_DOC_JURIDICA = ['NIT'];

// Texto que ve el comprador cuando su documento ya estaba registrado con otro correo/teléfono.
// Los datos de CLIENTES mandan; el comprador no puede cambiarlos desde la web.
function mensajeDatosDifieren() {
    const contacto = SOPORTE_WHATSAPP || SOPORTE_EMAIL;
    return `Este documento ya estaba registrado con nosotros, pero con un correo o teléfono diferente al que ingresaste. Tu pedido se procesó con los datos que ya teníamos registrados. Si necesitás actualizarlos, comunicate con la tienda${contacto ? ` al ${contacto}` : ''}.`;
}

// POST /api/web/pedidos — crea un pedido web (checkout). No procesa pago todavía
// (eso lo hace la integración con Wompi); solo deja el pedido en 'pendiente_pago'
// con precios y stock validados en el servidor, nunca confiando en lo que mande el cliente.
export const crearPedidoWeb = async (req, res) => {
    try {
        const {
            items, tipoEntrega, cookieId, metodoPago,
            email, telefono, nombreCliente, apellidoCliente, cedula,
            tipoPersona, tipoDocumento, digitoVerif, razonSocial, direccionFacturacion,
            direccion, apto, ciudad, departamento, idDepartamento, idMunicipio, notasEntrega,
            idPuntoVentaRecogida, idEntidadPagoQr
        } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'El carrito está vacío.' });
        }
        if (!['domicilio', 'tienda'].includes(tipoEntrega)) {
            return res.status(400).json({ success: false, message: 'Tipo de entrega inválido.' });
        }
        if (!['contraentrega', 'tarjeta', 'pse', 'nequi', 'qr'].includes(metodoPago)) {
            return res.status(400).json({ success: false, message: 'Método de pago inválido.' });
        }

        // Pago por QR: la entidad tiene que estar realmente habilitada en este momento.
        // No basta con que el cliente mande un id — podría venir de una página vieja o manipulada.
        let entidadQr = null;
        if (metodoPago === 'qr') {
            entidadQr = await Entidades.findOne({
                where: { idEntidad: idEntidadPagoQr, qrEnabled: true, qrStatus: 'active' },
                attributes: ['idEntidad', 'nombreEntidad']
            });
            if (!entidadQr) {
                return res.status(400).json({ success: false, message: 'El método de pago por QR no está disponible en este momento.' });
            }
        }
        if (!email?.trim() || !telefono?.trim() || !nombreCliente?.trim() || !apellidoCliente?.trim()) {
            return res.status(400).json({ success: false, message: 'Faltan datos de contacto.' });
        }
        if (items.some(i => !i.idProducto || !i.cantidad || Number(i.cantidad) <= 0)) {
            return res.status(400).json({ success: false, message: 'Hay productos con cantidad inválida.' });
        }

        // Ciudad/departamento del envío: si el checkout manda idDepartamento/idMunicipio
        // (select del DANE) se validan contra la base y el nombre a guardar sale de ahí,
        // nunca de lo que mande el cliente — mismo criterio que el resto de este endpoint
        // (precio, stock, entidad QR: todo se revalida en el servidor). Si no los manda
        // (checkout viejo, todavía en texto libre) se cae al validador anterior.
        let puntoRecogida = null;
        let ubicacionEnvio = null;
        if (tipoEntrega === 'domicilio') {
            if (!direccion?.trim()) {
                return res.status(400).json({ success: false, message: 'Faltan datos de la dirección de envío.' });
            }
            if (idDepartamento && idMunicipio) {
                const [deptoRow, munRow] = await Promise.all([
                    Departamentos.findByPk(idDepartamento, { attributes: ['id', 'nombre'] }),
                    Municipios.findByPk(idMunicipio, { attributes: ['id', 'nombre', 'departamento_id'] })
                ]);
                if (!deptoRow || !munRow || munRow.departamento_id !== deptoRow.id) {
                    return res.status(400).json({ success: false, message: 'Departamento o municipio inválido.' });
                }
                ubicacionEnvio = { idDepartamento: deptoRow.id, idMunicipio: munRow.id, departamento: deptoRow.nombre, ciudad: munRow.nombre };
            } else if (ciudad?.trim() && departamento?.trim()) {
                ubicacionEnvio = { idDepartamento: null, idMunicipio: null, departamento: departamento.trim(), ciudad: ciudad.trim() };
            } else {
                return res.status(400).json({ success: false, message: 'Faltan datos de la dirección de envío.' });
            }
        } else {
            if (!idPuntoVentaRecogida) {
                return res.status(400).json({ success: false, message: 'Faltan datos para recoger en tienda.' });
            }
            puntoRecogida = await PuntosDeVenta.findByPk(idPuntoVentaRecogida);
            if (!puntoRecogida) return res.status(400).json({ success: false, message: 'El punto de recogida no es válido.' });
        }

        // ── Identificación para facturación ──────────────────────────────────────
        // El número de documento es obligatorio siempre (no solo para recoger en tienda) — sin él
        // no se puede generar la factura electrónica cuando la tienda despache el pedido.
        const esEmpresa = tipoPersona === 'J';
        const tipoDoc = esEmpresa ? 'NIT' : (tipoDocumento || 'CC');
        const tiposValidos = esEmpresa ? TIPOS_DOC_JURIDICA : TIPOS_DOC_NATURAL;
        if (!tiposValidos.includes(tipoDoc)) {
            return res.status(400).json({ success: false, message: 'Tipo de documento inválido.' });
        }
        if (!cedula?.trim()) {
            return res.status(400).json({ success: false, message: 'El número de documento es obligatorio.' });
        }
        if (esEmpresa && !razonSocial?.trim()) {
            return res.status(400).json({ success: false, message: 'La razón social es obligatoria.' });
        }
        // La dirección se necesita para la factura. En domicilio se reusa la de envío;
        // en recogida en tienda hay que pedirla aparte.
        const direccionFactura = tipoEntrega === 'domicilio'
            ? direccion.trim()
            : direccionFacturacion?.trim();
        if (!direccionFactura) {
            return res.status(400).json({ success: false, message: 'La dirección de facturación es obligatoria.' });
        }

        // ¿El documento ya está registrado? Los datos de CLIENTES mandan sobre lo que digitó el
        // comprador (el visitante web no es una fuente confiable). Solo se detecta la diferencia
        // acá para poder avisarle al final; el cliente no se crea ni se actualiza todavía —
        // eso pasa únicamente cuando la pasarela confirma el pago.
        const clienteExistente = await Clientes.findOne({
            where: { numero_doc: cedula.trim() },
            attributes: ['idCliente', 'tipoDocumento', 'email', 'telefono']
        });
        const datosClienteDifieren = !!clienteExistente && (
            (clienteExistente.tipoDocumento || '') !== tipoDoc ||
            (clienteExistente.email || '').toLowerCase() !== email.trim().toLowerCase() ||
            (clienteExistente.telefono || '') !== telefono.trim()
        );

        // Productos reales (nunca confiar en nombre/precio que venga del cliente)
        const idsProductos = [...new Set(items.map(i => i.idProducto))];
        const productos = await Productos.findAll({
            where: { idProducto: { [Op.in]: idsProductos }, activo: true, web: true },
            // La imagen viaja en el mismo query (no una consulta por línea) porque el
            // correo de confirmación muestra la foto de cada producto.
            include: [{ model: Imagenes, as: 'imagenes', attributes: ['nombreImagen', 'tipo'], required: false }]
        });
        const productoPorId = Object.fromEntries(productos.map(p => [p.idProducto, p]));
        const faltante = items.find(i => !productoPorId[i.idProducto]);
        if (faltante) {
            return res.status(400).json({ success: false, message: 'Uno de los productos ya no está disponible.' });
        }

        // Stock vendible real (solo Punto de venta + web, no Bodega/Tránsito)
        const stockRows = await Stock.findAll({
            where: { idProducto: { [Op.in]: idsProductos } },
            attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'total']],
            include: [{
                model: PuntosDeVenta, as: 'ubicacion', attributes: [],
                where: { tipo: { [Op.in]: TIPOS_PUNTO_VENDIBLE } }, required: true
            }],
            group: ['idProducto'],
            raw: true
        });
        const stockPorProducto = Object.fromEntries(stockRows.map(r => [r.idProducto, parseInt(r.total) || 0]));

        const cantidadPorProducto = {};
        for (const item of items) {
            cantidadPorProducto[item.idProducto] = (cantidadPorProducto[item.idProducto] || 0) + Number(item.cantidad);
        }
        for (const [idProducto, cantidadPedida] of Object.entries(cantidadPorProducto)) {
            const disponible = stockPorProducto[idProducto] || 0;
            if (disponible < cantidadPedida) {
                return res.status(400).json({
                    success: false,
                    message: `"${productoPorId[idProducto].nombreProducto}" ya no tiene stock suficiente (disponible: ${disponible}).`
                });
            }
        }

        // Precio efectivo — mismo umbral mayorista que ya usa el frontend, recalculado en el servidor
        const wholesaleMin = parseInt(process.env.WHOLESALE_PRICE_MIN_PRODUCT) || 6;
        const wholesaleGlobal = process.env.WHOLESALE_PRICE_GLOBAL !== 'false';
        const totalUnidades = items.reduce((s, i) => s + Number(i.cantidad), 0);

        const detalles = items.map(item => {
            const producto = productoPorId[item.idProducto];
            const precioMayorista = parseFloat(producto.precioVentaMayorista) || 0;
            const esMayorista = wholesaleGlobal
                ? (wholesaleMin > 0 && totalUnidades >= wholesaleMin)
                : (wholesaleMin > 0 && Number(item.cantidad) >= wholesaleMin);
            const valorUnidad = esMayorista && precioMayorista > 0 ? precioMayorista : (parseFloat(producto.precioVentaPublicoFinal) || 0);
            const subTotal = valorUnidad * Number(item.cantidad);
            return {
                idProducto: item.idProducto,
                talla: item.talla || null,
                color: item.color || null,
                cantidad: item.cantidad,
                valorUnidad,
                subTotal
            };
        });

        const subtotal = detalles.reduce((s, d) => s + d.subTotal, 0);
        const envioCosto = 0; // el cálculo real de envío se define aparte
        const total = subtotal + envioCosto;

        let idVisitante = null;
        if (cookieId) {
            const visitante = await VisitantesWeb.findOne({ where: { cookieId } });
            idVisitante = visitante?.idVisitante ?? null;
        }

        const t = await db.transaction();
        try {
            // El número sale del contador de SECUENCIAS, que serializa a los checkouts
            // simultáneos con un bloqueo de fila. Antes se leía el último pedido con
            // ORDER BY createdAt DESC y se le sumaba 1: dos compras en el mismo segundo
            // calculaban el mismo número y la segunda moría con un 500 (con el cliente ya pagando).
            const numeroPedido = `GH-${await siguienteNumero('pedido_web', t)}`;

            const pedido = await PedidosWeb.create({
                numeroPedido,
                idVisitante,
                tipoEntrega,
                idPuntoVentaRecogida: tipoEntrega === 'tienda' ? idPuntoVentaRecogida : null,
                nombreCliente: nombreCliente.trim(),
                apellidoCliente: apellidoCliente.trim(),
                email: email.trim(),
                telefono: telefono.trim(),
                cedula: cedula.trim(),
                tipoPersona: esEmpresa ? 'J' : 'N',
                tipoDocumento: tipoDoc,
                digitoVerif: esEmpresa ? (digitoVerif?.trim() || null) : null,
                razonSocial: esEmpresa ? razonSocial.trim() : null,
                direccionFacturacion: direccionFactura,
                datosClienteDifieren,
                direccion: tipoEntrega === 'domicilio' ? direccion.trim() : null,
                apto: tipoEntrega === 'domicilio' ? (apto?.trim() || null) : null,
                ciudad: ubicacionEnvio?.ciudad || null,
                departamento: ubicacionEnvio?.departamento || null,
                idDepartamento: ubicacionEnvio?.idDepartamento || null,
                idMunicipio: ubicacionEnvio?.idMunicipio || null,
                notasEntrega: tipoEntrega === 'domicilio' ? (notasEntrega?.trim() || null) : null,
                metodoPago,
                idEntidadPagoQr: entidadQr?.idEntidad || null,
                subtotal,
                envio: envioCosto,
                descuento: 0,
                total,
                estado: 'pendiente_pago',
                fechaCambioEstado: new Date()
            }, { transaction: t });

            for (const d of detalles) {
                await DetallesPedidoWeb.create({ idPedido: pedido.idPedido, ...d }, { transaction: t });
            }

            await t.commit();

            // Aviso post-commit, en su propio try que solo loguea (CLAUDE.md §9): si esto
            // fallara sin este blindaje, el catch de abajo intentaría un rollback sobre una
            // transacción que ya se comprometió, y la respuesta nunca llegaría al cliente.
            try {
                await sendOrderConfirmation({
                    to: email.trim(),
                    nombreCliente: `${nombreCliente.trim()} ${apellidoCliente.trim()}`,
                    numeroPedido,
                    fecha: pedido.createdAt,
                    items: detalles.map(d => ({
                        nombreProducto: productoPorId[d.idProducto]?.nombreProducto || 'Producto',
                        imagen: imagenPrincipal(productoPorId[d.idProducto]),
                        talla: d.talla,
                        color: d.color,
                        cantidad: d.cantidad,
                        valorUnidad: d.valorUnidad,
                        subTotal: d.subTotal
                    })),
                    metodoPago,
                    entidadQr,
                    tipoEntrega,
                    direccion, apto, ciudad, departamento,
                    telefono: telefono.trim(),
                    puntoRecogida,
                    subtotal, envio: envioCosto, descuento: 0, total
                });
            } catch (e) {
                console.error('[crearPedidoWeb] no se pudo enviar la confirmación por correo:', e.message);
            }

            return res.json({
                success: true,
                idPedido: pedido.idPedido,
                numeroPedido: pedido.numeroPedido,
                total,
                avisoCliente: datosClienteDifieren ? mensajeDatosDifieren() : null
            });
        } catch (e) {
            await t.rollback();
            throw e;
        }
    } catch (e) {
        console.error('webApi.crearPedidoWeb:', e);
        return res.status(500).json({ success: false, message: 'Error al crear el pedido.' });
    }
};

// GET /api/web/pedidos/:numeroPedido/estado — estado público del pedido (para la página de resultado del pago).
export const consultarEstadoPedido = async (req, res) => {
    try {
        const { numeroPedido } = req.params;
        const pedido = await PedidosWeb.findOne({
            where: { numeroPedido },
            attributes: ['idPedido', 'numeroPedido', 'estado', 'total', 'email', 'datosClienteDifieren']
        });
        if (!pedido) return res.status(404).json({ success: false, message: 'Pedido no encontrado.' });

        const ultimoPago = await PagosPedidoWeb.findOne({
            where: { idPedido: pedido.idPedido },
            order: [['createdAt', 'DESC']],
            attributes: ['estado']
        });

        return res.json({
            success: true,
            numeroPedido: pedido.numeroPedido,
            estadoPedido: pedido.estado,
            estadoPago: ultimoPago?.estado ?? null,
            total: pedido.total,
            email: pedido.email,
            avisoCliente: pedido.datosClienteDifieren ? mensajeDatosDifieren() : null
        });
    } catch (e) {
        console.error('webApi.consultarEstadoPedido:', e);
        return res.status(500).json({ success: false, message: 'Error al consultar el pedido.' });
    }
};

// ─── COMPROBANTE DE PAGO POR QR ──────────────────────────────────────────────
// POST /api/web/pedidos/:idPedido/comprobante
//
// El pago por QR es una transferencia manual: no hay webhook que la confirme, así que
// el comprador adjunta la captura y un operador la coteja contra el extracto bancario.
// El pedido NO cambia de estado — sigue en 'pendiente_pago' hasta que un humano verifique.
//
// Endpoint público (lo consume el checkout sin sesión), por eso está acotado: solo
// acepta pedidos que están en 'pendiente_pago' y que eligieron pagar por QR.
export const subirComprobantePagoWeb = async (req, res) => {
    const { idPedido } = req.params;
    try {
        const pedido = await PedidosWeb.findByPk(idPedido);
        if (!pedido) {
            return res.status(404).json({ success: false, message: 'Pedido no encontrado.' });
        }
        if (pedido.metodoPago !== 'qr' || pedido.estado !== 'pendiente_pago') {
            return res.status(409).json({ success: false, message: 'Este pedido no admite comprobante de pago.' });
        }
        if (!req.file?.buffer?.length) {
            return res.status(422).json({ success: false, message: 'No se recibió ninguna imagen.' });
        }

        // Verificación del lado del servidor: magic bytes + dimensiones. El Content-Type
        // que manda el navegador no se toma como evidencia de nada.
        const validacion = await validarImagen(req.file.buffer, { minLado: 150, maxBytes: 5 * 1024 * 1024 });
        if (!validacion.ok) {
            return res.status(422).json({ success: false, message: validacion.mensaje });
        }

        // Siempre WebP. Se limita el ancho: una captura de celular no necesita 4000px
        // para que el operador lea el monto y la referencia.
        const webp = await aWebp(req.file.buffer, { calidad: 82, anchoMaximo: 1600 });

        const keyAnterior = pedido.comprobantePagoKey;
        const key = `confirmaciones_pagos/web/${pedido.numeroPedido}-${Date.now()}.webp`;

        await new Upload({
            client: s3Client,
            params: {
                Bucket: process.env.R2_BUCKET_NAME,
                Key: key,
                Body: webp,
                ContentType: 'image/webp'
            }
        }).done();

        await pedido.update({ comprobantePagoKey: key, comprobantePagoAt: new Date() });

        // Si reemplazó un comprobante anterior, se borra el viejo para no dejar basura.
        if (keyAnterior && keyAnterior !== key) {
            s3Client.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: keyAnterior }))
                .catch(e => console.error('subirComprobantePagoWeb [limpieza]:', e.message));
        }

        invalidarContadoresAdmin();

        return res.json({
            success: true,
            message: 'Comprobante recibido. Vamos a verificar la transferencia y te confirmamos el pedido.'
        });
    } catch (e) {
        console.error('webApi.subirComprobantePagoWeb:', e);
        return res.status(500).json({ success: false, message: 'No pudimos guardar el comprobante.' });
    }
};
