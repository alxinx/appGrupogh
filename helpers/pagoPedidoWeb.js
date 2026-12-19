// Lo que pasa cuando se aprueba el pago de un pedido web (Wompi o confirmación manual del panel): descuenta stock, traslada a la bodega "Pedidos Web", resuelve el cliente y deja el pedido en revisión. Una sola copia para el webhook y el panel.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { Op, fn, col } from 'sequelize';
import db from '../config/bd.js';
import { Stock, PuntosDeVenta, DetallesPedidoWeb, Empleados, Traslados, DetalleTraslados, Clientes, ClientesTributario, ClientesUbicacion } from '../models/index.js';
import { crearConCodigo } from './secuencias.js';
import { invalidarContadoresAdmin } from '../middlewares/adminMenuMiddleware.js';
import { reconciliarPorVenta } from './reservasCarrito.js';
import { TIPOS_PUNTO_VENDIBLE } from './catalogoWeb.js';

// Capitaliza igual que saveCliente (admin) y guardarCliente (POS), para que un cliente creado
// desde la web no quede escrito distinto a uno creado desde el panel.
const aTitulo = (s) => s
    ? s.trim().toLowerCase().replace(/\S+/g, w => w.charAt(0).toUpperCase() + w.slice(1))
    : null;

// Parte un nombre libre ("juan carlos") en los dos campos que usa CLIENTES, ya capitalizado.
function partirNombre(valor) {
    const partes = (valor || '').trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return [null, null];
    return [aTitulo(partes[0]), aTitulo(partes.slice(1).join(' ')) || null];
}

// Resuelve el cliente de un pedido web y lo deja vinculado en PEDIDOS_WEB.idCliente.
// Se llama ÚNICAMENTE desde procesarPagoAprobado, es decir cuando la pasarela ya confirmó
// el pago — un pedido en 'pendiente_pago', rechazado o contraentrega nunca crea un cliente.
//
// Regla de negocio: si el documento ya existe, los datos de CLIENTES son los que valen y no se
// sobreescriben con lo que digitó el comprador (a diferencia del POS, donde el vendedor sí es
// una fuente confiable y guardarCliente sí actualiza). Solo se crea el cliente si es nuevo.
async function resolverClienteDePedido(pedido, t) {
    const numeroDoc = (pedido.cedula || '').trim();
    if (!numeroDoc) return null;

    const existente = await Clientes.findOne({
        where: { numero_doc: numeroDoc },
        attributes: ['idCliente'],
        transaction: t
    });
    if (existente) return existente.idCliente;

    const esEmpresa = pedido.tipoPersona === 'J';
    const [primerNombre, segundoNombre] = partirNombre(pedido.nombreCliente);
    const [primerApellido, segundoApellido] = partirNombre(pedido.apellidoCliente);

    const cliente = await Clientes.create({
        tipo_persona:     esEmpresa ? 'J' : 'N',
        tipoDocumento:   pedido.tipoDocumento || (esEmpresa ? 'NIT' : 'CC'),
        numero_doc:       numeroDoc,
        digito_verif:     esEmpresa ? (pedido.digitoVerif || null) : null,
        razon_social:     esEmpresa ? aTitulo(pedido.razonSocial) : null,
        primer_nombre:    esEmpresa ? null : primerNombre,
        segundo_nombre:   esEmpresa ? null : segundoNombre,
        primer_apellido:  esEmpresa ? null : primerApellido,
        segundo_apellido: esEmpresa ? null : segundoApellido,
        email:            pedido.email?.trim().toLowerCase() || null,
        telefono:         pedido.telefono?.trim() || null,
        genero:           null, // no se pide en el checkout web
        activo:           true,
        credito:          false
    }, { transaction: t });

    // Régimen por defecto igual al del alta manual de un cliente nuevo en admin (49 = no
    // responsable de IVA). La tienda lo ajusta desde el panel si el cliente resulta ser otro.
    await ClientesTributario.create({
        idCliente:          cliente.idCliente,
        regimen_fiscal:     '49',
        gran_contribuyente: false,
        autorretenedor:     false,
        agente_retencion:   false,
        obligado_aduanero:  false
    }, { transaction: t });

    // idDepartamento/idMunicipio vienen del select del DANE del checkout (ver
    // crearPedidoWeb) cuando el pedido los tiene — pedidos históricos del checkout viejo,
    // en texto libre sin validar, los dejan en null y solo queda el nombre.
    if (pedido.direccionFacturacion) {
        await ClientesUbicacion.create({
            idCliente:          cliente.idCliente,
            direccion:          pedido.direccionFacturacion,
            idMunicipio:        pedido.idMunicipio || null,
            idDepartamento:     pedido.idDepartamento || null,
            nombreMunicipio:    pedido.ciudad || null,
            nombreDepartamento: pedido.departamento || null,
            es_principal:       true
        }, { transaction: t });
    }

    return cliente.idCliente;
}

