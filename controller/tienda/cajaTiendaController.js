// Caja de la tienda: abrir, cuadrar, cerrar y el PDF del cuadre.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Empleados, FacturaClientes, Egresos, CajaTienda, CajasYBancos, TrasladoEfectivo } from '../../models/index.js';
import { Op } from 'sequelize';
import { listarSubcuentasPuc } from '../../helpers/pucEgresos.js';
import db from '../../config/bd.js';
import { broadcast } from '../../helpers/sseManager.js';
import { tituloLista } from '../../helpers/textoLista.js';
import { wherePendienteAceptar } from '../../helpers/trasladosPendientes.js';
import { ESTADOS_CAJA_VIVA, avisarEstadoCuadre, buscarCajaAbierta, calcularTransaccionesCaja, efectivoDisponibleParaTraslado, liberarCuadreSiVencio, prefijoTienda } from '../../helpers/cajaTienda.js';
import { enviarPdfCuadre } from '../../helpers/pdfCuadreCaja.js';

// Código único y correlativo por tienda: PREFIJO-000001
const _generarCodigoCaja = async (idPuntoDeVenta, nombreComercial) => {
    const prefijo = prefijoTienda(nombreComercial);
    const ultimo = await CajaTienda.findOne({
        where: { idPuntoDeVenta, codigo: { [Op.like]: `${prefijo}-%` } },
        order: [['createdAt', 'DESC']]
    });
    const nro = ultimo ? parseInt(ultimo.codigo.split('-')[1], 10) + 1 : 1;
    return `${prefijo}-${String(nro).padStart(6, '0')}`;
};

// GET /store/storebehivors/expenses/efectivo-disponible
const getEfectivoDisponible = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta.' });
    try {
        return res.json({ success: true, ...(await efectivoDisponibleParaTraslado(idPdv)) });
    } catch (e) {
        console.error('getEfectivoDisponible:', e);
        return res.status(500).json({ success: false });
    }
};

const cuadrarCajaPage = async (req, res) => {
    return res.render('./tienda/storebehivors/cuadrarCaja', {
        pagina: 'Cuadre de Caja',
        currentPath: '/storebehivors/',
        // Para el egreso olvidado, que pasa por el mismo endpoint que el formulario de
        // egresos y exige la misma cuenta PUC.
        gruposPuc: await listarSubcuentasPuc()
    });
};

const getCuadreCajaDatos = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta.' });

    try {
        const caja = await buscarCajaAbierta(idPdv, [
            { model: Empleados, as: 'empleadoApertura', attributes: ['idEmpleado', 'PrimerNombre', 'PrimerApellido'] }
        ]);
        if (!caja) return res.status(400).json({ success: false, mensaje: 'No hay caja abierta.' });

        const { sEfectivo, sMedios, sCredito, sCreditoTienda, sEgresos, sEgresosEfectivo, sEgresosElectronicos,
                sVentas, txEfectivo, txElectronicos, txCredito, txCreditoTienda, txEgresos } =
            await calcularTransaccionesCaja(idPdv, new Date(caja.fechaApertura), new Date());

        return res.json({
            success: true,
            caja: {
                idCajaTienda:     caja.idCajaTienda,
                cajaMenor:        Math.round(parseFloat(caja.cajaMenor) || 0),
                empleadoApertura: `${caja.empleadoApertura?.PrimerNombre || ''} ${caja.empleadoApertura?.PrimerApellido || ''}`.trim()
            },
            totales: {
                ventas: sVentas, egresos: sEgresos, efectivo: sEfectivo,
                mediosElectronicos: sMedios, credito: sCredito, creditoTienda: sCreditoTienda,
                egresosEfectivo: sEgresosEfectivo, egresosElectronicos: sEgresosElectronicos,
                // Lo que debería estar físicamente en el cajón. Antes esta cuenta la hacía
                // el vendedor de cabeza; ahora sale del mismo lugar que todo lo demás.
                efectivoEsperado: Math.round(parseFloat(caja.cajaMenor) || 0) + sEfectivo - sEgresosEfectivo,
                // Lo que la tienda entrega al cerrar. Es lo del cajón MENOS la base: la
                // caja menor no se entrega, se queda para que el turno siguiente pueda dar
                // cambio. Son dos números distintos y confundirlos hace entregar de más o
                // de menos, así que los dos salen calculados de acá y no de la cabeza de
                // nadie.
                // Nunca negativo: si del cajón salió más de lo que entró por ventas, no hay
                // nada que entregar y el faltante es de la base, que se informa aparte.
                totalAEntregar: Math.max(0, sEfectivo - sEgresosEfectivo),
                baseCorta:      Math.max(0, sEgresosEfectivo - sEfectivo)
            },
            txEfectivo,
            txElectronicos,
            txCredito,
            txCreditoTienda,
            txEgresos
        });
    } catch (e) {
        console.error('getCuadreCajaDatos:', e);
        return res.status(500).json({ success: false });
    }
};

