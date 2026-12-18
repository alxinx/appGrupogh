// El inicio del panel: tablero, avisos del dashboard, canal en vivo y catálogos JSON generales.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { Municipios, Categorias } from '../../models/index.js';
import { addClient, removeClient } from '../../helpers/sseManager.js';
import { tiendasConEstadoCaja } from '../../helpers/tiendasEstadoCaja.js';

const dashboard = async (req, res) => {
    const tiendas = await tiendasConEstadoCaja();

    return res.status(201).render('./administrador/layout', {
        pagina: "Dashboard",
        currentPath: req.path,
        listaPuntosDeVenta: tiendas
    });
}

const dashboardSettings = async (req, res) => {
    return res.status(201).render('./administrador/settings', {
        pagina: "Configuración",
        subPagina: "Configuración",
        currentPath: req.path
    })
}

const municipiosJson = async (req, res) => {
    const { departamentoId } = req.params;

    const municipio = await Municipios.findAll({
        where: { departamento_id: departamentoId },
        attributes: ['id', 'nombre'],
        order: [['nombre', 'ASC']],
        raw: true
    })
    return res.json(municipio)
}

const categoriasJson = async (req, res) => {
    const { idCategoria } = req.params;

    const categorias = await Categorias.findAll({
        where: { idPadre: idCategoria },
        attributes: ['idCategoria', 'nombreCategoria', 'tipo', 'idPadre'],
        raw: true
    })
    return res.json(categorias)
}

// ─── ADMIN SSE ───────────────────────────────────────────────────────────────
const adminSseConnect = (req, res) => {
    const idUsuario = req.usuario?.idUsuario;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    addClient('__ADMIN__', res);
    // Canal propio del usuario, igual que en el SSE de tienda: por acá llegan los cambios
    // de permisos, que son de la persona y no del panel. Sin esta línea el evento se
    // emitía pero el panel no estaba suscrito y no se enteraba nunca.
    if (idUsuario) addClient(idUsuario, res);

    const hb = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
        clearInterval(hb);
        removeClient('__ADMIN__', res);
        if (idUsuario) removeClient(idUsuario, res);
    });
};

