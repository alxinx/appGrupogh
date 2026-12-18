// Cajas de las tiendas vistas desde el panel: cierres, cuadres, cajas abiertas, factura extemporánea y destrabar cuadre.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { Empleados, Usuarios, Egresos, FacturaClientes, DetallesFactura, DetallesPagosFactura, Clientes, CajaTienda, UserPermisos, Entidades } from '../../models/index.js';
import { broadcast } from '../../helpers/sseManager.js';
import { Op } from 'sequelize';
import { enviarPdfCuadre } from '../../helpers/pdfCuadreCaja.js';
import { resolverIds } from '../../middlewares/verificarPermisoEmpleado.js';
import { offsetDePagina, paginaPedida } from '../../helpers/helpers.js';

// Resuelve el rango de fechas de un cierre de caja. Retorna { caja, inicio, fin } o null.
const _getRangoCaja = async (idCajaTienda, idPuntoDeVenta) => {
    const caja = await CajaTienda.findOne({
        where: { idCajaTienda, idPuntoDeVenta },
        attributes: ['idCajaTienda', 'fechaApertura', 'fechaCierre', 'ventasTotales', 'egresosTotales', 'ventasEfectivo', 'ventasMediosElectronicos', 'estado']
    });
    if (!caja) return null;
    const inicio = caja.fechaApertura ? new Date(caja.fechaApertura) : (() => {
        const d = new Date(caja.fechaCierre);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0);
    })();
    const fin = caja.fechaCierre ? new Date(caja.fechaCierre) : new Date();
    return { caja, inicio, fin };
};

// ── CIERRE DE CAJA: renderiza el partial ─────────────────────────────────────
const storeCierresCaja = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    return res.render('./administrador/stores/views/cierresCaja', { idPuntoDeVenta });
};

