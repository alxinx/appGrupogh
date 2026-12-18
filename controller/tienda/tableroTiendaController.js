// Inicio de la tienda: tablero, canal en vivo y validación del código de un empleado de la tienda.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Traslados, Empleados, Clientes, Departamentos, CajaTienda, UserPermisos, PedidosWeb } from '../../models/index.js';
import { Op } from 'sequelize';
import { addClient, removeClient, sendEvent } from '../../helpers/sseManager.js';
import { resolverIds } from '../../middlewares/verificarPermisoEmpleado.js';
import { EMPLEADO_AUTORIZA } from '../../helpers/empleados.js';
import { ESTADOS_CAJA_VIVA } from '../../helpers/cajaTienda.js';
import { resumenPedidoWebPos } from '../../helpers/pedidosWebTienda.js';

const dashboardStores = async (req, res) => {
    const idPuntoDeVenta = req.idPuntoDeVenta;

    const maxCajaHours = parseInt(process.env.MAX_CAJA_HOURS) || 0;
    const limiteCaja = new Date();
    if (maxCajaHours > 0) {
        limiteCaja.setTime(limiteCaja.getTime() - maxCajaHours * 60 * 60 * 1000);
    } else {
        limiteCaja.setHours(0, 0, 0, 0);
    }

    const [trasladosPendientes, departamentos, clienteRaw, cajaDelDiaAnterior, pedidosWebPendientes] = await Promise.all([
        idPuntoDeVenta
            ? Traslados.count({ where: { idDestino: idPuntoDeVenta, estado: 'EN_TRANSITO' } })
            : 0,
        Departamentos.findAll({ attributes: ['id', 'nombre'], order: [['nombre', 'ASC']], raw: true }),
        Clientes.findOne({ where: { idCliente: '0' }, raw: true }).catch(() => null),
        idPuntoDeVenta
            ? CajaTienda.findOne({
                where: {
                    idPuntoDeVenta,
                    // También 'auditoria': una caja que quedó a medio cuadrar de ayer
                    // sigue siendo una caja vencida sin cerrar. Con solo 'abierto', el
                    // menú no la encontraba y en vez de "Cerrar Caja Anterior" ofrecía
                    // "Apertura de Caja" — sobre una caja que sí existe y que el sistema
                    // no dejaría abrir de nuevo.
                    estado: { [Op.in]: ESTADOS_CAJA_VIVA },
                    fechaCierre: null,
                    permite_factura_extemporanea: false,
                    fechaApertura: { [Op.lt]: limiteCaja }
                },
                attributes: ['idCajaTienda', 'fechaApertura'],
                raw: true
              })
            : null,
        idPuntoDeVenta
            ? PedidosWeb.findAll({
                where: { idTiendaFacturacion: idPuntoDeVenta, estado: 'trasladado', idFacturaCliente: null },
                attributes: ['idPedido', 'numeroPedido', 'nombreCliente', 'apellidoCliente', 'total', 'metodoPago', 'tipoEntrega'],
                order: [['createdAt', 'ASC']],
                raw: true
              })
            : []
    ]);

    const clienteGenerico = clienteRaw || {
        idCliente: '0',
        primer_nombre: 'Cliente',
        primer_apellido: 'Genérico',
        tipoDocumento: 'CC',
        numero_doc: '0000000000'
    };

    return res.render('./tienda/layout', {
        pagina: `Panel principal de ${req.usuario.nombreUsuario}`,
        currentPath: req.path,
        trasladosPendientes,
        wholesaleMin: parseInt(process.env.WHOLESALE_PRICE_MIN_PRODUCT) || 6,
        ivaPercent: parseFloat(process.env.IVA) || 0,
        departamentos,
        clienteGenerico,
        cajaMenorDefault: parseFloat(process.env.PETTY_CASH_FOUND) || 0,
        cajaDelDiaAnterior: cajaDelDiaAnterior || null,
        pedidosWebPendientes: pedidosWebPendientes.map(resumenPedidoWebPos)
    });
};

// ─── SSE ────────────────────────────────────────────────────────────────────

const sseConnect = async (req, res) => {
    const idPdv     = req.idPuntoDeVenta;
    const idUsuario = req.usuario?.idUsuario;
    if (!idPdv) return res.status(403).end();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    addClient(idPdv, res);
    if (idUsuario) addClient(idUsuario, res); // canal de permisos por usuario

    // Estado inicial
    await _enviarEstado(idPdv, res);

    // Heartbeat cada 25s para mantener viva la conexión
    const hb = setInterval(() => res.write(': ping\n\n'), 25000);

    req.on('close', () => {
        clearInterval(hb);
        removeClient(idPdv, res);
        if (idUsuario) removeClient(idUsuario, res);
    });
};

const _enviarEstado = async (idPdv, res) => {
    try {
        const pendientes = await Traslados.count({
            where: { idDestino: idPdv, estado: { [Op.in]: ['EN_TRANSITO', 'PENDIENTE'] } }
        });
        const controversias = await Traslados.count({
            where: { idOrigen: idPdv, estado: 'EN_CONTROVERSIA' }
        });
        sendEvent(res, 'state', { pendientes, controversias });
    } catch (_) {}
};

// accion (query, opcional): si se pasa, además de pertenecer a la tienda exige que el
// empleado tenga permiso ('Caja y ventas'/'vendedor'/accion) — usado por apertura
// (CREATE) y cierre (EDIT) de caja para dar feedback en vivo antes de enviar el form.
const validarEmpleadoTienda = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });
    const { codigo } = req.params;
    const { accion } = req.query;
    try {
        const empleado = await Empleados.findOne({
            where: { codigoEmpleado: codigo.trim().toUpperCase(), idPuntoDeVenta: idPdv, ...EMPLEADO_AUTORIZA },
            attributes: ['idEmpleado', 'idUsuario', 'PrimerNombre', 'PrimerApellido']
        });
        if (!empleado) return res.json({ success: false, mensaje: 'El empleado no pertenece a esta tienda.' });

        if (accion) {
            if (!empleado.idUsuario)
                return res.json({ success: false, mensaje: 'El empleado no tiene acceso al sistema.' });

            const ids = await resolverIds('Caja y ventas', 'vendedor', accion);
            if (!ids) return res.status(500).json({ success: false, mensaje: 'Configuración de permisos inválida.' });

            const permiso = await UserPermisos.findOne({
                where: { idUsuario: empleado.idUsuario, idRecurso: ids.idRecurso, idAccion: ids.idAccion },
                attributes: ['idPermiso']
            });
            if (!permiso) return res.json({ success: false, mensaje: 'El empleado no tiene permiso para esta acción.' });
        }

        return res.json({
            success: true,
            idEmpleado: empleado.idEmpleado,
            nombre: `${empleado.PrimerNombre} ${empleado.PrimerApellido}`
        });
    } catch (e) {
        console.error('validarEmpleadoTienda:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    dashboardStores,
    sseConnect,
    validarEmpleadoTienda
};
