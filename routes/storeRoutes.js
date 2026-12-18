import express from "express";
import { dashboardStores, sseConnect, validarEmpleadoTienda } from '../controller/tienda/tableroTiendaController.js';
import { getTraslados, getPendientesJSON, getHistorialJSON, getDetalleTrasladoJSON, aceptarTrasladoAPI, resolverControversiaAPI, getDestinosJSON, trasladarDesdeStoreAPI, crearTrasladoSueltos, getAvisosTraslado, marcarAvisoTrasladoVisto, validarEmpleadoTraslado, trasladarDesdePerfil, getTrasladosAlertaJSON } from '../controller/tienda/trasladosTiendaController.js';
import { getInventarioLista, getInventarioJSON, desempacarPackAPI, getPerfilProducto, buscarProductoPorSKU } from '../controller/tienda/inventarioTiendaController.js';
import { buscarPosProducto, buscarPackPos, sincronizarReservasPos, liberarReservasPos, getPosProductoJSON, buscarClientePorDoc, getClienteCreditoJSON, validarCreditoTiendaJSON, getEntidadesJSON, procesarFactura } from '../controller/tienda/posController.js';
import { misClientesPage, misClienteDetallePage, getMunicipiosStoreJSON, guardarCliente } from '../controller/tienda/clientesTiendaController.js';
import { abonoGlobalClienteStore, getVoucherAbonoPDF } from '../controller/tienda/abonosTiendaController.js';
import { getTirillaPDF } from '../controller/tienda/tirillaFacturaController.js';
import { getExpensesPage, crearEgreso, getEgresosJSON, getTotalEgresosHoy, getEgresoComprobantePDF } from '../controller/tienda/egresosTiendaController.js';
import { getEfectivoDisponible, abrirCajaAPI, cuadrarCajaPage, getCuadreCajaDatos, cerrarCajaAPI, iniciarCuadreCaja, liberarCuadreCaja, getEstadoCuadreCaja, getCuadrePDF } from '../controller/tienda/cajaTiendaController.js';
import { crearTrasladoEfectivo, getTrasladoEfectivoPDF } from '../controller/tienda/trasladosEfectivoTiendaController.js';
import { getSalesPage, getVentasMes, getDetalleDia } from '../controller/tienda/ventasTiendaController.js';
import { getPedidosWebPendientesJSON, getPedidoWebParaCargarJSON, pedidosWebStorePage, getPedidosWebListaJSON } from '../controller/tienda/pedidosWebTiendaController.js';
import { imprimirComprobanteTraslado } from '../controller/dosificacionController.js';
import { cargarPuntoDeVenta } from '../middlewares/storeMiddleware.js';
import verificarCodigoEmpleado    from '../middlewares/verificarCodigoEmpleado.js';
import verificarPermisoEmpleado   from '../middlewares/verificarPermisoEmpleado.js';
import verificarPermisoSesion     from '../middlewares/verificarPermisoSesion.js';
import apiRateLimit from '../middlewares/apiRateLimit.js';
import uploadMixed from '../middlewares/uploadMixed.js';
import { permitirMarcoPropio } from '../middlewares/cabecerasSeguridad.js';

const routes = express.Router();

// Middleware global: carga idPuntoDeVenta en req + res.locals
routes.use(cargarPuntoDeVenta);

// Páginas
routes.get('/', dashboardStores);
routes.get('/traslados/get', getTraslados);
routes.get('/inventario/lista', getInventarioLista);
routes.get('/pedidos-web', pedidosWebStorePage);
// "Mis Clientes" — clientes con facturas pendientes en crédito de esta tienda. Sin
// "/json/" ni similares en la ruta: así queda cubierta por el chequeo de permiso fino de
// storeMiddleware.cargarPuntoDeVenta (folder '/clientes', ver
// seed/migracionPermisoMisClientes.js) igual que esta misma página de Pedidos Web.
routes.get('/clientes', misClientesPage);
routes.get('/clientes/:idCliente', misClienteDetallePage);
// Abono global de crédito — mutación real de plata, mismo patrón de seguridad que
// caja/egresos: código de empleado (verificarCodigoEmpleado) + permiso fino sobre "Caja y
// ventas". "Mis Clientes" solo gobierna VER a qué clientes/facturas tiene acceso este
// vendedor (READ, ya exigido para llegar a esta página vía el folder-gate de
// storeMiddleware.cargarPuntoDeVenta) — un abono no edita al cliente, es un ingreso de
// dinero como abrir caja o crear un egreso, así que pide el mismo recurso que esos.
routes.post('/clientes/:idCliente/abono-global',
    verificarCodigoEmpleado,
    verificarPermisoEmpleado('Caja y ventas', 'vendedor', 'CREATE'),
    abonoGlobalClienteStore);