// ── API: lista de cierres de caja de un PDV ──────────────────────────────────
const getCierresCajaListaJSON = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    try {
        const cierres = await CajaTienda.findAll({
            where: { idPuntoDeVenta, estado: 'cerrado' },
            attributes: ['idCajaTienda', 'fechaApertura', 'fechaCierre'],
            order: [['fechaCierre', 'DESC']],
            limit: 90
        });
        return res.json({
            success: true,
            cierres: cierres.map(c => ({
                idCajaTienda: c.idCajaTienda,
                fechaApertura: c.fechaApertura,
                fechaCierre:   c.fechaCierre
            }))
        });
    } catch (e) {
        console.error('getCierresCajaListaJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// ── API: datos de un cierre específico (stats + desglose de medios de pago) ──
const getCierreCajaDatosJSON = async (req, res) => {
    const { idPuntoDeVenta, idCajaTienda } = req.params;
    try {
        const rango = await _getRangoCaja(idCajaTienda, idPuntoDeVenta);
        if (!rango) return res.status(404).json({ success: false, mensaje: 'Caja no encontrada.' });
        const { caja, inicio, fin } = rango;

        const cajaConEmpleados = await CajaTienda.findOne({
            where: { idCajaTienda, idPuntoDeVenta },
            include: [
                { model: Empleados, as: 'empleadoApertura', attributes: ['PrimerNombre', 'PrimerApellido'] },
                { model: Empleados, as: 'empleadoCierre',   attributes: ['PrimerNombre', 'PrimerApellido'] }
            ]
        });

        const facturas = await FacturaClientes.findAll({
            where: { idPuntoDeVenta, createdAt: { [Op.between]: [inicio, fin] } },
            attributes: ['idFacturaCliente'],
            include: [{
                model: DetallesPagosFactura, as: 'pagos',
                attributes: ['metodoPago', 'valor'],
                include: [{ model: Entidades, as: 'entidad', attributes: ['nombreEntidad'] }]
            }]
        });

        const mediosMap = {};
        for (const f of facturas) {
            for (const p of f.pagos) {
                if (p.metodoPago === 'Efectivo') continue;
                const metodo  = p.metodoPago;
                const entidad = p.entidad?.nombreEntidad || metodo;
                if (!mediosMap[metodo]) mediosMap[metodo] = {};
                mediosMap[metodo][entidad] = (mediosMap[metodo][entidad] || 0) + (parseFloat(p.valor) || 0);
            }
        }
        const mediosPago = Object.entries(mediosMap).map(([metodo, ents]) => ({
            metodo,
            entidades: Object.entries(ents).map(([nombre, valor]) => ({ nombre, valor: Math.round(valor) }))
        }));

        return res.json({
            success: true,
            caja: {
                idCajaTienda:              caja.idCajaTienda,
                fechaApertura:             caja.fechaApertura,
                fechaCierre:               caja.fechaCierre,
                empleadoApertura: `${cajaConEmpleados.empleadoApertura?.PrimerNombre || ''} ${cajaConEmpleados.empleadoApertura?.PrimerApellido || ''}`.trim() || '—',
                empleadoCierre:   `${cajaConEmpleados.empleadoCierre?.PrimerNombre   || ''} ${cajaConEmpleados.empleadoCierre?.PrimerApellido   || ''}`.trim() || '—',
                ventasTotales:             Math.round(parseFloat(caja.ventasTotales)             || 0),
                egresosTotales:            Math.round(parseFloat(caja.egresosTotales)            || 0),
                ventasEfectivo:            Math.round(parseFloat(caja.ventasEfectivo)            || 0),
                ventasMediosElectronicos:  Math.round(parseFloat(caja.ventasMediosElectronicos)  || 0),
                estado: caja.estado
            },
            mediosPago
        });
    } catch (e) {
        console.error('getCierreCajaDatosJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// ── API: facturas del período de un cierre ────────────────────────────────────
const getCierreFacturasJSON = async (req, res) => {
    const { idPuntoDeVenta, idCajaTienda } = req.params;
    const { pagina = 1 } = req.query;
    try {
        const rango = await _getRangoCaja(idCajaTienda, idPuntoDeVenta);
        if (!rango) return res.status(404).json({ success: false });
        const { inicio, fin } = rango;
        const limite = parseInt(process.env.LIMIT_PER_PAGE) || 15;
        const offset = offsetDePagina(pagina, limite);

        const { count, rows } = await FacturaClientes.findAndCountAll({
            where: { idPuntoDeVenta, createdAt: { [Op.between]: [inicio, fin] } },
            include: [
                { model: Clientes,              as: 'cliente',  attributes: ['razon_social', 'primer_nombre', 'primer_apellido'], required: false },
                { model: DetallesFactura,        as: 'detalles', attributes: ['total'], required: false },
                { model: DetallesPagosFactura,   as: 'pagos',
                    attributes: ['metodoPago', 'valor'],
                    required: false,
                    include: [{ model: Entidades, as: 'entidad', attributes: ['nombreEntidad'] }]
                }
            ],
            order: [['createdAt', 'ASC'], ['idFacturaCliente', 'ASC']],
            limit: limite, offset, distinct: true
        });

        const facturas = rows.map(f => {
            const totalVenta    = f.detalles.reduce((s, d) => s + parseFloat(d.total || 0), 0);
            const cli           = f.cliente;
            const nombreCliente = f.idCliente === '0'
                ? 'Consumidor Final'
                : (cli?.razon_social || `${cli?.primer_nombre || ''} ${cli?.primer_apellido || ''}`.trim() || 'N/A');
            const metodos = [...new Set(f.pagos.map(p => p.entidad?.nombreEntidad || p.metodoPago))].join(', ');
            return {
                idFacturaCliente: f.idFacturaCliente,
                nroFactura:  `${f.prefijo || ''}${f.numeroFactura}`,
                cliente:     nombreCliente,
                hora:        f.horaEmision || '',
                total:       Math.round(totalVenta),
                metodos
            };
        });

        return res.json({
            success: true, facturas,
            totalPaginas: Math.ceil(count / limite),
            paginaActual: paginaPedida(pagina), total: count
        });
    } catch (e) {
        console.error('getCierreFacturasJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// ── API: egresos del período de un cierre ─────────────────────────────────────
const getCierreEgresosJSON = async (req, res) => {
    const { idPuntoDeVenta, idCajaTienda } = req.params;
    try {
        const rango = await _getRangoCaja(idCajaTienda, idPuntoDeVenta);
        if (!rango) return res.status(404).json({ success: false });
        const { inicio, fin } = rango;

        const egresos = await Egresos.findAll({
            where: { idPuntoDeVenta, createdAt: { [Op.between]: [inicio, fin] } },
            include: [{ model: Empleados, as: 'empleado', attributes: ['PrimerNombre', 'PrimerApellido'] }],
            order: [['createdAt', 'ASC']]
        });

        return res.json({
            success: true,
            egresos: egresos.map(e => ({
                idEgreso:    e.idEgreso,
                referencia:  e.referencia  || '—',
                descripcion: e.descripcion || '—',
                empleado:    e.empleado ? `${e.empleado.PrimerNombre} ${e.empleado.PrimerApellido}` : '—',
                tipo:        e.tipo || 'Egreso',
                valor:       Math.round(parseFloat(e.valorEgreso) || 0),
                estado:      e.estado
            }))
        });
    } catch (e) {
        console.error('getCierreEgresosJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// POST /admin/tiendas/:idPuntoDeVenta/destrabar-cuadre
//
// Suelta a mano una caja que quedó en 'auditoria'. El candado ya caduca solo, pero la
// espera es de media hora y una tienda que no puede facturar no espera media hora: esto
// es la salida inmediata para quien la está atendiendo por teléfono.
//
// No cierra la caja ni toca ninguna cifra: solo devuelve el estado a 'abierto', que es
// exactamente lo que habría hecho el navegador del operador si hubiera podido avisar.
const destrabarCuadreTienda = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    try {
        const [filas] = await CajaTienda.update(
            { estado: 'abierto', cuadreDesde: null },
            { where: { idPuntoDeVenta, estado: 'auditoria', fechaCierre: null } }
        );

        if (!filas) {
            return res.status(409).json({ success: false, mensaje: 'Esa tienda no tiene ninguna caja trabada en cuadre.' });
        }

        // Al punto de venta, para que el cristal del POS se levante sin recargar.
        try { broadcast(idPuntoDeVenta, 'caja_en_cuadre', { enCuadre: false }); } catch (_) {}

        console.warn(`[cuadre] caja de ${idPuntoDeVenta} destrabada a mano por el usuario ${req.usuario?.idUsuario}`);
        return res.json({ success: true, mensaje: 'La caja quedó liberada: la tienda ya puede facturar.' });
    } catch (e) {
        console.error('destrabarCuadreTienda:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo liberar la caja.' });
    }
}

// ── Cajas cerradas de una fecha para admin ────────────────────────────────────
const getCajasCerradasAdmin = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const { fecha } = req.query;

    try {
        const _hoy = new Date();
        const fechaFiltro = fecha || `${_hoy.getFullYear()}-${String(_hoy.getMonth()+1).padStart(2,'0')}-${String(_hoy.getDate()).padStart(2,'0')}`;

        const inicio = new Date(`${fechaFiltro}T00:00:00`);
        const fin    = new Date(`${fechaFiltro}T23:59:59`);

        const cajas = await CajaTienda.findAll({
            where: {
                idPuntoDeVenta,
                estado: 'cerrado',
                fechaApertura: { [Op.between]: [inicio, fin] }
            },
            include: [
                { model: Empleados, as: 'empleadoApertura', attributes: ['PrimerNombre', 'PrimerApellido'] },
                { model: Empleados, as: 'empleadoCierre',   attributes: ['PrimerNombre', 'PrimerApellido'] }
            ],
            order: [['fechaApertura', 'ASC']]
        });

        return res.json({
            success: true,
            cajas: cajas.map(c => ({
                idCajaTienda:    c.idCajaTienda,
                apertura:        c.fechaApertura,
                cierre:          c.fechaCierre,
                empleadoApertura: `${c.empleadoApertura?.PrimerNombre || ''} ${c.empleadoApertura?.PrimerApellido || ''}`.trim(),
                // Una caja abierta todavía no tiene quién la cierre: se muestra la raya
                // en vez de una celda vacía, que se lee como un dato que se perdió.
                empleadoCierre:   `${c.empleadoCierre?.PrimerNombre  || ''} ${c.empleadoCierre?.PrimerApellido  || ''}`.trim() || '—'
            }))
        });
    } catch (e) {
        console.error('getCajasCerradasAdmin:', e);
        return res.status(500).json({ success: false });
    }
};

// ── PDF cuadre de caja desde admin ───────────────────────────────────────────
const getAdminCuadrePDF = (req, res) =>
    enviarPdfCuadre(res, req.params.idPuntoDeVenta, req.params.idCajaTienda, 'getAdminCuadrePDF');

// ── Helper: verifica si req.usuario tiene permiso Tiendas UPDATE+CREATE ─────────
const _tienePermisoTiendas = async (req) => {
    if (req.usuario?.permisos === 'ADMIN') return true;
    const idUsuario = req.usuario?.idUsuario;
    if (!idUsuario) return false;
    const [idsE, idsC] = await Promise.all([
        resolverIds('tiendas', 'administrativo', 'EDIT'),
        resolverIds('tiendas', 'administrativo', 'CREATE')
    ]);
    if (!idsE || !idsC) return false;
    const [pE, pC] = await Promise.all([
        UserPermisos.findOne({ where: { idUsuario, idRecurso: idsE.idRecurso, idAccion: idsE.idAccion }, attributes: ['idPermiso'] }),
        UserPermisos.findOne({ where: { idUsuario, idRecurso: idsC.idRecurso, idAccion: idsC.idAccion }, attributes: ['idPermiso'] })
    ]);
    return !!(pE && pC);
};

// Verifica que un idUsuario tenga permisos administrativos sobre tiendas (ADMIN o EDIT+CREATE)
const _verificarPermisoEmpleadoAdmin = async (idUsuario) => {
    const usuario = await Usuarios.findOne({ where: { idUsuario }, attributes: ['permisos'], raw: true });
    if (!usuario) return false;
    if (usuario.permisos === 'ADMIN') return true;
    const [idsE, idsC] = await Promise.all([
        resolverIds('tiendas', 'administrativo', 'EDIT'),
        resolverIds('tiendas', 'administrativo', 'CREATE')
    ]);
    if (!idsE || !idsC) return false;
    const [pE, pC] = await Promise.all([
        UserPermisos.findOne({ where: { idUsuario, idRecurso: idsE.idRecurso, idAccion: idsE.idAccion }, attributes: ['idPermiso'] }),
        UserPermisos.findOne({ where: { idUsuario, idRecurso: idsC.idRecurso, idAccion: idsC.idAccion }, attributes: ['idPermiso'] })
    ]);
    return !!(pE && pC);
};

// ── Cajas abiertas (estado != cerrado) de una fecha para admin ───────────────
const getCajasAbiertasPorFecha = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const { fecha } = req.query;
    try {
        const _hoy = new Date();
        const fechaFiltro = fecha || `${_hoy.getFullYear()}-${String(_hoy.getMonth()+1).padStart(2,'0')}-${String(_hoy.getDate()).padStart(2,'0')}`;
        const inicio = new Date(`${fechaFiltro}T00:00:00`);
        const fin    = new Date(`${fechaFiltro}T23:59:59`);

        // Mismo umbral que dashboardStores en controller/tienda/tableroTiendaController.js
        const maxCajaHours = parseInt(process.env.MAX_CAJA_HOURS) || 0;
        const limiteCaja = new Date();
        if (maxCajaHours > 0) {
            limiteCaja.setTime(limiteCaja.getTime() - maxCajaHours * 60 * 60 * 1000);
        } else {
            limiteCaja.setHours(0, 0, 0, 0);
        }

        const [cajas, tienePermiso] = await Promise.all([
            CajaTienda.findAll({
                where: {
                    idPuntoDeVenta,
                    estado: { [Op.ne]: 'cerrado' },
                    fechaApertura: {
                        [Op.gte]: inicio,
                        [Op.lte]: fin,
                        [Op.lt]:  limiteCaja
                    }
                },
                attributes: ['idCajaTienda', 'codigo', 'fechaApertura', 'estado', 'permite_factura_extemporanea', 'cupo_facturas_extemporaneas'],
                include: [{ model: Empleados, as: 'empleadoApertura', attributes: ['PrimerNombre', 'PrimerApellido'] }],
                order: [['fechaApertura', 'ASC']]
            }),
            _tienePermisoTiendas(req)
        ]);

        return res.json({
            success: true,
            tienePermiso,
            cajas: cajas.map(c => ({
                idCajaTienda:      c.idCajaTienda,
                codigo:            c.codigo || `#${c.idCajaTienda}`,
                fechaApertura:     c.fechaApertura,
                estado:            c.estado,
                tieneExtemporanea: c.permite_factura_extemporanea,
                cupoExtemporanea:  c.cupo_facturas_extemporaneas,
                empleadoApertura:  `${c.empleadoApertura?.PrimerNombre || ''} ${c.empleadoApertura?.PrimerApellido || ''}`.trim()
            }))
        });
    } catch (e) {
        console.error('getCajasAbiertasPorFecha:', e);
        return res.status(500).json({ success: false });
    }
};

// ── Autorizar facturas extemporáneas ──────────────────────────────────────────
const autorizarFacturaExtemporanea = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const { idCajaTienda, cantidadFacturas } = req.body;
    try {
        const cantidad = parseInt(cantidadFacturas);
        if (!idCajaTienda || !cantidad || cantidad <= 0)
            return res.status(400).json({ success: false, mensaje: 'Datos inválidos.' });

        if (!(await _tienePermisoTiendas(req)))
            return res.status(403).json({ success: false, mensaje: 'Sin permiso para autorizar facturas extemporáneas.' });

        // El código ya lo validó verificarCodigoEmpleadoAdmin contra el usuario de la sesión:
        // antes se buscaba "cualquier empleado con ese código", sin límite de intentos.
        const empleado = req.empleadoVerificado;
        if (!(await _verificarPermisoEmpleadoAdmin(empleado.idUsuario)))
            return res.status(403).json({ success: false, mensaje: 'El empleado no tiene permisos administrativos sobre tiendas.' });

        const caja = await CajaTienda.findOne({
            where: { idCajaTienda, idPuntoDeVenta, estado: { [Op.ne]: 'cerrado' } }
        });
        if (!caja)
            return res.status(404).json({ success: false, mensaje: 'Caja no encontrada o ya cerrada.' });

        await caja.update({ permite_factura_extemporanea: true, cupo_facturas_extemporaneas: cantidad });

        return res.json({ success: true });
    } catch (e) {
        console.error('autorizarFacturaExtemporanea:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

export {
    storeCierresCaja,
    getCierresCajaListaJSON,
    getCierreCajaDatosJSON,
    getCierreFacturasJSON,
    getCierreEgresosJSON,
    destrabarCuadreTienda,
    getCajasCerradasAdmin,
    getAdminCuadrePDF,
    getCajasAbiertasPorFecha,
    autorizarFacturaExtemporanea
};
