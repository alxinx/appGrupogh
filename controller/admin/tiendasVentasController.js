// Ventas y estadísticas de las tiendas: facturación del día, stats en vivo y pagos por método.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { PuntosDeVenta, Empleados, Egresos, FacturaClientes, DetallesFactura, DetallesPagosFactura, Clientes, CajaTienda, CajasYBancos } from '../../models/index.js';
import { Sequelize, Op, fn, col } from 'sequelize';
import { calcularTransaccionesCaja, efectivoDisponibleParaTraslado } from '../../helpers/cajaTienda.js';
import { tituloLista } from '../../helpers/textoLista.js';
import { buscarAbonosPeriodo, sumarAbonosPorMetodo, ventasYPagosPeriodo, bucketPagosVacio, acumularEnBucketPagos, METODOS_PAGO } from '../../helpers/abonosCredito.js';
import { INCLUDE_PUC, etiquetaPuc } from '../../helpers/pucEgresos.js';
import { hoyRango, rangoDia } from '../../helpers/rangosFecha.js';
import { offsetDePagina, paginaPedida } from '../../helpers/helpers.js';

//
const billingToday = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    return res.render('./administrador/stores/views/listaFacturasDia', { idPuntoDeVenta });
};

const getFacturasJSON = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const { fecha, pagina = 1, exportar } = req.query;

    try {
        const _hoy = new Date();
        const fechaHoy = `${_hoy.getFullYear()}-${String(_hoy.getMonth()+1).padStart(2,'0')}-${String(_hoy.getDate()).padStart(2,'0')}`;
        const fechaFiltro = fecha || fechaHoy;
        const limite  = exportar === '1' ? 2000 : (parseInt(process.env.LIMIT_PER_PAGE) || 15);
        const offset  = exportar === '1' ? 0 : offsetDePagina(pagina, limite);

        const { count, rows } = await FacturaClientes.findAndCountAll({
            where: { idPuntoDeVenta, fechaEmision: fechaFiltro },
            include: [
                {
                    model: Clientes, as: 'cliente',
                    attributes: ['razon_social', 'primer_nombre', 'primer_apellido', 'tipoDocumento', 'numero_doc'],
                    required: false
                },
                {
                    model: Empleados, as: 'vendedor',
                    attributes: ['PrimerNombre', 'PrimerApellido', 'codigoEmpleado'],
                    required: false
                },
                {
                    model: DetallesFactura, as: 'detalles',
                    attributes: ['cantidad', 'total'],
                    required: false
                },
                {
                    model: DetallesPagosFactura, as: 'pagos',
                    attributes: ['metodoPago'],
                    required: false
                }
            ],
            order: [['createdAt', 'DESC'], ['idFacturaCliente', 'ASC']],
            limit: limite,
            offset,
            distinct: true
        });

        const facturasMapped = rows.map(f => {
            const totalVenta   = f.detalles.reduce((s, d) => s + parseFloat(d.total || 0), 0);
            const nroItems     = f.detalles.reduce((s, d) => s + parseInt(d.cantidad || 0), 0);
            const metodos      = [...new Set(f.pagos.map(p => p.metodoPago))].join(', ');
            const cli          = f.cliente;
            const nombreCliente = f.idCliente === '0'
                ? 'Consumidor Final'
                : (cli?.razon_social || `${cli?.primer_nombre || ''} ${cli?.primer_apellido || ''}`.trim() || 'N/A');
            const docCliente   = cli ? `${cli.tipoDocumento || ''} ${cli.numero_doc || ''}`.trim() : '';
            const vendedor     = f.vendedor
                ? `${f.vendedor.PrimerNombre} ${f.vendedor.PrimerApellido}`
                : 'N/A';
            return {
                idFacturaCliente: f.idFacturaCliente,
                nroFactura:  `${f.prefijo || ''}${f.numeroFactura}`,
                cliente:     nombreCliente,
                docCliente,
                fechaEmision: f.fechaEmision,
                horaEmision:  f.horaEmision || '',
                total:        totalVenta,
                metodos,
                nroItems,
                vendedor
            };
        });

        return res.json({
            success: true,
            facturas: facturasMapped,
            totalPaginas: exportar === '1' ? 1 : Math.ceil(count / limite),
            paginaActual: paginaPedida(pagina),
            total: count
        });
    } catch (e) {
        console.error('getFacturasJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── STATS DETALLE TIENDA HOY ─────────────────────────────────────────────────
// Lo que salió del cajón en un día, separado en gasto y traslado: un traslado no es plata
// gastada, es plata que cambió de lugar, y sumarlos en un solo número sin desglose
// esconde esa diferencia (ver EGRESOS.tipo).
const _egresosDelDia = async (idPuntoDeVenta, { inicio, fin }) => {
    const filas = await Egresos.findAll({
        where: { idPuntoDeVenta, createdAt: { [Op.between]: [inicio, fin] } },
        attributes: ['tipo', [fn('SUM', col('valorEgreso')), 'total'], [fn('COUNT', col('idEgreso')), 'cantidad']],
        group: ['tipo'],
        raw: true
    });
    const por = Object.fromEntries(filas.map((f) => [f.tipo, f]));
    const egresos   = parseFloat(por.Egreso?.total)   || 0;
    const traslados = parseFloat(por.Traslado?.total) || 0;
    return {
        total: egresos + traslados,
        egresos,
        traslados,
        cantidad: (parseInt(por.Egreso?.cantidad) || 0) + (parseInt(por.Traslado?.cantidad) || 0)
    };
};

// Efectivo de venta que hay (o hubo) en el cajón, SIN la base: lo recaudado en efectivo
// menos lo que salió en efectivo. Es el mismo número que la tienda ve como tope para
// transferir, porque sale de las mismas funciones del cuadre (helpers/cajaTienda.js).
//
//   · hoy con la caja abierta → lo que hay ahora en el cajón ('abierta')
//   · un día con caja ya cerrada → lo que había al cerrar cada turno de ese día, sumado
//     ('cerrada'): es lo que el operador entregó
//   · sin caja ese día → 'sin-caja'
//
// Se llama una vez por día consultado, con una o dos cajas: el Promise.all no crece con
// ningún listado.
const _efectivoDelDia = async (idPuntoDeVenta, { inicio, fin, esHoy }) => {
    if (esHoy) {
        const vivo = await efectivoDisponibleParaTraslado(idPuntoDeVenta);
        if (vivo.hayCaja) {
            return { estado: 'abierta', recaudado: vivo.recaudado, salidas: vivo.egresosEfectivo, disponible: vivo.disponible };
        }
    }

    const cajas = await CajaTienda.findAll({
        where: { idPuntoDeVenta, fechaApertura: { [Op.between]: [inicio, fin] }, fechaCierre: { [Op.ne]: null } },
        attributes: ['fechaApertura', 'fechaCierre'],
        order: [['fechaApertura', 'ASC']],
        raw: true
    });
    if (!cajas.length) return { estado: 'sin-caja', recaudado: 0, salidas: 0, disponible: 0 };

    // 'liquidada': al cerrar la caja, lo del turno queda liquidado (mismo criterio que el
    // PDF del cuadre de una caja cerrada).
    const turnos = await Promise.all(cajas.map((c) =>
        calcularTransaccionesCaja(idPuntoDeVenta, new Date(c.fechaApertura), new Date(c.fechaCierre), 'liquidada')));
    const recaudado = turnos.reduce((s, t) => s + t.sEfectivo, 0);
    const salidas   = turnos.reduce((s, t) => s + t.sEgresosEfectivo, 0);
    return { estado: 'cerrada', recaudado, salidas, disponible: Math.max(0, recaudado - salidas) };
};

// GET /admin/api/tiendas/:idPuntoDeVenta/stats-hoy-detalle?fecha=YYYY-MM-DD
// Las tarjetas de la ficha de la tienda para un día (hoy si no se pide ninguno). Las
// claves `ventasHoy` y `pagos` se conservan: son las mismas que trae el evento SSE
// `store_stats_detail`, y el navegador las pinta con la misma función.
const getTiendaStatsHoyDetalle = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const rango = rangoDia(req.query.fecha);
    if (!rango) return res.status(422).json({ success: false, mensaje: 'Fecha inválida.' });
    try {
        const [{ ventas, pagos }, egresosDia, efectivo] = await Promise.all([
            ventasYPagosPeriodo({ idPuntoDeVenta, desde: rango.inicio, hasta: rango.fin }),
            _egresosDelDia(idPuntoDeVenta, rango),
            _efectivoDelDia(idPuntoDeVenta, rango)
        ]);
        return res.json({ success: true, esHoy: rango.esHoy, ventasHoy: ventas, pagos, egresosDia, efectivo });
    } catch (e) {
        console.error('getTiendaStatsHoyDetalle:', e);
        return res.status(500).json({ success: false });
    }
};

// GET /admin/api/tiendas/:idPuntoDeVenta/egresos-dia?fecha=YYYY-MM-DD
// El detalle detrás de la tarjeta "Egresos y Traslados". Tope de filas: es el día de una
// sola tienda, pero ningún listado se trae sin límite (CLAUDE.md §11).
const EGRESOS_DIA_MAX = 500;

const getEgresosDiaTienda = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const rango = rangoDia(req.query.fecha);
    if (!rango) return res.status(422).json({ success: false, mensaje: 'Fecha inválida.' });
    try {
        const filas = await Egresos.findAll({
            where: { idPuntoDeVenta, createdAt: { [Op.between]: [rango.inicio, rango.fin] } },
            attributes: ['idEgreso', 'createdAt', 'tipo', 'descripcion', 'referencia', 'valorEgreso', 'metodoPago'],
            include: [
                { model: Empleados,    as: 'empleado',         attributes: ['PrimerNombre', 'PrimerApellido'], required: false },
                { model: CajasYBancos, as: 'cajaBancoDestino', attributes: ['nombreCajaBanco'],                required: false },
                INCLUDE_PUC
            ],
            order: [['createdAt', 'ASC'], ['idEgreso', 'ASC']],
            limit: EGRESOS_DIA_MAX
        });
        const movimientos = filas.map((e) => ({
            hora:        new Date(e.createdAt).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
            tipo:        e.tipo,
            descripcion: e.descripcion ? tituloLista(e.descripcion) : '—',
            referencia:  e.referencia || '—',
            valor:       parseFloat(e.valorEgreso) || 0,
            detalle:     e.tipo === 'Traslado'
                ? (e.cajaBancoDestino ? `→ ${tituloLista(e.cajaBancoDestino.nombreCajaBanco)}` : 'Traslado')
                : (etiquetaPuc(e.pucEgreso) || 'Sin cuenta PUC'),
            responsable: e.empleado ? tituloLista(`${e.empleado.PrimerNombre} ${e.empleado.PrimerApellido}`) : '—'
        }));
        return res.json({ success: true, movimientos, total: movimientos.reduce((s, m) => s + m.valor, 0) });
    } catch (e) {
        console.error('getEgresosDiaTienda:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── PAGOS HOY POR MÉTODO ─────────────────────────────────────────────────────
const getPagosHoyPorMetodo = async (req, res) => {
    const { idPuntoDeVenta, metodoPago } = req.params;
    const metodo = decodeURIComponent(metodoPago);
    if (!METODOS_PAGO.includes(metodo)) return res.status(400).json({ success: false, mensaje: 'Método inválido' });

    // El día de las tarjetas: el detalle tiene que mostrar el mismo que la tarjeta en la
    // que se hizo clic.
    const rango = rangoDia(req.query.fecha);
    if (!rango) return res.status(422).json({ success: false, mensaje: 'Fecha inválida.' });

    try {
        const facturasHoy = await FacturaClientes.findAll({
            attributes: ['idFacturaCliente', 'prefijo', 'numeroFactura', 'horaEmision'],
            where: { idPuntoDeVenta, createdAt: { [Op.between]: [rango.inicio, rango.fin] } },
            raw: true
        });

        let movimientos = [];
        if (facturasHoy.length) {
            const ids = facturasHoy.map(f => f.idFacturaCliente);
            const facturaMap = Object.fromEntries(facturasHoy.map(f => [f.idFacturaCliente, f]));

            const pagos = await DetallesPagosFactura.findAll({
                attributes: ['idFacturaCliente', 'valor', 'nroReferencia'],
                where: { idFacturaCliente: { [Op.in]: ids }, metodoPago: metodo },
                order: [['create_at', 'ASC']],
                raw: true
            });

            movimientos = pagos.map(p => {
                const f = facturaMap[p.idFacturaCliente] || {};
                return {
                    nroFactura: `${f.prefijo || ''}${f.numeroFactura || '—'}`,
                    hora: f.horaEmision || '—',
                    valor: parseFloat(p.valor),
                    referencia: p.nroReferencia || '—'
                };
            });
        }

        // Abonos a crédito de cliente recibidos hoy por este método (helpers/
        // abonosCredito.js) — la factura que pagan no tiene por qué ser de hoy, así que no
        // se puede depender de `facturasHoy` para encontrarlos (antes de esto, un abono
        // desaparecía por completo de este desglose; con solo un abono y ninguna factura
        // nueva, la función ni siquiera llegaba a buscarlos: cortaba con movimientos: []
        // apenas facturasHoy salía vacío).
        const abonosHoy = await buscarAbonosPeriodo({ idPuntoDeVenta, metodoPago: metodo, desde: rango.inicio, hasta: rango.fin });
        for (const a of abonosHoy) {
            movimientos.push({
                nroFactura: `${a.factura?.prefijo || ''}${a.factura?.numeroFactura || '—'} (Abono)`,
                hora: new Date(a.createdAt).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
                valor: parseFloat(a.valorAbono),
                referencia: a.nroReferencia || '—'
            });
        }

        const total = movimientos.reduce((s, m) => s + m.valor, 0);
        return res.json({ success: true, movimientos, total });
    } catch (e) {
        console.error('getPagosHoyPorMetodo:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── STATS TIENDAS HOY ────────────────────────────────────────────────────────
const getTiendasStatsHoy = async (req, res) => {
    try {
        const { inicio: hoy } = hoyRango();

        const [facturasHoy, egresosRows] = await Promise.all([
            FacturaClientes.findAll({
                attributes: ['idPuntoDeVenta', 'idFacturaCliente'],
                where: { createdAt: { [Op.gte]: hoy } },
                raw: true
            }),
            Egresos.findAll({
                attributes: ['idPuntoDeVenta', [fn('SUM', col('valorEgreso')), 'totalEgresos']],
                where: { createdAt: { [Op.gte]: hoy } },
                group: ['idPuntoDeVenta'],
                raw: true
            })
        ]);

        // Agrupar ventas por PDV usando DetallesFactura
        const ventaMap = {};
        if (facturasHoy.length) {
            const factIds = facturasHoy.map(f => f.idFacturaCliente);
            const detallesRows = await DetallesFactura.findAll({
                attributes: ['idFacturaCliente', [fn('SUM', col('total')), 'suma']],
                where: { idFacturaCliente: { [Op.in]: factIds } },
                group: ['idFacturaCliente'],
                raw: true
            });
            const pdvMap = Object.fromEntries(facturasHoy.map(f => [f.idFacturaCliente, f.idPuntoDeVenta]));
            for (const row of detallesRows) {
                const pdv = pdvMap[row.idFacturaCliente];
                ventaMap[pdv] = (ventaMap[pdv] || 0) + parseFloat(row.suma || 0);
            }
        }

        const egresoMap = Object.fromEntries(egresosRows.map(r => [r.idPuntoDeVenta, parseFloat(r.totalEgresos || 0)]));

        const pdvs = await PuntosDeVenta.findAll({ attributes: ['idPuntoDeVenta'], raw: true });
        const stats = pdvs.map(p => ({
            idPuntoDeVenta: p.idPuntoDeVenta,
            ventasHoy: ventaMap[p.idPuntoDeVenta] || 0,
            egresosHoy: egresoMap[p.idPuntoDeVenta] || 0
        }));

        const ventasGlobalesHoy = Math.round(Object.values(ventaMap).reduce((a, b) => a + b, 0));

        // Ticket promedio hoy
        const totalFacturasHoy   = facturasHoy.length;
        const ticketPromedioHoy  = totalFacturasHoy > 0 ? Math.round(ventasGlobalesHoy / totalFacturasHoy) : 0;

        // Mismo día hace 7 días
        const hace7dias    = new Date(); hace7dias.setDate(hace7dias.getDate() - 7); hace7dias.setHours(0, 0, 0, 0);
        const hace7diasFin = new Date(hace7dias); hace7diasFin.setHours(23, 59, 59, 999);

        const facturasHace7dias = await FacturaClientes.findAll({
            attributes: ['idFacturaCliente'],
            where: { createdAt: { [Op.between]: [hace7dias, hace7diasFin] } },
            raw: true
        });

        let ticketPromedioAnterior = 0;
        if (facturasHace7dias.length) {
            const factIds7   = facturasHace7dias.map(f => f.idFacturaCliente);
            const detalles7  = await DetallesFactura.findAll({
                attributes: [[fn('SUM', col('total')), 'suma']],
                where: { idFacturaCliente: { [Op.in]: factIds7 } },
                raw: true
            });
            const total7 = parseFloat(detalles7[0]?.suma || 0);
            ticketPromedioAnterior = facturasHace7dias.length > 0 ? Math.round(total7 / facturasHace7dias.length) : 0;
        }

        const ticketPct = ticketPromedioAnterior > 0
            ? Math.round(((ticketPromedioHoy - ticketPromedioAnterior) / ticketPromedioAnterior) * 100)
            : null;

        // Ventas del mes actual por día
        const inicioMes = new Date(); inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);
        const diasTranscurridos = new Date().getDate();

        const ventasPorDia = await db.query(`
            SELECT DATE(fc.createdAt) AS dia, SUM(df.total) AS suma
            FROM FACTURA_CLIENTES fc
            INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
            WHERE fc.createdAt >= :inicioMes
            GROUP BY DATE(fc.createdAt)
            ORDER BY dia ASC
        `, { replacements: { inicioMes }, type: Sequelize.QueryTypes.SELECT });

        const ventasMes = Math.round(ventasPorDia.reduce((a, r) => a + parseFloat(r.suma || 0), 0));

        // Últimos 7 días (con días sin ventas = 0)
        const hoyDate = new Date();
        const ultimos7 = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date(hoyDate);
            d.setDate(d.getDate() - i);
            const key = d.toISOString().slice(0, 10);
            const found = ventasPorDia.find(r => {
                const diaStr = r.dia instanceof Date ? r.dia.toISOString().slice(0, 10) : String(r.dia).slice(0, 10);
                return diaStr === key;
            });
            ultimos7.push(found ? Math.round(parseFloat(found.suma)) : 0);
        }

        // Totales globales por método de pago (helpers/abonosCredito.js
        // `bucketPagosVacio`/`acumularEnBucketPagos` — mismo bucket que usa el broadcast SSE
        // de controller/tienda/posController.js `procesarFactura`, antes cada uno con su propio switch).
        // `facturasHoy` se reusa de la consulta de arriba en vez de volver a pedirla.
        let pagosGlobales = bucketPagosVacio();
        if (facturasHoy.length) {
            const factIds = facturasHoy.map(f => f.idFacturaCliente);
            const pagosRows = await DetallesPagosFactura.findAll({
                attributes: ['metodoPago', [fn('SUM', col('valor')), 'total']],
                where: { idFacturaCliente: { [Op.in]: factIds } },
                group: ['metodoPago'],
                raw: true
            });
            for (const r of pagosRows) acumularEnBucketPagos(pagosGlobales, r.metodoPago, parseFloat(r.total || 0));
        }

        // Abonos a crédito de cliente recibidos hoy, en cualquier tienda — sin
        // idPuntoDeVenta acá porque este widget es global, no de una sola sede.
        const totalesAbonoHoy = sumarAbonosPorMetodo(await buscarAbonosPeriodo({ desde: hoy }));
        for (const [metodo, total] of Object.entries(totalesAbonoHoy)) acumularEnBucketPagos(pagosGlobales, metodo, total);

        return res.json({ success: true, stats, ventasGlobalesHoy, pagosGlobales, ticketPromedio: ticketPromedioHoy, ticketPct, ventasMes, diasTranscurridos, ultimos7 });
    } catch (e) {
        console.error('getTiendasStatsHoy:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    billingToday,
    getFacturasJSON,
    getTiendaStatsHoyDetalle,
    getEgresosDiaTienda,
    getPagosHoyPorMetodo,
    getTiendasStatsHoy
};