// Traslado automático tienda → Bodega "Pedidos Web" al aprobarse un pago.
// Descuenta stock real de la(s) tienda(s) origen y lo deja aterrizado en la bodega,
// exactamente con el mismo mecanismo (FIFO sobre STOCKS) que usa el traslado manual de empleados.
// Exportada para que el panel admin pueda confirmar a mano un pago que ninguna pasarela
// va a confirmar (transferencia por QR, contraentrega). El efecto tiene que ser idéntico
// al de un pago aprobado por Wompi: descontar stock, trasladar a la bodega web, resolver
// el cliente y dejar el pedido en 'en_revision'.
export async function procesarPagoAprobado(pedido) {
    const [bodegaPedidosWeb, sistemaWeb] = await Promise.all([
        PuntosDeVenta.findOne({ where: { nombreComercial: 'Pedidos Web' } }),
        Empleados.findOne({ where: { codigoEmpleado: '00000' } })
    ]);
    if (!bodegaPedidosWeb || !sistemaWeb) {
        throw new Error('Falta configurar la bodega "Pedidos Web" o el empleado "Sistema Web".');
    }

    const detalles = await DetallesPedidoWeb.findAll({ where: { idPedido: pedido.idPedido } });
    if (detalles.length === 0) throw new Error(`El pedido ${pedido.numeroPedido} no tiene detalles.`);

    // Por cada producto, la tienda con más stock vendible (regla acordada para el traslado automático).
    const idsProductos = detalles.map(d => d.idProducto);
    const stockPorProductoYTienda = await Stock.findAll({
        where: { idProducto: { [Op.in]: idsProductos } },
        attributes: ['idProducto', 'idPuntoVenta', [fn('SUM', col('cantidadExistente')), 'total']],
        include: [{
            model: PuntosDeVenta, as: 'ubicacion', attributes: [],
            where: { tipo: { [Op.in]: TIPOS_PUNTO_VENDIBLE } }, required: true
        }],
        group: ['idProducto', 'idPuntoVenta'],
        raw: true
    });

    const mejorTiendaPorProducto = {};
    for (const fila of stockPorProductoYTienda) {
        const total = parseInt(fila.total) || 0;
        const actual = mejorTiendaPorProducto[fila.idProducto];
        if (!actual || total > actual.total) {
            mejorTiendaPorProducto[fila.idProducto] = { idPuntoVenta: fila.idPuntoVenta, total };
        }
    }

    const gruposPorTienda = {};
    for (const detalle of detalles) {
        const tienda = mejorTiendaPorProducto[detalle.idProducto];
        if (!tienda) throw new Error(`No hay stock vendible registrado para el producto ${detalle.idProducto} (pedido ${pedido.numeroPedido}).`);
        (gruposPorTienda[tienda.idPuntoVenta] ??= []).push(detalle);
    }

    const t = await db.transaction();
    try {
        for (const [idOrigen, detallesGrupo] of Object.entries(gruposPorTienda)) {
            for (const detalle of detallesGrupo) {
                const filasStock = await Stock.findAll({
                    where: { idProducto: detalle.idProducto, idPuntoVenta: idOrigen, cantidadExistente: { [Op.gt]: 0 } },
                    order: [['createdAt', 'ASC']],
                    lock: t.LOCK.UPDATE,
                    transaction: t
                });
                let restante = parseFloat(detalle.cantidad);
                for (const fila of filasStock) {
                    if (restante <= 0) break;
                    const disponible = parseFloat(fila.cantidadExistente);
                    if (disponible <= restante) {
                        await fila.update({ cantidadExistente: 0 }, { transaction: t });
                        restante -= disponible;
                    } else {
                        await fila.update({ cantidadExistente: disponible - restante }, { transaction: t });
                        restante = 0;
                    }
                }
                if (restante > 0) {
                    throw new Error(`Stock insuficiente para el producto ${detalle.idProducto} al procesar el pago del pedido ${pedido.numeroPedido}.`);
                }
            }

            const traslado = await crearConCodigo(Traslados, 'codigoTraslado', 'TR-', 'traslado', {
                idOrigen,
                idDestino: bodegaPedidosWeb.idPuntoDeVenta,
                idUsuarioDespacha: sistemaWeb.idEmpleado,
                idUsuarioRecibe: sistemaWeb.idEmpleado,
                estado: 'RECIBIDO',
                fechaRecepcion: new Date(),
                idPedidoWeb: pedido.idPedido,
                notas: `Traslado automático — pago aprobado del pedido web ${pedido.numeroPedido}`
            }, t);

            for (const detalle of detallesGrupo) {
                await DetalleTraslados.create({
                    idTraslado: traslado.idTraslado,
                    idProducto: detalle.idProducto,
                    cantidad: detalle.cantidad,
                    estado: 'RECIBIDO'
                }, { transaction: t });

                await Stock.create({
                    idPuntoVenta: bodegaPedidosWeb.idPuntoDeVenta,
                    idProducto: detalle.idProducto,
                    cantidadExistente: detalle.cantidad,
                    cantidadOriginal: detalle.cantidad,
                    valorUnidad: detalle.valorUnidad,
                    estadoInterno: 'SUELTO'
                }, { transaction: t });
            }
        }

        // El pago está confirmado: recién acá el comprador se convierte en cliente.
        const idCliente = await resolverClienteDePedido(pedido, t);

        await pedido.update({ estado: 'en_revision', idCliente, fechaCambioEstado: new Date() }, { transaction: t });
        await t.commit();
    } catch (e) {
        // Blindado: si el commit ya pasó, este rollback fallaría y taparía el error real.
        if (!t.finished) await t.rollback().catch(() => {});
        throw e;
    }

    // ── Después del commit y FUERA del try ──────────────────────────────────
    // Nada de esto puede tumbar una venta ya confirmada, y un throw acá dispararía un
    // rollback sobre una transacción cerrada dejando la petición colgada.
    try {
        // Entró un pedido nuevo por atender: que el badge del menú admin lo muestre enseguida.
        invalidarContadoresAdmin();
        // El stock bajó: se podan los carritos ajenos que ya no alcanzan. Cada titular se
        // entera (y se le corrige el carrito) en su próxima sincronización.
        await reconciliarPorVenta(idsProductos);
    } catch (e) {
        console.error('[procesarPagoAprobado] post-commit:', e.message);
    }
}