routes.get('/clientes/:idCliente/abono/:loteAbonoGlobal/voucher', permitirMarcoPropio, getVoucherAbonoPDF);
routes.get('/inventario/perfilProducto/:idProducto', getPerfilProducto);

// SSE (sin CSRF — es GET long-lived)
routes.get('/sse', sseConnect);

// JSON helpers
routes.use('/json', apiRateLimit);
routes.use('/inventario/json', apiRateLimit);
routes.use('/traslados/pendientes', apiRateLimit);
routes.use('/traslados/historial', apiRateLimit);
routes.use('/traslados/detalle', apiRateLimit);

// Valida un código de empleado de ESTA tienda (activo). El POS la usa también para el vendedor
// de la venta, que procesarFactura vuelve a exigir.
routes.get('/json/personal/validar/:codigo', validarEmpleadoTienda);
routes.get('/json/destinos', getDestinosJSON);
routes.get('/json/pos/buscar', buscarPosProducto);
// Un pack se vende entero: se escanea su etiqueta y el POS muestra las prendas que trae
// con su precio mayorista antes de cobrar.
routes.get('/json/pos/pack', buscarPackPos);
// Reservas blandas del POS: avisan competencia por el producto, no bloquean stock.
routes.post('/json/pos/reservas', sincronizarReservasPos);
routes.delete('/json/pos/reservas', liberarReservasPos);
routes.get('/json/pos/producto/:idProducto', getPosProductoJSON);
routes.get('/json/clientes/buscar', buscarClientePorDoc);
routes.get('/json/clientes/:idCliente/credito', getClienteCreditoJSON);
routes.post('/json/clientes/:idCliente/credito/validar', validarCreditoTiendaJSON);
routes.get('/json/municipios/:deptoId', getMunicipiosStoreJSON);
routes.get('/json/entidades', getEntidadesJSON);
routes.get('/json/traslados/buscar-sku', buscarProductoPorSKU);
routes.get('/json/pedidos-web/pendientes', getPedidosWebPendientesJSON);
routes.get('/json/pedidos-web/lista', getPedidosWebListaJSON);
routes.get('/json/pedidos-web/:idPedido/cargar', getPedidoWebParaCargarJSON);

// APIs JSON — traslados
routes.get('/traslados/pendientes', getPendientesJSON);
routes.get('/traslados/alerta',    getTrasladosAlertaJSON);
routes.get('/traslados/historial', getHistorialJSON);
routes.get('/traslados/detalle/:idTraslado', getDetalleTrasladoJSON);
routes.get('/traslados/comprobante/:idTraslado', imprimirComprobanteTraslado);

// APIs JSON — inventario
routes.get('/inventario/json', getInventarioJSON);

// Acciones — traslados
const pTraslEdit   = verificarPermisoEmpleado('Traslados', 'vendedor', 'EDIT');
const pTraslCreate = verificarPermisoEmpleado('Traslados', 'vendedor', 'CREATE');

routes.post('/traslados/aceptar', verificarCodigoEmpleado, pTraslEdit,   aceptarTrasladoAPI);
routes.post('/traslados/resolver', verificarCodigoEmpleado, pTraslEdit,   resolverControversiaAPI);
routes.post('/traslados/crear',   verificarCodigoEmpleado, pTraslCreate, crearTrasladoSueltos);

// Acciones — inventario
routes.post('/inventario/desempacar', verificarCodigoEmpleado, verificarPermisoEmpleado('Inventario y Productos', 'vendedor', 'EDIT'), desempacarPackAPI);
routes.post('/inventario/trasladar',  verificarCodigoEmpleado, pTraslCreate, trasladarDesdeStoreAPI);

