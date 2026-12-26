import express from "express";
const routes = express.Router(); // 2. Definir router antes de usarlo
import { dashboard, dashboardSettings, municipiosJson, categoriasJson, adminSseConnect, getStockBajoGlobal, getStockBajoPorTienda, getVentasPdv30d, getCarteraUrgente } from '../controller/admin/tableroController.js';
import { dashboardStores, newStore, saveStoreBasic, verTienda, editarTienda, storeInventory, storeEmployers, storeDocuments, filterStoreInventoryJson, storeTrasladosTienda, getTrasladosTiendaJSON, getTiendaDocumentos, subirDocumentoTienda, eliminarDocumentoTienda } from '../controller/admin/tiendasController.js';
import { dashboardInventorys, saveProduct, listaProductos, verProducto, editarProducto, skuJson, familiaSugerenciasJson, filterProductListJson, jsonImageProduct, jsonUnicidad, trasladarProductoAdmin, eliminarProductoDesarrollo } from '../controller/admin/productosController.js';
import { billingToday, getTiendasStatsHoy, getTiendaStatsHoyDetalle, getEgresosDiaTienda, getFacturasJSON, getPagosHoyPorMetodo } from '../controller/admin/tiendasVentasController.js';
import { stockTotalProducto, unidadesVendidasProducto, diasInventarioProducto, stockPorTiendaProducto, ventasHistoricoProducto, ventasPorTiendaProducto } from '../controller/admin/productosEstadisticasController.js';
import { batchBuyOrder, saveBatchOrder } from '../controller/admin/compraProductosController.js';
import { dashboardCustomers, getClientesStats, filterClientesListJson, getClientePerfil, getClienteHistorial, getClienteArchivos, eliminarDocumentoCliente, newCliente, saveCliente, editarClienteForm, updateCliente, checkDocumentoCliente } from '../controller/admin/clientesController.js';
import { dashboardEmployees, newEmployer, saveEmployee, checkDocumentoPersonal, checkEmailPersonal, filterEmployeeListJson, jsonPermisosRecursos, jsonPermisosAcciones, verEmpleado, actualizarEmpleado, eliminarDocumentoEmpleado, cambiarEstadoEmpleado, getStatsVendedorMes } from '../controller/admin/empleadosController.js';
import { dashboardSupplier, newSupplier, verProveedor, actualizarProveedor, cambiarEstadoProveedorHandler, saveSupplier, checkNitSupplier, verificarCuentaProveedor, verDocumentoProveedor, filterSupplierListJson } from '../controller/admin/proveedoresController.js';
import { exportarProductos } from '../controller/admin/exportarProductosController.js';
import { familiasPreciosMasivos, productosPreciosMasivos, editarPreciosMasivos, historialPreciosProducto } from '../controller/admin/preciosProductosController.js';
import { homeFotosFamilia, familiasFotosJson, fotosFamiliaJson, subirFotoColor, quitarFotoColor, elegirPrincipal, moverFoto, webColor, redactarTextos, guardarTextos, completarTallas } from '../controller/admin/fotosFamiliaController.js';
import { imprimirEtiquetaSKU } from '../controller/admin/etiquetasProductoController.js';
import { exportarFacturasTienda } from '../controller/admin/facturasExcelController.js';
import { getCajasAbiertasPorFecha, autorizarFacturaExtemporanea, destrabarCuadreTienda, getCajasCerradasAdmin, getAdminCuadrePDF, storeCierresCaja, getCierresCajaListaJSON, getCierreCajaDatosJSON, getCierreFacturasJSON, getCierreEgresosJSON } from '../controller/admin/cierresCajaController.js';
import { listarEntidades, crearEntidad, verDetallesEntidad, editarEntidad, getTransaccionesEntidad } from '../controller/admin/entidadesController.js';
import { crearCajaBanco, getCajaBancoEditar, editarCajaBanco, verPerfilCajaBanco, getMovimientosCuentaJSON, crearMovimientoCuenta, getTirillaMovimientoCuenta } from '../controller/admin/cajasBancosController.js';
import { decidirTrasladoEfectivo, validarEmpleadoBancos, getTrasladoPDFAdmin } from '../controller/admin/trasladosEfectivoController.js';
import { exportarMovimientosCuenta } from '../controller/admin/movimientosExcelController.js';
import { otorgarCreditoCliente, suspenderCreditoCliente, asignarCreditoDisponibleCliente, verificarCodigoEmpleadoCredito, dashboardClienteCredito, generarInformeCreditoPDF, modificarCreditoCliente } from '../controller/admin/creditoClientesController.js';
import { abonarFactura, abonoGlobalCliente, getTirillaAbonoCliente } from '../controller/admin/abonosClientesController.js';
import { getFacturasPendientesProveedores, getDetalleFacturaPendiente, registrarAbonoProveedor, getTirillaAbonoProveedor } from '../controller/admin/cuentasPorPagarController.js';
import { getTirillaPDF } from '../controller/tienda/tirillaFacturaController.js';
import { subirQrEntidad, toggleQrEntidad, previewQrEntidad } from "../controller/qrPagoControllers.js"
import { PuntosDeVenta } from "../models/index.js";

//CONTROLADOR DOSIFICACIOONES:
import { guardarDosificacion, homeDose, newDose, obtenerDosificacionesPaginadas, obtenerProductosPorDose, verDosificacion, obtenerMetadataDose, widgetGlobales, trasladarPacks, imprimirEtiquetasLote, imprimirEtiquetasPorPack, imprimirComprobanteTraslado, historialPack, imprimirGuiaEmpaque } from '../controller/dosificacionController.js'

//CONTROLADOR TRASLADOS:
import { paginaTraslados, listarControversiasJSON, listarHistorialJSON, detalleTrasladoAdminJSON, validarEmpleadoTraslados, recibirDevolucionAdmin } from '../controller/trasladosAdminController.js'

