// Tablero de la tienda web en el panel: pedidos, visitantes, interesados y contenido.
// (Salió de controller/webAdminController.js, 2026-12-18.)
import { Op, fn, col } from 'sequelize';
import { Categorias, BannersWeb, CenefasWeb, SeccionesWeb, PopupWeb, PaginasWeb, Productos, Imagenes, VisitasProducto, PedidosWeb, PagosPedidoWeb, VisitantesWeb } from '../../models/index.js';
import { inicioDelDiaBogota } from '../../helpers/fechas.js';
import { wherePorAtender, whereEsperandoAlCliente } from '../../helpers/pedidosWeb.js';
import { WEB_STORE_URL } from '../../config/marca.js';
import { R2_BASE } from '../../helpers/imagenesWeb.js';

// ─── DASHBOARD WEB ───────────────────────────────────────────────────────────

export const dashboardWeb = async (req, res) => {
    const currentPath = req.path;
    const [banners, cenefas, secciones, popup, categoriasActivas, paginas, productosActivos, ranking] = await Promise.all([
        BannersWeb.count(),
        CenefasWeb.count({ where: { activo: true } }),
        SeccionesWeb.count({ where: { activo: true } }),
        PopupWeb.findOne({ where: { activo: true } }),
        Categorias.count({ where: { webActiva: true } }),
        PaginasWeb.count({ where: { activa: true } }),
        Productos.count({ where: { activo: true } }),
        VisitasProducto.findAll({
            attributes: ['idProducto', [fn('COUNT', col('idVisita')), 'vistas']],
            group: ['idProducto'],
            order: [[fn('COUNT', col('idVisita')), 'DESC']],
            limit: 5,
            raw: true
        })
    ]);

    // ── Resumen de pedidos (datos reales de PEDIDOS_WEB) ─────────────────────
    // Dos consultas agrupadas en vez de cinco COUNT sueltos.
    //
    // "Completados hoy" y "Cancelados hoy" se miden por fechaCambioEstado, no por createdAt:
    // un pedido que entró ayer y se facturó hoy cuenta como completado hoy, que es lo que la
    // tienda espera ver. El resto son fotos del estado actual, sin filtro de fecha.
    const inicioHoy = inicioDelDiaBogota();

    const [porEstado, cerradosHoy, porAtender, esperandoCliente] = await Promise.all([
        PedidosWeb.findAll({
            attributes: ['estado', [fn('COUNT', col('idPedido')), 'total']],
            where: { estado: { [Op.in]: ['pendiente_pago', 'en_revision', 'trasladado'] } },
            group: ['estado'],
            raw: true
        }),
        PedidosWeb.findAll({
            attributes: ['estado', [fn('COUNT', col('idPedido')), 'total']],
            where: {
                estado: { [Op.in]: ['facturado', 'cancelado'] },
                fechaCambioEstado: { [Op.gte]: inicioHoy }
            },
            group: ['estado'],
            raw: true
        }),
        // Mismo criterio que el badge del menú (helpers/pedidosWeb.js), no un conteo aparte.
        PedidosWeb.count({ where: wherePorAtender() }),
        PedidosWeb.count({ where: whereEsperandoAlCliente() })
    ]);

    const conteo = (filas, estado) => Number(filas.find(f => f.estado === estado)?.total || 0);

    const resumenPedidos = {
        // Esperan acción del admin: pago confirmado sin tienda asignada, o transferencia
        // por QR con comprobante adjunto que hay que verificar.
        nuevos:         porAtender,
        // Ya trasladados a una tienda, esperando que la tienda los facture.
        enProceso:      conteo(porEstado, 'trasladado'),
        // Los que siguen esperando al comprador (sin comprobante ni pago confirmado).
        pendientesPago: esperandoCliente,
        completadosHoy: conteo(cerradosHoy, 'facturado'),
        canceladosHoy:  conteo(cerradosHoy, 'cancelado')
    };

    // "Productos más vistos" — ranking real desde VISITAS_PRODUCTO (tracking de vistas del sitio web).
    const idsRanking = ranking.map(r => r.idProducto);
    const productosDelRanking = idsRanking.length
        ? await Productos.findAll({
            where: { idProducto: { [Op.in]: idsRanking } },
            include: [{ model: Imagenes, as: 'imagenes', attributes: ['nombreImagen', 'tipo'], required: false }]
        })
        : [];
    const productoPorId = Object.fromEntries(productosDelRanking.map(p => [p.idProducto, p]));

    const productosMasVistos = ranking
        .map(r => {
            const producto = productoPorId[r.idProducto];
            if (!producto) return null;
            const imagenPrincipal = producto.imagenes?.find(img => img.tipo === 'principal') || producto.imagenes?.[0];
            return {
                nombre: producto.nombreProducto,
                imagen: imagenPrincipal ? `${R2_BASE}/productos/${imagenPrincipal.nombreImagen}` : null,
                vistas: Number(r.vistas)
            };
        })
        .filter(Boolean);
    const maxVistas = Math.max(...productosMasVistos.map(p => p.vistas), 1);

    // ── Resumen rápido (datos reales) ────────────────────────────────────────
    // Definiciones, para que los números se puedan interpretar sin adivinar:
    //
    // · Visitas hoy  → visitantes ÚNICOS con actividad hoy (VISITANTES_WEB.ultimaVisita), no
    //   páginas vistas. Un mismo visitante que entra diez veces cuenta una sola.
    // · Ventas hoy   → plata efectivamente cobrada hoy por la pasarela (PAGOS_PEDIDO_WEB
    //   APPROVED, por fechaConfirmacion). No se usa 'facturado' porque un pedido pagado hoy y
    //   facturado mañana es venta de hoy. Los contraentrega NO entran: se cobran al entregar,
    //   y un pedido pendiente no se da por cobrado.
    // · Conversión   → pedidos pagados hoy ÷ visitantes únicos hoy.
    const [visitasHoy, ventasHoy, pedidosPagadosHoy] = await Promise.all([
        VisitantesWeb.count({ where: { ultimaVisita: { [Op.gte]: inicioHoy } } }),
        PagosPedidoWeb.sum('monto', {
            where: { estado: 'APPROVED', fechaConfirmacion: { [Op.gte]: inicioHoy } }
        }),
        // DISTINCT por pedido: si un pedido tuvo varios intentos, sigue siendo una conversión.
        PagosPedidoWeb.count({
            where: { estado: 'APPROVED', fechaConfirmacion: { [Op.gte]: inicioHoy } },
            distinct: true,
            col: 'idPedido'
        })
    ]);

    const resumenRapido = {
        productosActivos,
        visitasHoy,
        ventasHoy: Math.round(ventasHoy || 0),
        tasaConversion: visitasHoy > 0
            ? Math.round((pedidosPagadosHoy / visitasHoy) * 1000) / 10
            : 0
    };

    return res.render('./administrador/web/home', {
        currentPath, banners, cenefas, secciones, popup, categoriasActivas, paginas,
        webStoreUrl: WEB_STORE_URL, resumenPedidos, productosMasVistos, maxVistas, resumenRapido
    });
};
