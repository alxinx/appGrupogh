// Estadísticas de la ficha de un producto: stock, ventas, días de inventario.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { Stock, FacturaClientes, DetallesFactura } from '../../models/index.js';
import { Op, fn, col } from 'sequelize';

const stockTotalProducto = async (req, res) => {
    const { idProducto } = req.params;
    try {
        const total = await Stock.sum('cantidadExistente', { where: { idProducto } });
        return res.json({ stockTotal: total || 0 });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ stockTotal: 0 });
    }
}

const unidadesVendidasProducto = async (req, res) => {
    const { idProducto } = req.params;
    try {
        const ahora   = new Date();
        const hace30  = new Date(ahora); hace30.setDate(ahora.getDate() - 30);
        const hace60  = new Date(ahora); hace60.setDate(ahora.getDate() - 60);

        const sumar = async (desde, hasta) => {
            const filas = await DetallesFactura.findAll({
                attributes: [[fn('SUM', col('DETALLES_FACTURA.cantidad')), 'total']],
                where: { idProducto },
                include: [{
                    model: FacturaClientes,
                    as: 'factura',
                    attributes: [],
                    where: { fechaEmision: { [Op.between]: [desde, hasta] } },
                    required: true
                }],
                raw: true
            });
            return parseInt(filas[0]?.total) || 0;
        };

        const [actual, anterior] = await Promise.all([
            sumar(hace30, ahora),
            sumar(hace60, hace30)
        ]);

        const variacion = anterior === 0
            ? (actual > 0 ? 100 : 0)
            : Math.round(((actual - anterior) / anterior) * 100);

        const tendencia = actual > anterior ? 'up' : actual < anterior ? 'down' : 'equal';

        return res.json({ success: true, actual, anterior, variacion, tendencia });
    } catch (error) {
        console.error('unidadesVendidasProducto:', error);
        return res.status(500).json({ success: false });
    }
}

const diasInventarioProducto = async (req, res) => {
    const { idProducto } = req.params;
    const DIAS = 14;

    try {
        const desde = new Date();
        desde.setDate(desde.getDate() - DIAS);

        // 1. Ponderado diario: unidades vendidas en los últimos 14 días / 14
        const filasVentas = await DetallesFactura.findAll({
            attributes: [[fn('SUM', col('DETALLES_FACTURA.cantidad')), 'total']],
            where: { idProducto },
            include: [{
                model: FacturaClientes,
                as: 'factura',
                attributes: [],
                where: { fechaEmision: { [Op.gte]: desde } },
                required: true
            }],
            raw: true
        });
        const vendidos14d    = parseInt(filasVentas[0]?.total) || 0;
        const ponderadoDiario = vendidos14d / DIAS;

        // 2. Stock actual
        const stockActual = await Stock.sum('cantidadExistente', {
            where: { idProducto, cantidadExistente: { [Op.gt]: 0 } }
        }) || 0;

        // 3. Días de inventario
        const dias = ponderadoDiario > 0
            ? Math.round(stockActual / ponderadoDiario)
            : stockActual > 0 ? 999 : 0;

        // 4. Estado
        let estado, mensaje;
        if (dias <= 10)       { estado = 'critico';    mensaje = 'URGE REPONER INVENTARIO'; }
        else if (dias <= 20)  { estado = 'alerta';     mensaje = 'Te recomiendo hacer reposición'; }
        else                  { estado = 'suficiente'; mensaje = 'Hay suficiente inventario'; }

        return res.json({ success: true, dias, estado, mensaje, stockActual, ponderadoDiario: Math.round(ponderadoDiario * 10) / 10 });
    } catch (error) {
        console.error('diasInventarioProducto:', error);
        return res.status(500).json({ success: false });
    }
}