// POST /store/storebehivors/caja/cuadre/iniciar
//
// También hace de latido: la pantalla del cuadre lo vuelve a llamar cada tanto para
// decir que sigue ahí, y eso corre la marca hacia adelante.
const iniciarCuadreCaja = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta.' });

    try {
        // `update` con el estado en el WHERE y revisando filas afectadas: si otra terminal
        // ganó la carrera, no se pisa su resultado ni se avisa dos veces.
        const [filas] = await CajaTienda.update(
            { estado: 'auditoria', cuadreDesde: new Date() },
            { where: { idPuntoDeVenta: idPdv, estado: 'abierto', fechaCierre: null } }
        );

        if (!filas) {
            const caja = await buscarCajaAbierta(idPdv);
            if (!caja) return res.status(409).json({ success: false, mensaje: 'No hay una caja abierta para cuadrar.' });
            // Ya estaba en auditoría: o alguien más entró al cuadre antes, o es esta misma
            // pantalla mandando su latido. En los dos casos se corre la marca: el candado
            // tiene dueño vivo y no hay razón para que caduque.
            await CajaTienda.update(
                { cuadreDesde: new Date() },
                { where: { idCajaTienda: caja.idCajaTienda, estado: 'auditoria' } }
            );
            return res.json({ success: true, yaEstaba: true });
        }

        avisarEstadoCuadre(idPdv, true);
        return res.json({ success: true, yaEstaba: false });
    } catch (e) {
        console.error('iniciarCuadreCaja:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo iniciar el cuadre.' });
    }
};

// POST /store/storebehivors/caja/cuadre/liberar
//
// Devuelve la caja a 'abierto'. Lo llama el botón "Volver a vender" y también la propia
// pantalla al abandonarse, para que nadie quede sin poder facturar porque alguien cerró
// una pestaña.
const liberarCuadreCaja = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta.' });

    try {
        const [filas] = await CajaTienda.update(
            { estado: 'abierto', cuadreDesde: null },
            { where: { idPuntoDeVenta: idPdv, estado: 'auditoria', fechaCierre: null } }
        );
        if (filas) avisarEstadoCuadre(idPdv, false);
        return res.json({ success: true, liberada: filas > 0 });
    } catch (e) {
        console.error('liberarCuadreCaja:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo liberar la caja.' });
    }
};

// GET /store/storebehivors/caja/cuadre/estado
// Lo consulta el POS al cargar: el evento SSE solo llega a quien ya estaba conectado, y
// una terminal que abre después tiene que enterarse igual de que la caja está en cuadre.
const getEstadoCuadreCaja = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });
    try {
        const caja = await buscarCajaAbierta(idPdv);
        // Si el candado caducó se suelta acá mismo: esta es la petición que hace el POS
        // al cargar, así que una terminal que abre después de un cuadre abandonado se
        // encuentra la caja libre en vez del cristal encima.
        if (await liberarCuadreSiVencio(idPdv, caja)) {
            return res.json({ success: true, enCuadre: false, liberadaPorVencimiento: true });
        }
        return res.json({ success: true, enCuadre: caja?.estado === 'auditoria' });
    } catch (e) {
        console.error('getEstadoCuadreCaja:', e);
        return res.status(500).json({ success: false });
    }
};