// ─── DASHBOARD: STOCK BAJO GLOBAL ────────────────────────────────────────────
const getStockBajoGlobal = async (req, res) => {
    try {
        const filas = await db.query(`
            SELECT p.nombreProducto, p.sku, SUM(s.cantidadExistente) AS total
            FROM STOCKS s
            INNER JOIN PRODUCTOS p ON s.idProducto = p.idProducto
            WHERE s.idProducto IS NOT NULL
            GROUP BY s.idProducto, p.nombreProducto, p.sku
            HAVING total > 0
            ORDER BY total ASC
            LIMIT 10
        `, { type: db.QueryTypes.SELECT });

        const productos = filas.map(r => ({
            nombre: r.nombreProducto,
            sku:    r.sku,
            total:  parseInt(r.total) || 0
        }));
        return res.json({ success: true, productos });
    } catch (e) {
        console.error('getStockBajoGlobal:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── DASHBOARD: STOCK BAJO POR TIENDA ────────────────────────────────────────
const getStockBajoPorTienda = async (req, res) => {
    try {
        const filas = await db.query(`
            SELECT pdv.idPuntoDeVenta, pdv.nombreComercial,
                   p.nombreProducto, p.sku,
                   SUM(s.cantidadExistente) AS total
            FROM STOCKS s
            INNER JOIN PRODUCTOS p   ON s.idProducto  = p.idProducto
            INNER JOIN PUNTO_DE_VENTA pdv ON s.idPuntoVenta = pdv.idPuntoDeVenta
            WHERE s.idProducto IS NOT NULL AND s.cantidadExistente > 0
            GROUP BY s.idPuntoVenta, s.idProducto,
                     pdv.idPuntoDeVenta, pdv.nombreComercial,
                     p.nombreProducto, p.sku
            ORDER BY pdv.idPuntoDeVenta, total ASC
        `, { type: db.QueryTypes.SELECT });

        const tiendaMap = new Map();
        for (const r of filas) {
            if (!tiendaMap.has(r.idPuntoDeVenta))
                tiendaMap.set(r.idPuntoDeVenta, { nombre: r.nombreComercial, productos: [] });
            const t = tiendaMap.get(r.idPuntoDeVenta);
            if (t.productos.length < 4)
                t.productos.push({ nombre: r.nombreProducto, sku: r.sku, total: parseInt(r.total) || 0 });
        }

        const tiendas = [...tiendaMap.values()].filter(t => t.productos.length > 0);
        return res.json({ success: true, tiendas });
    } catch (e) {
        console.error('getStockBajoPorTienda:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── DASHBOARD: VENTAS POR PDV ÚLTIMOS 30D ───────────────────────────────────
const getVentasPdv30d = async (req, res) => {
    try {
        const desde = new Date();
        desde.setDate(desde.getDate() - 29);
        desde.setHours(0, 0, 0, 0);

        const filas = await db.query(`
            SELECT fc.idPuntoDeVenta, pdv.nombreComercial AS tienda,
                   DATE(fc.createdAt) AS dia, SUM(df.total) AS suma
            FROM FACTURA_CLIENTES fc
            INNER JOIN DETALLES_FACTURA df  ON df.idFacturaCliente = fc.idFacturaCliente
            INNER JOIN PUNTO_DE_VENTA   pdv ON pdv.idPuntoDeVenta  = fc.idPuntoDeVenta
            WHERE fc.createdAt >= :desde
            GROUP BY fc.idPuntoDeVenta, pdv.nombreComercial, DATE(fc.createdAt)
            ORDER BY dia ASC
        `, { replacements: { desde }, type: db.QueryTypes.SELECT });

        const hoy = new Date();
        const fechas = [];
        for (let i = 29; i >= 0; i--) {
            const d = new Date(hoy);
            d.setDate(d.getDate() - i);
            fechas.push(d.toISOString().slice(0, 10));
        }

        const pdvMap = new Map();
        for (const r of filas) {
            if (!pdvMap.has(r.idPuntoDeVenta))
                pdvMap.set(r.idPuntoDeVenta, { nombre: r.tienda, datos: {} });
            const diaStr = r.dia instanceof Date
                ? r.dia.toISOString().slice(0, 10)
                : String(r.dia).slice(0, 10);
            pdvMap.get(r.idPuntoDeVenta).datos[diaStr] = Math.round(parseFloat(r.suma || 0));
        }

        const series = [...pdvMap.values()].map(p => ({
            nombre:  p.nombre,
            valores: fechas.map(f => p.datos[f] || 0)
        }));

        return res.json({ success: true, fechas, series });
    } catch (e) {
        console.error('getVentasPdv30d:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── DASHBOARD: CARTERA URGENTE ──────────────────────────────────────────────
const getCarteraUrgente = async (req, res) => {
    try {
        const filas = await db.query(`
            SELECT
                c.idCliente,
                COALESCE(c.razon_social,
                    CONCAT(COALESCE(c.primer_nombre,''), ' ', COALESCE(c.primer_apellido,''))) AS nombreCliente,
                c.tipoDocumento,
                c.numero_doc,
                c.digito_verif,
                SUM(df_sum.totalFactura)                              AS totalBruto,
                SUM(COALESCE(pago_sum.totalPagado, 0))               AS totalAbonado,
                SUM(df_sum.totalFactura) - SUM(COALESCE(pago_sum.totalPagado, 0)) AS saldoPendiente,
                MAX(DATEDIFF(CURDATE(), fc.fechaVencimiento))        AS diasEnMora,
                COUNT(DISTINCT fc.idFacturaCliente)                   AS nroFacturas
            FROM FACTURA_CLIENTES fc
            INNER JOIN CLIENTES c ON c.idCliente = fc.idCliente
            INNER JOIN (
                SELECT idFacturaCliente, SUM(total) AS totalFactura
                FROM DETALLES_FACTURA GROUP BY idFacturaCliente
            ) df_sum ON df_sum.idFacturaCliente = fc.idFacturaCliente
            LEFT JOIN (
                SELECT idFacturaCliente, SUM(valor) AS totalPagado
                FROM DETALLES_PAGOS_FACTURA GROUP BY idFacturaCliente
            ) pago_sum ON pago_sum.idFacturaCliente = fc.idFacturaCliente
            WHERE fc.estado = 'pendiente'
              AND fc.fechaVencimiento IS NOT NULL
              AND fc.fechaVencimiento < CURDATE()
            GROUP BY c.idCliente, c.razon_social, c.primer_nombre, c.primer_apellido,
                     c.tipoDocumento, c.numero_doc, c.digito_verif
            HAVING saldoPendiente > 0
            ORDER BY diasEnMora DESC
            LIMIT 10
        `, { type: db.QueryTypes.SELECT });

        const [{ totalEnMora }] = await db.query(`
            SELECT COUNT(DISTINCT idCliente) AS totalEnMora
            FROM FACTURA_CLIENTES
            WHERE estado = 'pendiente' AND fechaVencimiento IS NOT NULL AND fechaVencimiento < CURDATE()
        `, { type: db.QueryTypes.SELECT });

        const clientes = filas.map(r => ({
            idCliente:      r.idCliente,
            nombre:         r.nombreCliente.trim(),
            tipoDoc:        r.tipoDocumento,
            nroDoc:         r.numero_doc,
            digitoVerif:    r.digito_verif,
            saldoPendiente: Math.round(parseFloat(r.saldoPendiente) || 0),
            diasEnMora:     parseInt(r.diasEnMora) || 0,
            nroFacturas:    parseInt(r.nroFacturas) || 0
        }));

        return res.json({ success: true, clientes, totalEnMora: parseInt(totalEnMora) || 0 });
    } catch (e) {
        console.error('getCarteraUrgente:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    dashboard,
    dashboardSettings,
    municipiosJson,
    categoriasJson,
    adminSseConnect,
    getStockBajoGlobal,
    getStockBajoPorTienda,
    getVentasPdv30d,
    getCarteraUrgente
};