//CONTROLADOR PRODUCCIÓN (Confeccionistas, Procesos, Insumos):
import { homeConfeccionistas, fotoConfeccionista, imagenFichaConfeccion, homeProcesosNuevo, homeFichasConfeccion, homeFichaConfeccionNueva, homeFichaConfeccionBiblioteca, filterFichaConfeccionListJson, homeInsumos, crearInsumo, verInsumo, editarInsumo, ajustarExistenciaInsumo, cambiarEstadoInsumo, codigoInsumoOcupado, nombreInsumoOcupado, gruposInsumo } from '../controller/produccionController.js'
import { homeProcesosListado, verProceso, avanzarProceso, agregarBitacora } from '../controller/fichaConfeccionProcesoController.js'
import { homeUbicacionTalleres, talleresUbicacionJson, guardarUbicacionJson, geocodificarJson } from '../controller/ubicacionTalleresController.js';
import { homeBancoPiezas, bancoPiezasJson } from '../controller/bancoPiezasController.js';
import { tableroCortadasJson, confirmarTelasJson, vistaPreviaPaseJson, pasarAConfeccionJson } from '../controller/prendasCortadasController.js';
import { soloDesdeLaApp } from '../middlewares/soloDesdeLaApp.js';
import { homeCortes, homeCorteNuevo, verCorte, verTrazoCorte, pdfCorte, analizarTrazoCorte, rollosCorteJson, crearCorte, asignarRollosHandler, separarRollosHandler, soltarRollosHandler, registrarCorteHandler, cancelarCorteHandler } from '../controller/ordenCorteController.js'
import { tenderRollosMaterial, adelantarReposoRollo, deshacerTendidoRollo, etiquetasRollos } from '../controller/rollosTelaController.js'
import { homeOrdenesProduccion, homeOrdenProduccionNueva, homeOrdenProduccionEditar, verOrdenProduccion, crearOrdenProduccion, actualizarOrdenProduccion, confirmarOrdenProduccion, cancelarOrdenProduccion, revisarMaterialOrden, asignarConfeccionistasOrden, asignacionConfeccionistasJson } from '../controller/ordenProduccionController.js'
import { subirDxfFicha, estadoDxfFicha, crearFamiliaDxf } from '../controller/fichaConfeccionDxfController.js'
import { recibirDxf } from '../middlewares/uploadDxf.js';
import { subirMolde, iniciarGeneracionMolde, estadoIntentoMolde, aprobarMoldeIa } from '../controller/fichaConfeccionMoldeController.js'
import { recibirMolde } from '../middlewares/uploadMolde.js';
import { solicitarSubidaVideo, confirmarSubidaVideo, estadoVideo, reintentarVideo, marcarErrorVideo, asociarVideoFicha, eliminarVideoFicha } from '../controller/fichaConfeccionVideoController.js'
import { finalizarFicha, verFichaPdf, verFichaDxf, homeFichaConfeccionEditar, actualizarFichaConfeccion, asignarImagenFicha, asignarFamiliaFicha, anularFicha, reactivarFicha, borrarFicha } from '../controller/fichaConfeccionController.js'
import { enviarEnlaceProveedor, revocarEnlaceProveedor, copiarEnlaceProveedor } from '../controller/portalProveedorController.js'
import { homeOrdenCompra, buscarProveedoresOrden, verProveedorOrden, guardarBorradorOrden, crearOrdenCompra, crearColorSimple, homeHistorialCompras, historialComprasJson, verOrdenCompra, guardarEdicionOrden, convertirACompra, recibirOrden, pdfOrdenCompra, etiquetasDespacho } from '../controller/ordenesCompraController.js'

//CONTROLADOR IMPORTACIONES:
import { formularioImportaciones, procesarImportacionExcel, descargarPlantillaImportacion, formularioImportarClientes, procesarImportacionClientes, descargarPlantillaClientes } from '../controller/importacionesController.js'


import { productBasicValidation, cajaBancoValidation, cajaBancoEditValidation } from '../middlewares/fieldValidations.js';
import verificarCodigoEmpleadoAdmin from '../middlewares/verificarCodigoEmpleadoAdmin.js';
import verificarPermisoEmpleado, { validarCodigoConPermiso } from '../middlewares/verificarPermisoEmpleado.js';
import verificarPermisoSesion from '../middlewares/verificarPermisoSesion.js';

// ─────────────────────────────────────────────────────────────────────────────
// Permisos por módulo.
//
// `permisosAdmin` decide a qué CARPETA puede entrar un usuario. Esto decide QUÉ puede
// hacer adentro: alguien con READ sobre productos ve el listado y la ficha, pero el
// formulario de alta le responde 403 aunque escriba la URL a mano.
//
// Va también en las rutas /api y /json, y ahí es donde más importa: el filtro de carpeta
// solo mira páginas, así que sin esto un usuario sin acceso a Personal igual podía pedir
// `/admin/json/personal/lista` y traerse la nómina entera.
//
// Un alias corto por módulo porque son más de cien rutas: la cadena larga repetida cien
// veces se desincroniza a la primera corrección.
// ─────────────────────────────────────────────────────────────────────────────
const perm = (recurso) => (accion) => verificarPermisoSesion(recurso, 'administrativo', accion);

const pInv = perm('Inventario y Productos');
const pTie = perm('tiendas');
const pBan = perm('Bancos');
const pPro = perm('Provedores');
const pPer = perm('Personal');
const pCli = perm('Clientes');
const pTra = perm('Traslados');
const pCfg = perm('Settings');
const pDos = perm('Dosificación y Repartos');
// Pestaña "Producción" del menú. `pPro` ya está tomado por 'Provedores'.
const pCon = perm('Confeccionistas');
const pPrc = perm('Procesos');
const pIns = perm('Insumos');
const pBanco = perm('Banco de piezas');   // su propio permiso, sin todo Insumos (2026-12-20)
const validarEmpleadoInventario = validarCodigoConPermiso('Inventario y Productos', 'administrativo', 'EDIT', 'Tu usuario no tiene permiso para editar productos.');
const validarEmpleadoDosificacion = validarCodigoConPermiso('Dosificación y Repartos', 'administrativo', 'EDIT', 'No tienes permiso para despachar desde dosificación.');
const validarEmpleadoInsumos = validarCodigoConPermiso('Insumos', 'administrativo', 'EDIT', 'Tu usuario no tiene permiso para editar insumos.');
const validarEmpleadoCortes = validarCodigoConPermiso('Procesos', 'administrativo', 'CREATE', 'Tu usuario no tiene permiso para elegir la tela de un corte.');
const validarEmpleadoCompraInsumo = validarCodigoConPermiso('Insumos', 'administrativo', 'CREATE', 'Tu usuario no tiene permiso para crear órdenes de compra.');
import uploadImages, { MAX_IMAGENES } from '../middlewares/uploadImages.js';
import uploadMixed from '../middlewares/uploadMixed.js'; // Importamos el middleware mixto
import { recibirQr } from '../middlewares/uploadQr.js';
import qrUploadRateLimit from '../middlewares/qrUploadRateLimit.js';
import { soloEnDesarrollo } from '../middlewares/soloEnDesarrollo.js';
import apiRateLimit from '../middlewares/apiRateLimit.js';
import { subirComprobantesMovimiento } from '../middlewares/uploadComprobantes.js';
import uploadExcel from '../middlewares/uploadExcel.js';
import { permitirMarcoPropio } from '../middlewares/cabecerasSeguridad.js';


//*********************************[GETS ROUTES]**********************************/

routes.get("/", dashboard);

//TIENDAS
routes.get('/tiendas', pTie('READ'), dashboardStores);
routes.get('/tiendas/new', pTie('CREATE'), newStore);
routes.get('/tiendas/ver/:idPuntoDeVenta', pTie('READ'), verTienda);

// Suelta a mano una caja trabada en cuadre. Va con el mismo permiso que
// editar la tienda: quien puede administrarla puede destrabarle la caja.
routes.post('/tiendas/:idPuntoDeVenta/destrabar-cuadre',
    verificarPermisoSesion('tiendas', 'administrativo', 'EDIT'),
    destrabarCuadreTienda);
routes.get('/tiendas/partials/facturacionHoy/:idPuntoDeVenta', pTie('READ'), billingToday)
routes.get('/tiendas/partials/inventario/:idPuntoDeVenta', pTie('READ'), storeInventory)
routes.get('/tiendas/partials/empleados/:idPuntoDeVenta', pTie('READ'), storeEmployers)
routes.get('/tiendas/partials/documentacion/:idPuntoDeVenta', pTie('READ'), storeDocuments)
routes.get('/tiendas/partials/cierresCaja/:idPuntoDeVenta', pTie('READ'),   storeCierresCaja)
routes.get('/tiendas/partials/traslados/:idPuntoDeVenta', pTie('READ'),     storeTrasladosTienda)

routes.get('/tiendas/editar/:idPuntoDeVenta', pTie('EDIT'), editarTienda);