// Clientes
routes.post('/clientes/guardar', uploadMixed.single('rut'), guardarCliente);

// Caja
routes.post('/caja/abrir', verificarCodigoEmpleado, verificarPermisoEmpleado('Caja y ventas', 'vendedor', 'CREATE'), abrirCajaAPI);

// Facturas
routes.post('/facturas/procesar', verificarPermisoSesion('Pos de venta', 'vendedor', 'CREATE'), procesarFactura);
// `permitirMarcoPropio` (SAMEORIGIN) en los PDF que se imprimen desde un iframe
// invisible sin abrir pestaña (src/js/imprimirPdf.js): esta tirilla y, más abajo, el
// voucher de abono, el comprobante de egreso y el de transferencia.
routes.get('/facturas/:id/tirilla', permitirMarcoPropio, getTirillaPDF);

// Storebehivors — cuadre de caja
routes.get('/storebehivors/', cuadrarCajaPage);
routes.get('/storebehivors/caja/datos', getCuadreCajaDatos);
routes.post('/storebehivors/caja/cerrar', verificarCodigoEmpleado, verificarPermisoEmpleado('Caja y ventas', 'vendedor', 'EDIT'), cerrarCajaAPI);
routes.get('/storebehivors/caja/:idCajaTienda/pdf', getCuadrePDF);

// Entrar y salir del cuadre. Mientras la caja está en 'auditoria' el POS no factura.
// No piden código de empleado: no mueven plata, solo abren y cierran la ventana de
// conteo, y exigir el código para volver a vender frenaría a la tienda sin motivo.
routes.post('/storebehivors/caja/cuadre/iniciar', iniciarCuadreCaja);
routes.post('/storebehivors/caja/cuadre/liberar', liberarCuadreCaja);
routes.get('/storebehivors/caja/cuadre/estado', getEstadoCuadreCaja);
routes.get('/storebehivors/expenses', getExpensesPage);
routes.get('/storebehivors/expenses/total-hoy', getTotalEgresosHoy);
routes.get('/storebehivors/expenses/efectivo-disponible', getEfectivoDisponible);
routes.get('/storebehivors/expenses/json', getEgresosJSON);
routes.get('/storebehivors/expenses/:idEgreso/pdf', permitirMarcoPropio, getEgresoComprobantePDF);
routes.post('/storebehivors/expenses/crear', verificarCodigoEmpleado, verificarPermisoEmpleado('Caja y ventas', 'vendedor', 'CREATE'), crearEgreso);

// Traslado de efectivo a una caja o cuenta del negocio. Ruta aparte del egreso normal
// porque llega como multipart: el traslado a un banco trae el comprobante adjunto.
//
// `uploadMixed` va ANTES de verificarCodigoEmpleado a propósito: ese middleware lee el
// código de `req.body`, y en una petición multipart `req.body` no existe hasta que
// multer la parsea. Con el orden al revés, todo traslado con archivo respondería
// "código de empleado requerido".
routes.post('/storebehivors/expenses/traslado',
    uploadMixed.single('voucher'),
    verificarCodigoEmpleado,
    verificarPermisoEmpleado('Caja y ventas', 'vendedor', 'CREATE'),
    crearTrasladoEfectivo);
routes.get('/storebehivors/expenses/traslado/:idTraslado/pdf', permitirMarcoPropio, getTrasladoEfectivoPDF);

// Avisos de traslados que no entraron completos. Se consultan al cargar cualquier
// pantalla de la tienda: el evento SSE solo llega si el navegador estaba abierto, y esto
// es lo que hace que el aviso no se pierda.
routes.get('/traslados/avisos', getAvisosTraslado);
routes.post('/traslados/avisos/visto', marcarAvisoTrasladoVisto);

// Inventario — traslado desde perfil de producto
routes.get('/inventario/json/empleado-traslado', validarEmpleadoTraslado);
routes.post('/inventario/traslado-producto', verificarCodigoEmpleado, pTraslCreate, trasladarDesdePerfil);

// Storebehivors — ventas del mes
routes.get('/storebehivors/sales', getSalesPage);
routes.get('/storebehivors/sales/mes', getVentasMes);
routes.get('/storebehivors/sales/dia', getDetalleDia);

export default routes;
