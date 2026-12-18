// Ventas de la tienda: el mes día por día y el detalle de un día.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Clientes, FacturaClientes, DetallesPagosFactura, Egresos, CajaTienda } from '../../models/index.js';
import { Op } from 'sequelize';
import { METODOS_ELECTRONICOS } from '../../helpers/abonosCredito.js';
import { paginaPedida } from '../../helpers/helpers.js';

// ─── MÓDULO: VENTAS DEL MES ─────────────────────────────────────────────────

const getSalesPage = async (req, res) => {
    return res.render('./tienda/storebehivors/sales', {
        pagina: 'Mis Ventas',
        currentPath: '/storebehivors/sales'
    });
};

const _toDateStr = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Resumen de un día de la tienda. El día abierto se suma de sus facturas y egresos; uno
// ya pasado se lee de su caja. Una sola copia para "Mis ventas" (el mes) y el detalle del día.
const _resumenDiaAbierto = async (idPdv, inicio, fin) => {
    const [facturas, egresos] = await Promise.all([
        FacturaClientes.findAll({
            where: { idPuntoDeVenta: idPdv, createdAt: { [Op.between]: [inicio, fin] } },
            include: [{ model: DetallesPagosFactura, as: 'pagos', attributes: ['metodoPago', 'valor'] }]
        }),
        Egresos.findAll({
            where: { idPuntoDeVenta: idPdv, createdAt: { [Op.between]: [inicio, fin] } },
            attributes: ['valorEgreso'],
            raw: true
        })
    ]);
    let efectivo = 0, electronico = 0, credito = 0, creditoTienda = 0;
    for (const f of facturas) {
        for (const p of f.pagos) {
            const val = parseFloat(p.valor) || 0;
            if (p.metodoPago === 'Efectivo') efectivo += val;
            else if (METODOS_ELECTRONICOS.includes(p.metodoPago)) electronico += val;
            else if (p.metodoPago === 'Entidad Crediticia') credito += val;
            else if (p.metodoPago === 'Credito En Tienda') creditoTienda += val;
        }
    }
    const egrTotal = egresos.reduce((s, e) => s + (parseFloat(e.valorEgreso) || 0), 0);
    return {
        efectivo: Math.round(efectivo), electronico: Math.round(electronico),
        credito: Math.round(credito), creditoTienda: Math.round(creditoTienda), egresos: Math.round(egrTotal),
        total: Math.round(efectivo + electronico + credito + creditoTienda)
    };
};

const ATRIBUTOS_RESUMEN_CAJA = ['idCajaTienda', 'fechaApertura', 'ventasEfectivo', 'ventasMediosElectronicos', 'ventasCredito', 'ventasCreditoTienda', 'egresosTotales', 'ventasTotales', 'estado'];

const _resumenDeCaja = (caja) => ({
    efectivo:      Math.round(parseFloat(caja.ventasEfectivo)           || 0),
    electronico:   Math.round(parseFloat(caja.ventasMediosElectronicos) || 0),
    credito:       Math.round(parseFloat(caja.ventasCredito)            || 0),
    creditoTienda: Math.round(parseFloat(caja.ventasCreditoTienda)      || 0),
    egresos:       Math.round(parseFloat(caja.egresosTotales)           || 0),
    total:         Math.round(parseFloat(caja.ventasTotales)            || 0)
});