//INVENTARIOS Y PRODUCTOS.
routes.get('/inventario/ingreso', pInv('CREATE'), dashboardInventorys);
routes.get('/inventario/listado', pInv('READ'), listaProductos);
routes.get('/inventario/exportar', pInv('READ'), exportarProductos);

// ── Editar precios masivamente (botón "Más" del listado) ──
// Tres llaves, en este orden: la sesión puede editar productos (pInv), el código de empleado
// es de quien tiene la sesión (verificarCodigoEmpleadoAdmin, con bloqueo por intentos), y ESE
// empleado tiene el permiso de editar productos (verificarPermisoEmpleado).
routes.get('/json/precios-masivos/familias', pInv('EDIT'), familiasPreciosMasivos);
routes.get('/json/precios-masivos/productos', pInv('EDIT'), productosPreciosMasivos);
routes.get('/api/inventario/empleado/validar/:codigo', pInv('EDIT'), apiRateLimit, validarEmpleadoInventario);
routes.post('/inventario/precios-masivos', pInv('EDIT'),
    verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Inventario y Productos', 'administrativo', 'EDIT'),
    editarPreciosMasivos);
// Fotos por familia: una foto por color, para todas sus tallas (helpers/fotosProducto.js).
routes.get('/inventario/fotos', pInv('EDIT'), homeFotosFamilia);
routes.get('/inventario/fotos/api', pInv('EDIT'), soloDesdeLaApp, familiasFotosJson);
routes.get('/inventario/fotos/api/:idFamilia', pInv('EDIT'), soloDesdeLaApp, fotosFamiliaJson);
routes.post('/inventario/fotos/api/completar-tallas', pInv('EDIT'), completarTallas);
routes.post('/inventario/fotos/api/:idFamilia', pInv('EDIT'), uploadImages.single('foto'), subirFotoColor);
routes.post('/inventario/fotos/api/:idFamilia/quitar', pInv('EDIT'), quitarFotoColor);
routes.post('/inventario/fotos/api/:idFamilia/principal', pInv('EDIT'), elegirPrincipal);
routes.post('/inventario/fotos/api/:idFamilia/mover', pInv('EDIT'), moverFoto);
routes.post('/inventario/fotos/api/:idFamilia/web', pInv('EDIT'), webColor);
routes.post('/inventario/fotos/api/:idFamilia/redactar', pInv('EDIT'), redactarTextos);
routes.post('/inventario/fotos/api/:idFamilia/textos', pInv('EDIT'), guardarTextos);
routes.get('/inventario/ver/:idProducto', pInv('READ'), verProducto)
routes.get('/inventario/editar/:idProducto', pInv('EDIT'), editarProducto)
routes.get('/inventario/batch/', pInv('CREATE'), batchBuyOrder)
routes.post('/inventario/batch/', pInv('CREATE'),
    uploadMixed.fields([{ name: 'facturas', maxCount: 5 }]),
    saveBatchOrder
)
// Todos los códigos de una familia. Va ANTES de la ruta por producto: son dos segmentos
// contra uno, así que no compiten, pero el orden deja explícito cuál es la más específica.
routes.get('/inventario/etiqueta-sku/familia/:idFamilia', pInv('READ'), imprimirEtiquetaSKU)
routes.get('/inventario/etiqueta-sku/:idProducto', pInv('READ'), imprimirEtiquetaSKU)


//ENTIDADES BANCARIAS
routes.get('/bankentities/listado', pBan('READ'), listarEntidades);
routes.post('/bankentities/crear', pBan('CREATE'), crearEntidad);

// CAJAS Y BANCOS — la validación va antes del controlador: un cuerpo inválido no
// llega a tocar la base.
routes.post('/bankentities/cajas/crear', pBan('CREATE'), cajaBancoValidation, crearCajaBanco);

// Perfil de una caja o banco con sus movimientos.
routes.get('/bankentities/cajas/:idCajaBanco', pBan('READ'), verPerfilCajaBanco);

// Aceptar, rechazar o aceptar parcialmente un traslado de efectivo.
//
// Dos middlewares, y hacen falta los dos:
//
//   · verificarCodigoEmpleadoAdmin — QUIÉN toma la decisión. La bitácora tiene que
//     nombrar a una persona, no solo al usuario del panel desde el que se hizo clic.
//     Pero solo comprueba que el código exista y que el empleado no esté suspendido:
//     con eso alcanzaba cualquier código de cualquier tienda, incluido el de un
//     vendedor, para asentar plata en una cuenta del negocio.
//   · verificarPermisoEmpleado('Bancos', …, 'EDIT') — SI ESA PERSONA PUEDE. Aceptar un
//     traslado mueve el saldo de una caja o un banco; es la misma autoridad que se
//     necesita para registrar un movimiento a mano, y por eso pide el recurso Bancos.
routes.post('/bankentities/traslados/:idTraslado/decidir',
    verificarCodigoEmpleadoAdmin,
    verificarPermisoEmpleado('Bancos', 'administrativo', 'EDIT'),
    decidirTrasladoEfectivo);
routes.get('/bankentities/traslados/:idTraslado/pdf', pBan('READ'), getTrasladoPDFAdmin);

// Comprueba el código ANTES de decidir, para no habilitar un botón que el servidor va a
// rechazar. Pasa por apiRateLimit: aunque solo llega un administrador, un código de
// empleado son cinco dígitos y probarlos en bucle no debe salir gratis.
routes.get('/bankentities/empleado/validar/:codigo', pBan('READ'), apiRateLimit, validarEmpleadoBancos);
routes.get('/bankentities/cajas/:idCajaBanco/editar', pBan('EDIT'), getCajaBancoEditar);
routes.post('/bankentities/cajas/:idCajaBanco/editar', pBan('EDIT'), cajaBancoEditValidation, editarCajaBanco);
routes.get('/bankentities/cajas/:idCajaBanco/movimientos', pBan('READ'), getMovimientosCuentaJSON);
routes.get('/bankentities/cajas/:idCajaBanco/movimientos/export', pBan('READ'), exportarMovimientosCuenta);
// Los comprobantes van en memoria antes de subirse a R2, por eso el límite de multer.
// Ingreso o egreso manual. Pide el código de empleado igual que aceptar un traslado: el
// movimiento queda a nombre de una persona, y el código tiene que ser el del usuario con la
// sesión abierta (verificarCodigoEmpleadoAdmin). Va DESPUÉS de multer porque el código
// viaja en el mismo multipart que los comprobantes y antes de eso req.body está vacío.
routes.post('/bankentities/cajas/:idCajaBanco/movimientos', pBan('CREATE'), subirComprobantesMovimiento, verificarCodigoEmpleadoAdmin, crearMovimientoCuenta);
// Comprobante en PDF de un movimiento: sirve tanto para el que se registra a mano acá
// como para el ingreso que genera un abono a crédito.
// `permitirMarcoPropio`: estos tres PDF se imprimen desde un iframe invisible sin abrir
// pestaña (src/js/imprimirPdf.js), y el X-Frame-Options: DENY general lo bloquearía.
routes.get('/bankentities/movimientos/:idMovimiento/tirilla', pBan('READ'), permitirMarcoPropio, getTirillaMovimientoCuenta);
routes.get('/bankentities/detallesEntidad/:idEntidad', pBan('READ'), verDetallesEntidad);
routes.post('/bankentities/editar/:idEntidad', pBan('EDIT'), editarEntidad);