const cerrarCajaAPI = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta.' });

    const { idCajaTienda, operadorEgresos, operadorEfectivo, operadorElectronicos, operadorCredito, operadorCreditoTienda, operadorBase, nota } = req.body;

    if (!idCajaTienda) return res.status(400).json({ success: false, mensaje: 'idCajaTienda requerido.' });

    try {
        const empleadoCierre = req.empleadoVerificado;

        // ── Buscar la caja por idCajaTienda + idPuntoDeVenta + estado abierto ──
        const caja = await CajaTienda.findOne({
            // También en 'auditoria': es justamente la caja que se está cuadrando.
            where: { idCajaTienda, idPuntoDeVenta: idPdv, estado: { [Op.in]: ESTADOS_CAJA_VIVA } },
            include: [
                { model: Empleados,    as: 'empleadoApertura', attributes: ['PrimerNombre', 'PrimerApellido'] },
                { model: PuntosDeVenta, as: 'puntoDeVenta',    attributes: ['nombreComercial', 'footerBill'] }
            ]
        });
        if (!caja) return res.status(400).json({ success: false, mensaje: 'No hay caja abierta con ese ID.' });

        const inicio = new Date(caja.fechaApertura);
        const fin    = new Date();

        const { sEfectivo, sMedios, sCredito, sCreditoTienda, sEgresos, sVentas, idFacturas, idFacturasCreditoTienda } =
            await calcularTransaccionesCaja(idPdv, inicio, fin);

        const oEgresos       = Math.round(parseFloat(operadorEgresos)       || 0);
        const oEfectivo      = Math.round(parseFloat(operadorEfectivo)      || 0);
        const oElectronicos  = Math.round(parseFloat(operadorElectronicos)  || 0);
        const oCredito       = Math.round(parseFloat(operadorCredito)       || 0);
        const oCreditoTienda = Math.round(parseFloat(operadorCreditoTienda) || 0);
        const oBase          = Math.round(parseFloat(operadorBase)          || 0);

        // El cierre escribe en tres tablas financieras: va en una transacción. Si algo
        // falla a mitad de camino, no puede quedar la factura liquidada con la caja
        // todavía abierta — ese estado haría que el siguiente cierre no la viera.
        const t = await db.transaction();
        try {
            // Los egresos se liquidan SIEMPRE, no solo cuando hubo facturas. Antes esto
            // estaba dentro de `if (idFacturas.length > 0)`: un día sin ventas pero con
            // egresos los dejaba en 'pendiente' y volvían a contarse en el cierre
            // siguiente, inflándolo. Pasa en un día flojo o en una tienda que ese día
            // solo recibió mercancía.
            //
            // Las facturas de Crédito en Tienda quedan afuera a propósito: cerrar la caja
            // es un corte de efectivo/medios del turno, no un pago del cliente. Si entraran
            // acá, cualquier venta a crédito quedaría "liquidada" el mismo día que se hizo
            // — sin que el cliente haya abonado nada — y desaparecería de Mis Clientes y del
            // panel de crédito de admin aunque la deuda siga viva.
            const idFacturasParaLiquidar = idFacturas.filter(id => !idFacturasCreditoTienda.includes(id));
            if (idFacturasParaLiquidar.length > 0) {
                await FacturaClientes.update(
                    { estado: 'liquidada' },
                    { where: { idFacturaCliente: idFacturasParaLiquidar, estado: 'pendiente' }, transaction: t }
                );
            }
            await Egresos.update(
                { estado: 'liquidada' },
                { where: { idPuntoDeVenta: idPdv, estado: 'pendiente', createdAt: { [Op.between]: [inicio, fin] } }, transaction: t }
            );

            await caja.update({
                idEmpleadoCierre:               empleadoCierre.idEmpleado,
                // La marca del cuadre muere con la caja: una cerrada nunca está en cuadre.
                cuadreDesde:                    null,
                fechaCierre:                    new Date(),
                cajaMenorRegistrada:            oBase,
                ventasTotales:                  sVentas,
                ventasTotalesRegistradas:       oEfectivo + oElectronicos + oCredito + oCreditoTienda,
                egresosTotales:                 sEgresos,
                egresosTotalesRegistrados:      oEgresos,
                ventasCredito:                  sCredito,
                ventasCreditoRegistradas:       oCredito,
                ventasCreditoTienda:            sCreditoTienda,
                ventasCreditoTiendaRegistrada:  oCreditoTienda,
                ventasEfectivo:                 sEfectivo,
                ventasEfectivoRegistradas:      oEfectivo,
                ventasMediosElectronicos:        sMedios,
                ventasMediosElectronicosRegistradas: oElectronicos,
                estado:                         'cerrado',
                nota:                           nota || null
            }, { transaction: t });

            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        // El aviso va DESPUÉS del commit y fuera de su try: si fallara acá, un rollback
        // sobre una transacción ya cerrada lanzaría un segundo error dentro del catch y
        // la respuesta no se enviaría nunca.
        try {
            broadcast('__ADMIN__', 'caja_status', { idPuntoDeVenta: idPdv, estado: 'cuadrada' });
        } catch (e) {
            console.error('cerrarCajaAPI (aviso post-cierre):', e);
        }

        return res.json({ success: true, idCajaTienda: caja.idCajaTienda });
    } catch (e) {
        console.error('cerrarCajaAPI:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

const getCuadrePDF = (req, res) => enviarPdfCuadre(res, req.idPuntoDeVenta, req.params.idCajaTienda, 'getCuadrePDF');

const abrirCajaAPI = async (req, res) => {
    const idPuntoDeVenta = req.idPuntoDeVenta;
    if (!idPuntoDeVenta)
        return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });

    try {
        const cajaExistente = await buscarCajaAbierta(idPuntoDeVenta);
        if (cajaExistente)
            return res.status(400).json({ success: false, mensaje: 'Hay una caja pendiente de cierre. Ciérrala antes de abrir una nueva.' });

        // ── No se abre con plata del turno anterior en el aire ────────────────
        //
        // Un traslado 'En Transito' es efectivo que ya salió del cajón y que todavía nadie
        // aceptó. Si el destino lo rechaza o recibe de menos, esa diferencia vuelve a la
        // tienda — pero el cuadre del que la despachó ya está firmado y no se puede tocar,
        // así que esa plata queda sin asiento en ninguna parte.
        //
        // El freno va en la APERTURA y no en el cierre a propósito. Bloquear el cierre
        // dejaría al cajero encerrado de noche esperando a un administrador que ya se fue,
        // y a la mañana siguiente la tienda tampoco abriría. Acá el turno cierra normal,
        // el cajero se va, y la exigencia cae en la mañana: sobre el administrador, que es
        // quien tiene que resolverlo, y a una hora en la que está.
        //
        // También impide que el problema se herede: sin este freno, la plata que vuelve
        // aterriza en el turno de otro cajero, que termina respondiendo por un traslado
        // que no despachó.
        const enElAire = await TrasladoEfectivo.findAll({
            where: { idTiendaOrigen: idPuntoDeVenta, ...wherePendienteAceptar() },
            attributes: ['idTrasladosEfectivo', 'codigoTraslado', 'valorTraslado', 'createdAt'],
            include: [{ model: CajasYBancos, as: 'cajaBancoDestino', attributes: ['nombreCajaBanco'], required: false }],
            order: [['createdAt', 'ASC']]
        });

        if (enElAire.length) {
            const total = enElAire.reduce((a, t) => a + (parseFloat(t.valorTraslado) || 0), 0);
            return res.status(409).json({
                success: false,
                trasladosPendientes: true,
                mensaje: enElAire.length === 1
                    ? 'Hay un traslado de efectivo que el destino todavía no aceptó. La caja no se puede abrir hasta que se resuelva.'
                    : `Hay ${enElAire.length} traslados de efectivo que el destino todavía no aceptó. La caja no se puede abrir hasta que se resuelvan.`,
                total,
                traslados: enElAire.map(t => ({
                    codigo:  t.codigoTraslado,
                    valor:   Math.round(parseFloat(t.valorTraslado) || 0),
                    destino: t.cajaBancoDestino?.nombreCajaBanco
                        ? tituloLista(t.cajaBancoDestino.nombreCajaBanco)
                        : 'cuenta del negocio',
                    fecha: new Date(t.createdAt).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })
                }))
            });
        }

        const cajaMenor = Number(req.body.cajaMenor);
        if (!Number.isFinite(cajaMenor) || cajaMenor < 0)
            return res.status(400).json({ success: false, mensaje: 'Caja menor inválida.' });

        const { idEmpleado } = req.empleadoVerificado;
        const codigo = await _generarCodigoCaja(idPuntoDeVenta, res.locals.nombreTienda);

        const caja = await CajaTienda.create({
            idPuntoDeVenta,
            codigo,
            idEmpleadoApertura: idEmpleado,
            // Se deja nulo a propósito: quién cierra el turno no se sabe al abrirlo, y
            // puede no ser quien lo abrió. `cerrarCajaAPI` lo llena con el empleado que
            // de verdad cerró.
            idEmpleadoCierre:   null,
            cajaMenor,
            fechaApertura: new Date(),
            estado: 'abierto'
        });

        broadcast('__ADMIN__', 'caja_status', { idPuntoDeVenta, estado: 'abierta' });

        return res.json({ success: true, idCajaTienda: caja.idCajaTienda });
    } catch (e) {
        console.error('abrirCajaAPI:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

export {
    getEfectivoDisponible,
    cuadrarCajaPage,
    getCuadreCajaDatos,
    iniciarCuadreCaja,
    liberarCuadreCaja,
    getEstadoCuadreCaja,
    cerrarCajaAPI,
    getCuadrePDF,
    abrirCajaAPI
};