const stockPorTiendaProducto = async (req, res) => {
    const { idProducto } = req.params;
    const UMBRAL_BAJO = 5;
    try {
        const filas = await db.query(`
            SELECT pdv.idPuntoDeVenta AS idPuntoVenta, pdv.nombreComercial AS nombre, pdv.tipo AS tipo, SUM(s.cantidadExistente) AS total
            FROM STOCKS s
            INNER JOIN PUNTO_DE_VENTA pdv ON s.idPuntoVenta = pdv.idPuntoDeVenta
            WHERE s.idProducto = :idProducto AND s.cantidadExistente > 0
            GROUP BY s.idPuntoVenta, pdv.idPuntoDeVenta, pdv.nombreComercial, pdv.tipo
            ORDER BY total DESC
        `, { replacements: { idProducto }, type: db.QueryTypes.SELECT });

        const datos = filas.map(r => ({
            idPuntoVenta: r.idPuntoVenta,
            nombre: r.nombre,
            tipo:   r.tipo,
            total:  parseInt(r.total) || 0,
            bajo:   (parseInt(r.total) || 0) <= UMBRAL_BAJO
        }));

        return res.json({ success: true, datos });
    } catch (e) {
        console.error('stockPorTiendaProducto:', e);
        return res.status(500).json({ success: false });
    }
};

const ventasHistoricoProducto = async (req, res) => {
    const { idProducto } = req.params;
    try {
        const fechaHasta = req.query.hasta ? new Date(req.query.hasta) : new Date();
        const fechaDesde = req.query.desde ? new Date(req.query.desde) : new Date(fechaHasta.getTime() - 30 * 24 * 60 * 60 * 1000);
        fechaHasta.setHours(23, 59, 59, 999);
        fechaDesde.setHours(0, 0, 0, 0);

        const datos = await db.query(`
            SELECT DATE(fc.fechaEmision) AS fecha, SUM(df.cantidad) AS unidades
            FROM DETALLES_FACTURA df
            INNER JOIN FACTURA_CLIENTES fc ON df.idFacturaCliente = fc.idFacturaCliente
            WHERE df.idProducto = :idProducto
              AND fc.fechaEmision BETWEEN :desde AND :hasta
            GROUP BY DATE(fc.fechaEmision)
            ORDER BY fecha ASC
        `, { replacements: { idProducto, desde: fechaDesde, hasta: fechaHasta }, type: db.QueryTypes.SELECT });

        return res.json({ success: true, datos: datos.map(r => ({ fecha: r.fecha, unidades: parseInt(r.unidades) || 0 })) });
    } catch (e) {
        console.error('ventasHistoricoProducto:', e);
        return res.status(500).json({ success: false });
    }
};

const ventasPorTiendaProducto = async (req, res) => {
    const { idProducto } = req.params;
    try {
        const fechaHasta = req.query.hasta ? new Date(req.query.hasta) : new Date();
        const fechaDesde = req.query.desde ? new Date(req.query.desde) : new Date(fechaHasta.getTime() - 30 * 24 * 60 * 60 * 1000);
        fechaHasta.setHours(23, 59, 59, 999);
        fechaDesde.setHours(0, 0, 0, 0);

        const filas = await db.query(`
            SELECT pdv.nombreComercial AS nombre, SUM(df.cantidad) AS unidades
            FROM DETALLES_FACTURA df
            INNER JOIN FACTURA_CLIENTES fc ON df.idFacturaCliente = fc.idFacturaCliente
            INNER JOIN PUNTO_DE_VENTA pdv ON fc.idPuntoDeVenta = pdv.idPuntoDeVenta
            WHERE df.idProducto = :idProducto
              AND fc.fechaEmision BETWEEN :desde AND :hasta
            GROUP BY fc.idPuntoDeVenta, pdv.nombreComercial
            ORDER BY unidades DESC
        `, { replacements: { idProducto, desde: fechaDesde, hasta: fechaHasta }, type: db.QueryTypes.SELECT });

        const total = filas.reduce((s, r) => s + (parseInt(r.unidades) || 0), 0);
        const tiendas = filas.map(r => ({
            nombre:   r.nombre,
            unidades: parseInt(r.unidades) || 0,
            pct:      total > 0 ? Math.round((parseInt(r.unidades) / total) * 1000) / 10 : 0
        }));

        return res.json({ success: true, tiendas, total });
    } catch (e) {
        console.error('ventasPorTiendaProducto:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    stockTotalProducto,
    unidadesVendidasProducto,
    diasInventarioProducto,
    stockPorTiendaProducto,
    ventasHistoricoProducto,
    ventasPorTiendaProducto
};