// QR de pago web — solo admin autenticado (la app monta este router detrás de
// rutaProtegida + verificarRol('ADMIN')). El rate limit va antes de multer para
// no gastar ancho de banda ni memoria en subidas que ya están por encima del tope.
routes.get('/bankentities/:idEntidad/qr', pBan('READ'), previewQrEntidad);
routes.post('/bankentities/:idEntidad/qr', pBan('EDIT'), qrUploadRateLimit, recibirQr, subirQrEntidad);
routes.post('/bankentities/:idEntidad/qr/toggle', pBan('EDIT'), toggleQrEntidad);
routes.get('/api/bankentities/:idEntidad/transacciones', pBan('READ'), getTransaccionesEntidad);

//PROVEDORES
routes.get('/provedores/', pPro('READ'), dashboardSupplier);
routes.get('/provedores/new/', pPro('CREATE'), newSupplier);
routes.get('/provedores/ver/:idProveedor', pPro('READ'), verProveedor);
routes.post('/provedores/editar/:idProveedor', pPro('EDIT'), actualizarProveedor);
routes.post('/provedores/:idProveedor/estado', pPro('EDIT'), cambiarEstadoProveedorHandler);
// Ubicación del taller desde su ficha: las mismas acciones que Confeccionistas → Ubicación de talleres.
routes.post('/provedores/:idProveedor/ubicacion', pPro('EDIT'), guardarUbicacionJson);
routes.post('/provedores/:idProveedor/ubicacion/geocodificar', pPro('EDIT'), geocodificarJson);
routes.post('/provedores/:idProveedor/cuentas/:idCuentaBancaria/verificar', pPro('EDIT'), verificarCuentaProveedor);
routes.get('/provedores/documentos/:idDocumento', pPro('READ'), verDocumentoProveedor);
routes.get('/api/provedores/facturas-pendientes', pPro('READ'), getFacturasPendientesProveedores);
routes.get('/api/provedores/factura/:idFacturaPro/detalle', pPro('READ'), getDetalleFacturaPendiente);
routes.post('/api/provedores/factura/:idFacturaPro/abonar', pPro('EDIT'), registrarAbonoProveedor);
routes.get('/api/provedores/abono/:idCuentaPorPagar/tirilla', pPro('READ'), permitirMarcoPropio, getTirillaAbonoProveedor);


//EMPLEADOS
routes.get('/personal', pPer('READ'), dashboardEmployees);
routes.get('/personal/new', pPer('CREATE'), newEmployer);
routes.post('/personal/new', pPer('CREATE'), uploadMixed.fields([
    { name: 'fotoEmpleado', maxCount: 1 },
    { name: 'documentos', maxCount: 10 }
]), saveEmployee);

routes.get('/personal/ver/:idEmpleado', pPer('READ'), verEmpleado);
routes.post('/personal/ver/:idEmpleado', pPer('EDIT'), uploadMixed.fields([
    { name: 'fotoEmpleado', maxCount: 1 },
    { name: 'documentos', maxCount: 10 }
]), actualizarEmpleado);
routes.post('/personal/documentos/eliminar/:idDocumento', pPer('DELETE'), eliminarDocumentoEmpleado);
routes.post('/personal/estado/:idEmpleado', pPer('EDIT'), cambiarEstadoEmpleado);


routes.get('/clientes', pCli('READ'), dashboardCustomers);
routes.get('/clientes/nuevo', pCli('CREATE'), newCliente);
routes.post('/clientes/nuevo', pCli('CREATE'), uploadMixed.fields([{ name: 'documentos', maxCount: 10 }]), saveCliente);
routes.get('/clientes/editar/:idCliente', pCli('EDIT'), editarClienteForm);
routes.post('/clientes/editar/:idCliente', pCli('EDIT'), uploadMixed.fields([{ name: 'documentos', maxCount: 10 }]), updateCliente);
routes.get('/api/clientes/stats', pCli('READ'), getClientesStats);
routes.get('/api/clientes/check-doc/:numero', pCli('READ'), checkDocumentoCliente);
routes.get('/json/clientes/lista', pCli('READ'), filterClientesListJson);
routes.get('/api/clientes/:idCliente/perfil', pCli('READ'),    getClientePerfil);
routes.get('/api/clientes/:idCliente/historial', pCli('READ'), getClienteHistorial);
routes.get('/api/clientes/:idCliente/archivos', pCli('READ'),  getClienteArchivos);
routes.post('/api/clientes/archivos/:idDocumento/eliminar', pCli('DELETE'), eliminarDocumentoCliente);
// Ambas exigen código de empleado (quién autoriza) además del permiso de "Autorizacion de
// creditos" verificado dentro del controlador (si puede). Mismo patrón que
// /bankentities/traslados/:idTraslado/decidir.
routes.post('/api/clientes/:idCliente/credito/otorgar',   pCli('EDIT'), verificarCodigoEmpleadoAdmin, otorgarCreditoCliente);
routes.post('/api/clientes/:idCliente/credito/suspender', pCli('EDIT'), verificarCodigoEmpleadoAdmin, suspenderCreditoCliente);
// Asigna el cupo en CREDITO_DISPONIBLE_CLIENTE (valor en plata). Distinto de arriba: eso
// otorga el permiso general de comprar a crédito, esto fija cuánto.
routes.post('/api/clientes/:idCliente/credito-disponible', pCli('EDIT'), verificarCodigoEmpleadoAdmin, asignarCreditoDisponibleCliente);
// Valida el código de empleado sin ejecutar nada — para habilitar "Continuar" en el modal
// de otorgar crédito antes de dejar pasar al de confirmación.
routes.post('/api/clientes/verificar-codigo-credito', pCli('EDIT'), verificarCodigoEmpleadoAdmin, verificarCodigoEmpleadoCredito);

// ── Panel de estado de crédito de un cliente (reemplaza al modal de suspender cuando el
// cliente ya tiene crédito activo — ver panel-btn-credito en adminClientes.js) ──────────
routes.get('/clientes/:idCliente/credito', pCli('READ'), dashboardClienteCredito);
routes.get('/clientes/:idCliente/credito/informe', pCli('READ'), generarInformeCreditoPDF);
routes.post('/api/clientes/:idCliente/credito/modificar', pCli('EDIT'), verificarCodigoEmpleadoAdmin, modificarCreditoCliente);
// Un abono es plata que entra a una caja o banco, así que pide lo mismo que un movimiento
// manual —cuenta, valor, descripción, fecha, referencia y comprobantes— y viaja como
// multipart. `subirComprobantesMovimiento` va antes del middleware del código de empleado
// porque ese lee `req.body`, que en multipart solo existe después de que multer parsea.
routes.post('/api/clientes/:idCliente/facturas/:idFacturaCliente/abonar', pCli('EDIT'), subirComprobantesMovimiento, verificarCodigoEmpleadoAdmin, abonarFactura);
routes.post('/api/clientes/:idCliente/credito/abono-global', pCli('EDIT'), subirComprobantesMovimiento, verificarCodigoEmpleadoAdmin, abonoGlobalCliente);
// Comprobante en PDF del abono. `:id` acepta el id de un abono puntual o el lote de un
// abono global — el papel que se le entrega al cliente es el mismo documento.
routes.get('/api/clientes/abonos/:id/tirilla', pCli('READ'), permitirMarcoPropio, getTirillaAbonoCliente);

// "Pedidos y Reparto" nunca tuvo pantalla: el lugar del menú lo tomó Traslados.
routes.get('/pedidos', (req, res) => res.redirect('/admin/traslados'));