const getVentasMes = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        const now = new Date();
        const hoyStr = _toDateStr(now);

        let { fechaA, fechaB } = req.query;
        if (!fechaA) fechaA = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
        if (!fechaB) fechaB = hoyStr;

        const fechas = [];
        const cur = new Date(fechaA + 'T00:00:00');
        const endDate = new Date(fechaB + 'T00:00:00');
        while (cur <= endDate) {
            fechas.push(_toDateStr(cur));
            cur.setDate(cur.getDate() + 1);
        }
        fechas.reverse();

        // Las cajas del rango en una sola consulta (§7), una por día: la primera que se abrió.
        const cajas = await CajaTienda.findAll({
            where: {
                idPuntoDeVenta: idPdv,
                fechaApertura: { [Op.between]: [new Date(fechaA + 'T00:00:00'), new Date(fechaB + 'T23:59:59')] }
            },
            attributes: ATRIBUTOS_RESUMEN_CAJA,
            order: [['fechaApertura', 'ASC']],
            raw: true
        });
        const cajaPorDia = new Map();
        for (const c of cajas) {
            const dia = _toDateStr(new Date(c.fechaApertura));
            if (!cajaPorDia.has(dia)) cajaPorDia.set(dia, c);
        }

        const resultado = [];
        for (const fecha of fechas) {
            if (fecha === hoyStr) {
                const resumen = await _resumenDiaAbierto(idPdv, new Date(fecha + 'T00:00:00'), new Date(fecha + 'T23:59:59'));
                resultado.push({ fecha, esHoy: true, estadoCaja: 'abierto', ...resumen });
            } else {
                const caja = cajaPorDia.get(fecha);
                if (caja) resultado.push({ fecha, esHoy: false, estadoCaja: caja.estado, ..._resumenDeCaja(caja) });
            }
        }

        return res.json({ success: true, ventas: resultado, hoy: hoyStr });
    } catch (e) {
        console.error('getVentasMes:', e);
        return res.status(500).json({ success: false });
    }
};

const getDetalleDia = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const now    = new Date();
    const hoyStr = _toDateStr(now);
    const fecha  = req.query.fecha || hoyStr;
    const esHoy  = fecha === hoyStr;
    const page   = paginaPedida(req.query.page);
    const LIMIT  = 10;
    const offset = (page - 1) * LIMIT;

    try {
        const inicio = new Date(fecha + 'T00:00:00');
        const fin    = new Date(fecha + 'T23:59:59');

        let resumen = { efectivo: 0, electronico: 0, credito: 0, egresos: 0, total: 0 };
        let idCajaTiendaResult = null;

        if (esHoy) {
            resumen = await _resumenDiaAbierto(idPdv, inicio, fin);
        } else {
            const caja = await CajaTienda.findOne({
                where: { idPuntoDeVenta: idPdv, fechaApertura: { [Op.between]: [inicio, fin] } },
                attributes: ATRIBUTOS_RESUMEN_CAJA,
                order: [['fechaApertura', 'ASC']],
                raw: true
            });
            if (caja) {
                idCajaTiendaResult = caja.estado === 'cerrado' ? caja.idCajaTienda : null;
                resumen = _resumenDeCaja(caja);
            }
        }

        const whereFactura = esHoy
            ? { idPuntoDeVenta: idPdv, createdAt: { [Op.between]: [inicio, fin] } }
            : { idPuntoDeVenta: idPdv, fechaEmision: fecha };

        const { count, rows } = await FacturaClientes.findAndCountAll({
            where: whereFactura,
            include: [
                { model: Clientes, as: 'cliente', attributes: ['primer_nombre', 'primer_apellido', 'razon_social', 'tipo_persona'] },
                { model: DetallesPagosFactura, as: 'pagos', attributes: ['valor', 'metodoPago'] }
            ],
            order: [['createdAt', 'DESC'], ['idFacturaCliente', 'ASC']],
            limit: LIMIT,
            offset
        });

        const facturas = rows.map(f => {
            const totalFact = f.pagos.reduce((s, p) => s + (parseFloat(p.valor) || 0), 0);
            const c = f.cliente;
            const nombre = c?.tipo_persona === 'J'
                ? (c?.razon_social || 'Sin nombre')
                : (`${c?.primer_nombre || ''} ${c?.primer_apellido || ''}`).trim() || 'Consumidor Final';
            return {
                idFacturaCliente: f.idFacturaCliente,
                nroFactura: `${f.prefijo || ''}${f.numeroFactura || ''}`,
                cliente: nombre,
                total: Math.round(totalFact)
            };
        });

        return res.json({
            success: true, fecha, esHoy, resumen, facturas,
            totalFacturas: count, page,
            totalPages: Math.ceil(count / LIMIT),
            idCajaTienda: idCajaTiendaResult
        });
    } catch (e) {
        console.error('getDetalleDia:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    getSalesPage,
    getVentasMes,
    getDetalleDia
};
