// Pedidos web que atiende una tienda: pendientes, listado y carga en el POS.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Productos, Stock, Imagenes, PedidosWeb, DetallesPedidoWeb, PagosPedidoWeb } from '../../models/index.js';
import { Op, fn, col } from 'sequelize';
import { resolverPagoWebParaFactura } from '../../helpers/pagoWeb.js';
import { resumenPedidoWebPos } from '../../helpers/pedidosWebTienda.js';
import { paginaPedida } from '../../helpers/helpers.js';

// ─── PEDIDOS WEB (asignados a esta tienda para despachar) ───────────────────

const getPedidosWebPendientesJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        const pedidos = await PedidosWeb.findAll({
            where: { idTiendaFacturacion: idPdv, estado: 'trasladado', idFacturaCliente: null },
            attributes: ['idPedido', 'numeroPedido', 'nombreCliente', 'apellidoCliente', 'total', 'metodoPago', 'tipoEntrega'],
            order: [['createdAt', 'ASC']],
            raw: true
        });
        return res.json({
            success: true,
            pedidos: pedidos.map(resumenPedidoWebPos)
        });
    } catch (e) {
        console.error('getPedidosWebPendientesJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// Devuelve los ítems del pedido en el mismo formato que usa el buscador del POS
// (buscarPosProducto), listos para pasarle a addToCart() en el cliente.
const getPedidoWebParaCargarJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { idPedido } = req.params;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        const pedido = await PedidosWeb.findOne({
            where: { idPedido, idTiendaFacturacion: idPdv, estado: 'trasladado', idFacturaCliente: null },
            include: [
                { model: DetallesPedidoWeb, as: 'detalles' },
                { model: PagosPedidoWeb, as: 'pagos', required: false }
            ]
        });
        if (!pedido) return res.status(404).json({ success: false, mensaje: 'Pedido no encontrado o ya no está pendiente para esta tienda.' });
        if (!pedido.detalles.length) return res.status(400).json({ success: false, mensaje: 'El pedido no tiene productos.' });

        const idsProductos = pedido.detalles.map(d => d.idProducto);
        const [productos, stockRows] = await Promise.all([
            Productos.findAll({
                where: { idProducto: { [Op.in]: idsProductos } },
                attributes: ['idProducto', 'nombreProducto', 'sku', 'precioVentaMayorista', 'precioVentaPublicoFinal'],
                include: [{ model: Imagenes, as: 'imagenes', attributes: ['nombreImagen'], limit: 1, required: false }]
            }),
            Stock.findAll({
                where: { idPuntoVenta: idPdv, idProducto: { [Op.in]: idsProductos }, cantidadExistente: { [Op.gt]: 0 } },
                attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'stock']],
                group: ['idProducto'],
                raw: true
            })
        ]);
        const mapProducto = new Map(productos.map(p => [p.idProducto, p]));
        const mapStock = Object.fromEntries(stockRows.map(r => [r.idProducto, parseInt(r.stock) || 0]));

        const r2 = `${process.env.R2_PUBLIC_URL}/productos/`;

        const items = pedido.detalles.map(d => {
            const prod = mapProducto.get(d.idProducto);
            if (!prod) return null;
            const img = prod.imagenes?.[0]?.nombreImagen;
            return {
                idProducto: prod.idProducto,
                nombreProducto: prod.nombreProducto,
                sku: prod.sku,
                precioVentaMayorista: parseFloat(prod.precioVentaMayorista) || 0,
                precioVentaPublicoFinal: parseFloat(prod.precioVentaPublicoFinal) || 0,
                stock: mapStock[prod.idProducto] || 0,
                imagen: img ? `${r2}${img}` : '/img/image-default.webp',
                cantidadPedida: Number(d.cantidad)
            };
        }).filter(Boolean);

        // Pago que ya cobró la pasarela. El POS lo muestra bloqueado: el cajero no está
        // recibiendo plata, solo deja constancia de lo que Wompi confirmó.
        const pagoWeb = await resolverPagoWebParaFactura(pedido);

        return res.json({
            success: true,
            numeroPedido: pedido.numeroPedido,
            nombreCliente: `${pedido.nombreCliente} ${pedido.apellidoCliente}`,
            cedula: pedido.cedula,
            metodoPago: pedido.metodoPago,
            pagoWeb,
            items
        });
    } catch (e) {
        console.error('getPedidoWebParaCargarJSON:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al cargar el pedido.' });
    }
};

const pedidosWebStorePage = async (req, res) => {
    return res.render('./tienda/pedidosWeb/lista', {
        pagina: 'Pedidos Web',
        currentPath: '/pedidos-web'
    });
};

const ESTADOS_PEDIDO_WEB_STORE = ['pendiente_pago', 'en_revision', 'trasladado', 'facturado', 'cancelado'];

// Listado paginado de todos los pedidos web alguna vez asignados a esta tienda (no solo los pendientes).
const getPedidosWebListaJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const { estado = '' } = req.query;
    const pagina  = paginaPedida(req.query.pagina);
    const limite  = parseInt(process.env.LIMIT_PER_PAGE) || 10;
    const offset  = (pagina - 1) * limite;

    try {
        const where = { idTiendaFacturacion: idPdv };
        if (estado && ESTADOS_PEDIDO_WEB_STORE.includes(estado)) where.estado = estado;

        const { count, rows } = await PedidosWeb.findAndCountAll({
            where,
            attributes: ['idPedido', 'numeroPedido', 'nombreCliente', 'apellidoCliente', 'email', 'telefono', 'metodoPago', 'tipoEntrega', 'total', 'estado', 'idFacturaCliente', 'createdAt'],
            order: [['createdAt', 'DESC'], ['idPedido', 'ASC']],
            limit: limite,
            offset
        });

        return res.json({
            success: true,
            pedidos: rows.map(p => ({
                idPedido: p.idPedido,
                numeroPedido: p.numeroPedido,
                nombreCliente: `${p.nombreCliente} ${p.apellidoCliente}`,
                email: p.email,
                telefono: p.telefono,
                metodoPago: p.metodoPago,
                tipoEntrega: p.tipoEntrega,
                total: p.total,
                estado: p.estado,
                idFacturaCliente: p.idFacturaCliente,
                createdAt: p.createdAt
            })),
            totalPaginas: Math.ceil(count / limite),
            paginaActual: pagina,
            total: count
        });
    } catch (e) {
        console.error('getPedidosWebListaJSON:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    getPedidosWebPendientesJSON,
    getPedidoWebParaCargarJSON,
    pedidosWebStorePage,
    getPedidosWebListaJSON
};