// Traslados de mercancía. Recibir una devolución de producción pide las dos cosas que pide
// aceptar un traslado de efectivo (ver /bankentities/traslados/:idTraslado/decidir): QUIÉN
// recibe, con su código, y que esa persona tenga permiso sobre Traslados.
routes.get('/traslados', pTra('READ'), paginaTraslados);
routes.get('/api/traslados/controversias', pTra('READ'), listarControversiasJSON);
routes.get('/api/traslados/historial', pTra('READ'), listarHistorialJSON);
routes.get('/api/traslados/empleado/validar/:codigo', pTra('READ'), apiRateLimit, validarEmpleadoTraslados);
routes.get('/api/traslados/:idTraslado', pTra('READ'), detalleTrasladoAdminJSON);
routes.post('/traslados/:idTraslado/recibir-devolucion',
    verificarCodigoEmpleadoAdmin,
    verificarPermisoEmpleado('Traslados', 'administrativo', 'EDIT'),
    recibirDevolucionAdmin);

// Pestaña "Producción": base de los tres módulos, sin recurso propio todavía más allá de
// la carpeta (ver seed/migracionPermisosProduccion.js).
routes.get('/confeccionistas', pCon('READ'), homeConfeccionistas);
routes.get('/confeccionistas/ubicacion', pCon('READ'), homeUbicacionTalleres);
routes.get('/confeccionistas/ubicacion/api', pCon('READ'), soloDesdeLaApp, talleresUbicacionJson);
routes.post('/confeccionistas/ubicacion/api/:idProveedor', pCon('EDIT'), guardarUbicacionJson);
routes.post('/confeccionistas/ubicacion/api/:idProveedor/geocodificar', pCon('EDIT'), geocodificarJson);
routes.get('/confeccionistas/fotos/:idDocumento', pCon('READ'), fotoConfeccionista);
// Procesos es un submenú (ver leftMenu.pug): nuevo antes de la carpeta genérica, igual que
// /insumos/compra va antes del catch-all /insumos/:idMaterial.
routes.get('/procesos/nuevo',                            pPrc('CREATE'), homeProcesosNuevo);
// Órdenes de corte desde el trazo (controller/ordenCorteController.js). Antes del catch-all
// /procesos/:idProceso, si no "cortes" se tomaría como un idProceso; "nuevo" y "analizar"
// antes de :idOrdenCorte. Registrar el corte mueve tela: mismos candados que el ajuste de un
// insumo (sesión con Procesos, código de un empleado de la sesión y ese empleado con Insumos EDIT).
routes.get('/procesos/cortes',                           pPrc('READ'),   homeCortes);
routes.get('/procesos/cortes/nuevo',                     pPrc('CREATE'), homeCorteNuevo);
routes.post('/procesos/cortes/analizar',                 pPrc('CREATE'), recibirDxf, analizarTrazoCorte);
routes.get('/procesos/cortes/rollos',                    pPrc('CREATE'), rollosCorteJson);
routes.post('/procesos/cortes',                          pPrc('CREATE'), recibirDxf, crearCorte);
routes.get('/procesos/cortes/:idOrdenCorte',             pPrc('READ'),   verCorte);
routes.get('/procesos/cortes/:idOrdenCorte/trazo',       pPrc('READ'),   verTrazoCorte);
routes.get('/procesos/cortes/:idOrdenCorte/pdf',         pPrc('READ'),   pdfCorte);
routes.post('/procesos/cortes/:idOrdenCorte/rollos',     pPrc('CREATE'), asignarRollosHandler);
routes.get('/procesos/cortes/empleado/validar/:codigo',  pPrc('CREATE'), apiRateLimit, validarEmpleadoCortes);
routes.post('/procesos/cortes/:idOrdenCorte/separar',    pPrc('CREATE'), verificarCodigoEmpleadoAdmin, separarRollosHandler);
routes.post('/procesos/cortes/:idOrdenCorte/soltar',     pPrc('CREATE'), verificarCodigoEmpleadoAdmin, soltarRollosHandler);
routes.post('/procesos/cortes/:idOrdenCorte/registrar',  pPrc('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), registrarCorteHandler);
routes.post('/procesos/cortes/:idOrdenCorte/cancelar',   pPrc('DELETE'), cancelarCorteHandler);
// Órdenes de producción (controller/ordenProduccionController.js). También antes del
// catch-all /procesos/:idProceso; "nueva" y "revisar-material" antes de :idOrdenProduccion.
routes.get('/procesos/ordenes',                            pPrc('READ'),   homeOrdenesProduccion);
routes.get('/procesos/ordenes/nueva',                      pPrc('CREATE'), homeOrdenProduccionNueva);
routes.post('/procesos/ordenes',                           pPrc('CREATE'), crearOrdenProduccion);
routes.post('/procesos/ordenes/revisar-material',          pPrc('READ'),   revisarMaterialOrden);
routes.get('/procesos/ordenes/:idOrdenProduccion',         pPrc('READ'),   verOrdenProduccion);
routes.get('/procesos/ordenes/:idOrdenProduccion/editar',  pPrc('EDIT'),   homeOrdenProduccionEditar);
routes.post('/procesos/ordenes/:idOrdenProduccion/actualizar', pPrc('EDIT'),   actualizarOrdenProduccion);
routes.post('/procesos/ordenes/:idOrdenProduccion/confirmar',  pPrc('EDIT'),   confirmarOrdenProduccion);
routes.get('/procesos/ordenes/:idOrdenProduccion/confeccionistas/api', pPrc('READ'), soloDesdeLaApp, asignacionConfeccionistasJson);
routes.post('/procesos/ordenes/:idOrdenProduccion/confeccionistas', pPrc('EDIT'), asignarConfeccionistasOrden);
routes.post('/procesos/ordenes/:idOrdenProduccion/cancelar',   pPrc('DELETE'), cancelarOrdenProduccion);
routes.get('/procesos/fichas-confeccion/nueva',           pPrc('CREATE'), homeFichaConfeccionNueva);
// Subida + análisis del DXF (controller/fichaConfeccionDxfController.js).
routes.post('/procesos/fichas-confeccion/dxf',            pPrc('CREATE'), recibirDxf, subirDxfFicha);
routes.get('/procesos/fichas-confeccion/dxf/:idArchivoDxf', pPrc('READ'), estadoDxfFicha);
// Crear/asociar la familia ahí mismo cuando el Style Name del DXF no matcheó ninguna
// (controller/fichaConfeccionDxfController.js crearFamiliaDxf) — mismo permiso de
// escritura del asistente, no el de Inventario y Productos (CREATE de Familia normalmente
// vive del lado del alta de producto, pero acá la dispara el asistente de fichas).
routes.post('/procesos/fichas-confeccion/dxf/:idArchivoDxf/familia', pPrc('CREATE'), crearFamiliaDxf);
// Molde (JPG/PDF) + generación de imagen con IA (controller/fichaConfeccionMoldeController.js).
// El resultado se estira por GET/POST, igual que el DXF — la notificación en vivo cuando
// termina la IA viaja por el SSE que ya existe (/admin/sse, helpers/sseManager.js), no por
// un canal nuevo.
routes.post('/procesos/fichas-confeccion/molde',                       pPrc('CREATE'), recibirMolde, subirMolde);
routes.post('/procesos/fichas-confeccion/molde/:idMolde/generar',      pPrc('CREATE'), iniciarGeneracionMolde);
routes.get('/procesos/fichas-confeccion/molde/intento/:idIntento',     pPrc('READ'),   estadoIntentoMolde);
routes.post('/procesos/fichas-confeccion/molde/intento/:idIntento/aprobar', pPrc('CREATE'), aprobarMoldeIa);
// Video del proceso (controller/fichaConfeccionVideoController.js) — Direct Creator Upload
// de Cloudflare Stream: el navegador nunca sube el archivo por acá, solo pide la URL de
// subida y después confirma/consulta/reintenta por idVideo. Sin multer.
routes.post('/procesos/fichas-confeccion/video/solicitar-subida',  pPrc('CREATE'), solicitarSubidaVideo);
routes.post('/procesos/fichas-confeccion/video/:idVideo/confirmar', pPrc('CREATE'), confirmarSubidaVideo);
routes.get('/procesos/fichas-confeccion/video/:idVideo',           pPrc('READ'),   estadoVideo);
routes.post('/procesos/fichas-confeccion/video/:idVideo/reintentar', pPrc('CREATE'), reintentarVideo);
routes.post('/procesos/fichas-confeccion/video/:idVideo/marcar-error', pPrc('CREATE'), marcarErrorVideo);
// Último paso: junta DXF + molde + colores + videos en un registro y genera el PDF
// (controller/fichaConfeccionController.js).
routes.post('/procesos/fichas-confeccion/finalizar',      pPrc('CREATE'), finalizarFicha);
routes.get('/procesos/fichas-confeccion/:idFicha/pdf',    pPrc('READ'),   verFichaPdf);
routes.get('/procesos/fichas-confeccion/:idFicha/imagen', pPrc('READ'),   imagenFichaConfeccion);
routes.get('/procesos/fichas-confeccion/biblioteca',      pPrc('READ'),   homeFichaConfeccionBiblioteca);
// El listado de la Biblioteca en sí (src/js/fichaConfeccionBiblioteca.js, filtra + pagina
// por fetch) — mismo contrato que /json/productos/ (CLAUDE.md DRY).
routes.get('/json/fichas-confeccion',                     pPrc('READ'),   filterFichaConfeccionListJson);
// "Abrir" desde la Biblioteca — base del editor (controller/fichaConfeccionController.js
// homeFichaConfeccionEditar/actualizarFichaConfeccion). Va DESPUÉS de /biblioteca y antes
// del bare /procesos/fichas-confeccion para que ninguno de los dos caiga en :idFicha.
routes.get('/procesos/fichas-confeccion/:idFicha',        pPrc('READ'),   homeFichaConfeccionEditar);
routes.post('/procesos/fichas-confeccion/:idFicha/actualizar', pPrc('EDIT'), actualizarFichaConfeccion);
routes.get('/procesos/fichas-confeccion/:idFicha/dxf',    pPrc('READ'),   verFichaDxf);
// "Agregar más videos" desde el editor — mismo pipeline de Cloudflare Stream que el
// asistente (controller/fichaConfeccionVideoController.js), solo que asocia a una ficha
// que ya existe en vez de esperar a finalizarFicha.
routes.post('/procesos/fichas-confeccion/:idFicha/videos/:idVideo/asociar', pPrc('EDIT'), asociarVideoFicha);
routes.post('/procesos/fichas-confeccion/:idFicha/videos/:idVideo/eliminar', pPrc('EDIT'), eliminarVideoFicha);
routes.post('/procesos/fichas-confeccion/:idFicha/imagenes', pPrc('EDIT'), asignarImagenFicha);
routes.post('/procesos/fichas-confeccion/:idFicha/familia',  pPrc('EDIT'), asignarFamiliaFicha);
routes.post('/procesos/fichas-confeccion/:idFicha/anular',    pPrc('DELETE'), anularFicha);
routes.post('/procesos/fichas-confeccion/:idFicha/reactivar', pPrc('DELETE'), reactivarFicha);
routes.post('/procesos/fichas-confeccion/:idFicha/borrar',    pPrc('DELETE'), borrarFicha);
routes.get('/procesos/fichas-confeccion',                 pPrc('READ'),   homeFichasConfeccion);
routes.get('/procesos',                                   pPrc('READ'),   homeProcesosListado);
// Tablero de lo cortado (app de React dentro de la pantalla): antes del catch-all :idProceso.
routes.get('/procesos/api/cortadas',                      pPrc('READ'),   soloDesdeLaApp, tableroCortadasJson);
routes.post('/procesos/api/fichas/:idFicha/confirmar-telas', pPrc('EDIT'), confirmarTelasJson);
routes.get('/procesos/api/fichas/:idFicha/pase',  pPrc('READ'), soloDesdeLaApp, vistaPreviaPaseJson);
routes.post('/procesos/api/fichas/:idFicha/pase', pPrc('EDIT'), pasarAConfeccionJson);
// Seguimiento de producción por taller (controller/fichaConfeccionProcesoController.js) —
// nace solo cuando se asigna un confeccionista a una ficha. Va DESPUÉS de las rutas
// literales de /procesos/* de arriba (nuevo, fichas-confeccion/...) para que :idProceso no
// se las coma.
routes.get('/procesos/:idProceso',                        pPrc('READ'),   verProceso);
routes.post('/procesos/:idProceso/avanzar',                pPrc('EDIT'),   avanzarProceso);
routes.post('/procesos/:idProceso/bitacora',                pPrc('EDIT'),   agregarBitacora);
routes.get('/insumos',         pIns('READ'), homeInsumos);
routes.post('/insumos',        pIns('CREATE'), uploadImages.single('imagen'), crearInsumo);
// READ, no CREATE: el catálogo (abajo) ya muestra todos los códigos a cualquiera con lectura,
// así que esta consulta no revela nada nuevo — y la necesita también quien solo tiene EDIT.
routes.get('/insumos/grupos',         pIns('READ'), apiRateLimit, gruposInsumo);
routes.get('/insumos/codigo/:codigo', pIns('READ'), apiRateLimit, codigoInsumoOcupado);
routes.get('/insumos/nombre',         pIns('READ'), apiRateLimit, nombreInsumoOcupado);
routes.get('/insumos/empleado/validar/:codigo', pIns('EDIT'), apiRateLimit, validarEmpleadoInsumos);

// Compra de insumos (orden de compra a un proveedor registrado). Todo antes del catch-all
// /insumos/:idMaterial: si no, Express tomaría "compra" como un id.
routes.get('/insumos/compra', pIns('CREATE'), homeOrdenCompra);
routes.get('/insumos/compra/proveedores', pIns('CREATE'), apiRateLimit, buscarProveedoresOrden);
routes.get('/insumos/compra/proveedores/:idProveedor', pIns('CREATE'), apiRateLimit, verProveedorOrden);
routes.get('/insumos/compra/empleado/validar/:codigo', pIns('CREATE'), apiRateLimit, validarEmpleadoCompraInsumo);
// Alta de un color simple nuevo desde la caja de colores de "Agregar insumo", cuando el
// que hace falta no está en el catálogo (ATRIBUTOS).
routes.post('/insumos/compra/colores', pIns('CREATE'), crearColorSimple);
// "Guardar borrador": solo el permiso de sesión, igual que el alta de un insumo — no pide
// código de empleado porque todavía no compromete nada con el proveedor.
routes.post('/insumos/compra/borrador', pIns('CREATE'), guardarBorradorOrden);
// "Crear orden de compra": mismo triple candado que editar/suspender un insumo — acá sí es
// imperativo el código de un empleado con permiso de CREATE sobre Insumos.
routes.post('/insumos/compra', pIns('CREATE'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'CREATE'), crearOrdenCompra);

// Historial de compras: solo consulta, READ alcanza (ver una orden no es crearla).
routes.get('/insumos/compra/historial', pIns('READ'), homeHistorialCompras);
routes.get('/insumos/banco-piezas',      pBanco('READ'), homeBancoPiezas);
// Dentro de la carpeta del permiso (permisosAdmin.js abre las páginas por carpeta).
routes.get('/insumos/banco-piezas/api',  pBanco('READ'), soloDesdeLaApp, bancoPiezasJson);
routes.get('/insumos/compra/historial/json', pIns('READ'), apiRateLimit, historialComprasJson);

// Detalle/edición de UNA orden ya creada — registradas al final del bloque de "compra"
// para no competir con las rutas literales de arriba (:idOrdenCompra es un comodín de 3
// segmentos, igual forma que /insumos/compra/proveedores o /insumos/compra/historial).
// Ver PDF es solo lectura (pIns('READ')); cambiar estado/notas/fecha/insumos reutiliza el
// mismo candado que editar un insumo: permiso de EDIT de la sesión acá, código de un
// empleado de esa sesión (validarEmpleadoInsumos) y que ESE empleado tenga EDIT sobre
// Insumos (verificarPermisoEmpleado) — ver CLAUDE.md §5.1 y el patrón ya usado abajo para
// editarInsumo/cambiarEstadoInsumo.
routes.get('/insumos/compra/:idOrdenCompra', pIns('READ'), verOrdenCompra);
routes.get('/insumos/compra/:idOrdenCompra/pdf', pIns('READ'), pdfOrdenCompra);
routes.get('/insumos/compra/:idOrdenCompra/despacho/etiquetas', pIns('READ'), etiquetasDespacho);
routes.get('/insumos/compra/:idOrdenCompra/empleado/validar/:codigo', pIns('EDIT'), apiRateLimit, validarEmpleadoInsumos);
routes.post('/insumos/compra/:idOrdenCompra', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), guardarEdicionOrden);
// "Convertir a orden de compra": acción propia con su propio candado — no es un campo más
// de guardarEdicionOrden (ver el comentario en el controlador).
routes.post('/insumos/compra/:idOrdenCompra/convertir', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), convertirACompra);
// "Recibir orden": mismo candado — confirmar qué y cuánto llegó compromete el inventario
// igual que crear la orden.
routes.post('/insumos/compra/:idOrdenCompra/recibir', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), recibirOrden);
// Portal de proveedores (CLAUDE.md §6.3): enviar o reenviar el enlace de la orden, y
// desactivarlo. No mueven inventario ni dinero: basta el permiso de editar insumos.
routes.post('/insumos/compra/:idOrdenCompra/portal/enviar', pIns('EDIT'), enviarEnlaceProveedor);
routes.post('/insumos/compra/:idOrdenCompra/portal/revocar', pIns('EDIT'), revocarEnlaceProveedor);
routes.post('/insumos/compra/:idOrdenCompra/portal/copiar', pIns('EDIT'), copiarEnlaceProveedor);

// Etiquetas de rollos de tela: antes de /insumos/:idMaterial por si algún día ese catch-all
// gana más segmentos.
routes.get('/insumos/rollos/etiquetas', pIns('READ'), etiquetasRollos);
routes.get('/insumos/:idMaterial', pIns('READ'), verInsumo);

// Editar datos básicos y suspender/reactivar: mismo triple candado que "Editar precios
// masivamente" (CLAUDE.md §6) — permiso de EDIT de la sesión (acá), código de un empleado de
// esa sesión y que ESE empleado tenga EDIT sobre Insumos. "Eliminar" nunca es un DELETE
// (CLAUDE.md §6): /estado solo cambia MATERIAL.activo.
routes.put('/insumos/:idMaterial', pIns('EDIT'), uploadImages.single('imagen'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), editarInsumo);
// Ajuste de inventario por conteo físico (entrada o salida), mismos candados que editar.
routes.post('/insumos/:idMaterial/ajuste', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), ajustarExistenciaInsumo);
// Rollos de tela (controller/rollosTelaController.js): mismos candados que el ajuste.
routes.post('/insumos/:idMaterial/rollos/tender', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), tenderRollosMaterial);
routes.post('/insumos/rollos/:idRollo/adelantar-reposo', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), adelantarReposoRollo);
routes.post('/insumos/rollos/:idRollo/deshacer-tendido', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), deshacerTendidoRollo);
routes.post('/insumos/:idMaterial/estado', pIns('EDIT'), verificarCodigoEmpleadoAdmin, verificarPermisoEmpleado('Insumos', 'administrativo', 'EDIT'), cambiarEstadoInsumo);

routes.get('/configuracion', pCfg('READ'), dashboardSettings);
routes.get('/configuracion/importaciones', pCfg('READ'), formularioImportaciones);
routes.get('/configuracion/importaciones/plantilla', pCfg('READ'), descargarPlantillaImportacion);
routes.post('/configuracion/importaciones',
    pCfg('CREATE'),
    uploadExcel.single('archivo'),
    procesarImportacionExcel);

// Importación de clientes desde el export de EFFI. Mismo orden de middlewares que la de productos.
routes.get('/configuracion/clientes', pCfg('READ'), formularioImportarClientes);
routes.get('/configuracion/clientes/plantilla', pCfg('READ'), descargarPlantillaClientes);
routes.post('/configuracion/clientes',
    pCfg('CREATE'),
    uploadExcel.single('archivo'),
    procesarImportacionClientes);




//****************[POST]**********************/
routes.post('/tiendas/new/', pTie('CREATE'), saveStoreBasic)


routes.post('/inventario/ingreso',
    uploadImages.array('imagenes', MAX_IMAGENES),
    pInv('CREATE'),
    productBasicValidation,
    saveProduct
);

// RUTA PARA GUARDAR PROVEDOR
routes.post('/provedores/new', pPro('CREATE'),
    uploadMixed.array('documentos', 10), // Usamos el nuevo middleware
    saveSupplier
);


//Ruta para la dosificacion
routes.get('/dosificaciones/', pDos('READ'), homeDose); //DASHBOARD
routes.get('/dosificaciones/new/', pDos('CREATE'), newDose);//Load paginna guardar
routes.post('/dosificaciones/guardar', pDos('CREATE'), guardarDosificacion)
routes.get('/dosificaciones/ver/:idDosificacion', pDos('READ'), verDosificacion)
routes.post('/dosificaciones/trasladar', pDos('EDIT'), verificarCodigoEmpleadoAdmin, trasladarPacks);
routes.get('/api/dosificaciones/empleado/validar/:codigo', pDos('READ'), apiRateLimit, validarEmpleadoDosificacion);


routes.post('/inventario/editar/:idProducto',
    uploadImages.array('imagenes', MAX_IMAGENES),
    pInv('EDIT'),
    productBasicValidation,
    saveProduct);


/************************[JSON]******************************/

routes.use('/json', apiRateLimit);
routes.use('/api', apiRateLimit);

//- Consultas de referencia y de unicidad. Quedan SIN permiso de módulo a propósito: las
//- usan los formularios de casi todos los módulos —municipios en la ficha de un cliente y
//- en la de una tienda, la verificación de SKU al crear un producto— y atarlas a un
//- recurso rompería el formulario del módulo vecino. No exponen datos de negocio: devuelven
//- catálogos públicos o un sí/no de "este valor ya está usado".
routes.get('/json/municipios/:departamentoId', municipiosJson)
routes.get('/json/categorias/:idCategoria', categoriasJson);
routes.get('/json/sku/:checkSku', skuJson);
// Sugerencia de familia mientras se escribe el nombre del producto (querystring, no params:
// el nombre lleva espacios y acentos).
routes.get('/json/familia/sugerencias', pInv('READ'), familiaSugerenciasJson);
routes.get('/json/productos/', pInv('READ'), filterProductListJson)
routes.get('/json/imageProduct/:idProducto', pInv('READ'), jsonImageProduct)
routes.get('/json/unicidad/:tipo/:valor', jsonUnicidad)
routes.get('/json/personal/documento/:tipo/:numero', pPer('READ'), checkDocumentoPersonal);
routes.get('/json/personal/email/:email', pPer('READ'), checkEmailPersonal);
routes.get('/json/personal/lista', pPer('READ'), filterEmployeeListJson);
routes.get('/json/permisos/recursos/:tipo', pPer('READ'), jsonPermisosRecursos);
routes.get('/json/permisos/acciones', pPer('READ'), jsonPermisosAcciones);
routes.get('/json/provedores/', pPro('READ'), filterSupplierListJson);
routes.get('/json/inventario-tienda/:idPuntoDeVenta', pTie('READ'), filterStoreInventoryJson);
routes.get('/json/tiendas/', async (req, res) => {
    const tiendas = await PuntosDeVenta.findAll({ attributes: ['idPuntoDeVenta', 'nombreComercial'] });
    res.json(tiendas);
});

// SSE admin
routes.get('/sse', adminSseConnect);

// Stats tiendas hoy
routes.get('/api/tiendas/stats-hoy', pTie('READ'), getTiendasStatsHoy);
routes.get('/api/personal/:idEmpleado/stats-mes', pPer('READ'), getStatsVendedorMes);
routes.get('/api/tiendas/:idPuntoDeVenta/stats-hoy-detalle', pTie('READ'), getTiendaStatsHoyDetalle);
// Detalle de la tarjeta "Egresos y Traslados" de la ficha de la tienda (?fecha=).
routes.get('/api/tiendas/:idPuntoDeVenta/egresos-dia', pTie('READ'), getEgresosDiaTienda);
routes.get('/api/tiendas/:idPuntoDeVenta/facturas', pTie('READ'), getFacturasJSON);
routes.get('/api/tiendas/:idPuntoDeVenta/facturas/export', pTie('READ'), exportarFacturasTienda);
routes.get('/api/tiendas/:idPuntoDeVenta/cajas-abiertas', pTie('READ'), getCajasAbiertasPorFecha);
routes.post('/api/tiendas/:idPuntoDeVenta/autorizar-factura-extemporanea', pTie('EDIT'), verificarCodigoEmpleadoAdmin, autorizarFacturaExtemporanea);
routes.get('/api/tiendas/:idPuntoDeVenta/cajas-cerradas', pTie('READ'), getCajasCerradasAdmin);
routes.get('/api/tiendas/:idPuntoDeVenta/cierres-lista', pTie('READ'),  getCierresCajaListaJSON);
routes.get('/api/tiendas/:idPuntoDeVenta/cierre/:idCajaTienda', pTie('READ'),           getCierreCajaDatosJSON);
routes.get('/api/tiendas/:idPuntoDeVenta/cierre/:idCajaTienda/facturas', pTie('READ'),  getCierreFacturasJSON);
routes.get('/api/tiendas/:idPuntoDeVenta/cierre/:idCajaTienda/egresos', pTie('READ'),   getCierreEgresosJSON);
routes.get('/api/tiendas/:idPuntoDeVenta/traslados', pTie('READ'),      getTrasladosTiendaJSON);
routes.get('/tiendas/:idPuntoDeVenta/cuadre/:idCajaTienda/pdf', pTie('READ'), getAdminCuadrePDF);
routes.get('/api/tiendas/:idPuntoDeVenta/pagos-hoy/:metodoPago', pTie('READ'), getPagosHoyPorMetodo);
routes.get('/api/tiendas/:idPuntoDeVenta/documentos', pTie('READ'),                           getTiendaDocumentos);
routes.post('/api/tiendas/:idPuntoDeVenta/documentos/subir', pTie('EDIT'), uploadMixed.array('documentos', 10), subirDocumentoTienda);
routes.post('/api/tiendas/documentos/:idDocumento/eliminar', pTie('DELETE'),                    eliminarDocumentoTienda);
routes.get('/api/factura/:id/tirilla', pTie('READ'), getTirillaPDF);

// API CHECKS
routes.get('/api/check-nit/:nit', checkNitSupplier);
routes.get('/api/inventario/:idProducto/stock-total', pInv('READ'), stockTotalProducto);
routes.get('/api/inventario/:idProducto/unidades-vendidas', pInv('READ'), unidadesVendidasProducto);
routes.get('/api/inventario/:idProducto/dias-inventario', pInv('READ'), diasInventarioProducto);
routes.get('/api/inventario/:idProducto/stock-por-tienda', pInv('READ'), stockPorTiendaProducto);
routes.get('/api/inventario/:idProducto/historial-precios', pInv('READ'), historialPreciosProducto);
routes.get('/api/inventario/:idProducto/ventas-historico', pInv('READ'), ventasHistoricoProducto);
routes.get('/api/inventario/:idProducto/ventas-por-tienda', pInv('READ'), ventasPorTiendaProducto);
routes.post('/api/inventario/:idProducto/traslado', pInv('EDIT'), trasladarProductoAdmin);
// Solo existe en desarrollo (NODE_ENV=development): en producción responde 404.
routes.post('/api/inventario/:idProducto/eliminar', soloEnDesarrollo, pInv('DELETE'), eliminarProductoDesarrollo);


// DASHBOARD PRINCIPAL
routes.get('/api/dashboard/stock-bajo-global', pInv('READ'),    getStockBajoGlobal);
routes.get('/api/dashboard/stock-bajo-por-tienda', pInv('READ'), getStockBajoPorTienda);
routes.get('/api/dashboard/ventas-pdv-30d', pTie('READ'),        getVentasPdv30d);
routes.get('/api/dashboard/cartera-urgente', pPro('READ'),       getCarteraUrgente);

routes.get('/api/dosificaciones/stats-global', pDos('READ'), widgetGlobales);
routes.get('/api/pack/:idPack/historial', pDos('READ'), historialPack);

routes.get('/api/dosificaciones/productos/:id', pDos('READ'), obtenerProductosPorDose);
routes.get('/api/dosificaciones/metadata/:id', pDos('READ'), obtenerMetadataDose);
routes.get('/dosificaciones/etiquetas/unica/:idPack/', pDos('READ'), imprimirEtiquetasPorPack);
routes.get('/dosificaciones/comprobante/:idTraslado', pDos('READ'), imprimirComprobanteTraslado);
routes.get('/dosificaciones/guia/:idDosificacion', pDos('READ'), imprimirGuiaEmpaque);

routes.get('/dosificaciones/etiquetas/:idDosificacion/:numLote', pDos('READ'), imprimirEtiquetasLote);
// Sin :numLote, el mismo handler saca las etiquetas de todos los lotes de la dosificación.
routes.get('/dosificaciones/etiquetas/:idDosificacion', pDos('READ'), imprimirEtiquetasLote);
routes.get('/api/dosificaciones/:query', pDos('READ'), obtenerDosificacionesPaginadas)


export default routes