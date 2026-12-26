import Usuarios from './Usuarios.js'
import RecuperacionContrasena from './RecuperacionContrasena.js'
import Departamentos from './Departamentos.js'
import Municipios from './Municipios.js'
import PuntosDeVenta from './PuntosDeVenta.js'
import RegimenFacturacion from './RegimenFacturacion.js'
import Categorias from './Categorias.js'
import Atributos from './Atributos.js'
import VariacionesProducto from './VariacionesProducto.js'
import Productos from './Productos.js'
import Familia from './Familia.js'
import ReservasCarrito from './ReservasCarrito.js'
import Imagenes from './imagenes.js'; import Documentacion from './Documentacion.js'
import Provedores from './Provedores.js'; import CategoriasDeProvedores from './CategoriasDeProvedores.js'
import ProvedoresCuentasBancarias from './ProvedoresCuentasBancarias.js'
import Traslados from './Traslados.js'; import DetalleTraslados from './DetalleTraslados.js'
import InsidenciaTraslado from './InsidenciasTraslados.js'
import Egresos from './Egresos.js'
import DetallesFacturaProvedores from './DetallesFacturaProvedores.js'
import CuentasPorPagar from './CuentasPorPagar.js'
import PermisosRecursos from './PermisosRecursos.js'
import PermisosAcciones from './PermisosAcciones.js'
import UserPermisos from './UserPermisos.js'

import Stock from './Stock.js'

import FacturaProveedores from './FacturaProvedores.js'
import AbonosProveedores from './abonoProvedores.js'

import Dosificaciones from './Dosificaciones.js';
import Pack from './Packs.js';
import DetallesPack from './DetallesPack.js'

import Empleados from './Empleados.js'
import Clientes from './Clientes.js'
import ClientesCreditoHistorial from './ClientesCreditoHistorial.js'
import CreditoDisponibleCliente from './CreditoDisponibleCliente.js'
import CreditoDisponibleClienteHistorial from './CreditoDisponibleClienteHistorial.js'
import AbonoClienteCreditos from './AbonoClienteCreditos.js'
import ClientesTributario from './ClientesTributario.js'
import ClientesUbicacion from './ClientesUbicacion.js'
import ClientesRegistroWeb from './ClientesRegistroWeb.js'
import ProvedoresRegistroWeb from './ProvedoresRegistroWeb.js'
import ProductosCambiosPrecio from './ProductosCambiosPrecio.js'
import ProductoSinExistencia from './ProductoSinExistencia.js'
import ProductoEstado from './ProductoEstado.js'
import Material from './Material.js'
import OrdenesCompra from './OrdenesCompra.js'
import DetallesOrdenCompra from './DetallesOrdenCompra.js'
import InsumoCapa from './InsumoCapa.js'
import InsumoMovimiento from './InsumoMovimiento.js'
import MaterialPresentacion from './MaterialPresentacion.js'
import OrdenesCompraHistorial from './OrdenesCompraHistorial.js'
import FichaConfeccionDxf from './FichaConfeccionDxf.js'
import FichaConfeccionDxfMaterial from './FichaConfeccionDxfMaterial.js'
import FichaConfeccionMolde from './FichaConfeccionMolde.js'
import FichaConfeccionMoldeIaIntento from './FichaConfeccionMoldeIaIntento.js'
import FichaConfeccionVideo from './FichaConfeccionVideo.js'
import FichaConfeccion from './FichaConfeccion.js'
import FichaConfeccionColor from './FichaConfeccionColor.js'
import FichaConfeccionInsumo from './FichaConfeccionInsumo.js'
import FichaConfeccionTaller from './FichaConfeccionTaller.js'
import FichaConfeccionTallerColor from './FichaConfeccionTallerColor.js'
import FichaConfeccionProceso from './FichaConfeccionProceso.js'
import FichaConfeccionProcesoHistorial from './FichaConfeccionProcesoHistorial.js'
import FichaConfeccionEstado from './FichaConfeccionEstado.js'
import ProvedorEstado from './ProvedorEstado.js'
import OrdenCompraAcceso from './OrdenCompraAcceso.js'
import DespachoProveedor from './DespachoProveedor.js'
import DespachoProveedorRollo from './DespachoProveedorRollo.js'
import DespachoProveedorEstado from './DespachoProveedorEstado.js'
import FichaConfeccionProcesoBitacora from './FichaConfeccionProcesoBitacora.js'
import OrdenProduccion from './OrdenProduccion.js'
import OrdenProduccionCantidad from './OrdenProduccionCantidad.js'
import OrdenProduccionInsumo from './OrdenProduccionInsumo.js'
import OrdenProduccionInsumoColor from './OrdenProduccionInsumoColor.js'
import OrdenProduccionEstado from './OrdenProduccionEstado.js'
import OrdenProduccionTaller from './OrdenProduccionTaller.js'
import OrdenProduccionTallerCantidad from './OrdenProduccionTallerCantidad.js'
import InsumoRollo from './InsumoRollo.js'
import MesaCorte from './MesaCorte.js'
import InsumoRolloEstado from './InsumoRolloEstado.js'
import FichaConfeccionDxfPieza from './FichaConfeccionDxfPieza.js'
import OrdenCorte from './OrdenCorte.js'
import OrdenCorteReferencia from './OrdenCorteReferencia.js'
import OrdenCortePieza from './OrdenCortePieza.js'
import OrdenCorteRollo from './OrdenCorteRollo.js'
import OrdenCorteRolloPieza from './OrdenCorteRolloPieza.js'
import OrdenCorteEstado from './OrdenCorteEstado.js'
import CajaTienda from './CajaTienda.js'
import CajasYBancos from './CajasYBancos.js'
import MovimientosCajasBancos from './MovimientosCajasBancos.js'
import PucEgresos from './PucEgresos.js'
import TrasladoEfectivo from './TrasladoEfectivo.js'
import TrasladoEfectivoHistorial from './TrasladoEfectivoHistorial.js'
import Entidades from './Entidades.js'
import EntidadesQrHistorial from './EntidadesQrHistorial.js'
import FacturaClientes from './FacturaClientes.js'
import DetallesFactura from './DetallesFactura.js'
import DetallesImpuestosFacturaCliente from './DetallesImpuestosFacturaCliente.js'
import DetallesPagosFactura from './DetallesPagosFactura.js'
import BannersWeb from './BannersWeb.js'
import CenefasWeb from './CenefasWeb.js'
import SeccionesWeb from './SeccionesWeb.js'
import PopupWeb from './PopupWeb.js'
import Interesados from './Interesados.js'
import EtiquetasWeb from './EtiquetasWeb.js'
import PaginasWeb from './PaginasWeb.js'
import VisitantesWeb from './VisitantesWeb.js'
import VisitasProducto from './VisitasProducto.js'
import PedidosWeb from './PedidosWeb.js'
import PedidosWebHistorialEstado from './PedidosWebHistorialEstado.js'
import Secuencias from './Secuencias.js'
import DetallesPedidoWeb from './DetallesPedidoWeb.js'
import PagosPedidoWeb from './PagosPedidoWeb.js'
//ASOCIACIONES

// Una familia agrupa las variantes del mismo artículo. El nombre vive en FAMILIA;
// PRODUCTOS solo referencia la fila, así renombrarla no toca ningún producto.
Familia.hasMany(Productos, {
  as: 'productos',
  foreignKey: 'idFamilia'
});

Productos.belongsTo(Familia, {
  as: 'familia',
  foreignKey: 'idFamilia'
});

// Intenciones de compra vivas (carrito web / orden de POS) sobre un producto.
// Con qué cuenta se pagó un egreso, cuando no fue en efectivo. Es la misma tabla que
// usan los pagos de las facturas, para que el cuadre hable de las mismas entidades.
Entidades.hasMany(Egresos,   { as: 'egresos', foreignKey: 'idEntidad' });
Egresos.belongsTo(Entidades, { as: 'entidad', foreignKey: 'idEntidad' });

// Destino del efectivo cuando el egreso es un traslado a una cuenta propia.
CajasYBancos.hasMany(Egresos,   { as: 'egresosRecibidos', foreignKey: 'idCajaBanco' });
Egresos.belongsTo(CajasYBancos, { as: 'cajaBancoDestino', foreignKey: 'idCajaBanco' });

// ── TRASLADOS DE EFECTIVO ────────────────────────────────────────────────────
// El documento del traslado cuelga de todo lo que interviene: la tienda que envía, el
// turno de caja del que salió, los dos empleados, la cuenta destino y —cuando se
// acepta— el movimiento que asentó la plata.
PuntosDeVenta.hasMany(TrasladoEfectivo,   { as: 'trasladosEfectivo', foreignKey: 'idTiendaOrigen' });
TrasladoEfectivo.belongsTo(PuntosDeVenta, { as: 'tiendaOrigen',      foreignKey: 'idTiendaOrigen' });

CajasYBancos.hasMany(TrasladoEfectivo,   { as: 'trasladosRecibidos', foreignKey: 'idCajaBanco' });
TrasladoEfectivo.belongsTo(CajasYBancos, { as: 'cajaBancoDestino',   foreignKey: 'idCajaBanco' });

// Dos alias distintos para EMPLEADOS: quien despacha y quien recibe no son la misma
// persona, y el comprobante tiene que poder nombrar a las dos.
Empleados.hasMany(TrasladoEfectivo,   { as: 'trasladosEnviados',  foreignKey: 'idEmpleadoEnvia' });
TrasladoEfectivo.belongsTo(Empleados, { as: 'empleadoEnvia',      foreignKey: 'idEmpleadoEnvia' });
Empleados.hasMany(TrasladoEfectivo,   { as: 'trasladosRecibidos', foreignKey: 'idEmpleadoRecibe' });
TrasladoEfectivo.belongsTo(Empleados, { as: 'empleadoRecibe',     foreignKey: 'idEmpleadoRecibe' });

CajaTienda.hasMany(TrasladoEfectivo,   { as: 'trasladosEfectivo', foreignKey: 'idCajaTienda' });
TrasladoEfectivo.belongsTo(CajaTienda, { as: 'cajaTienda',        foreignKey: 'idCajaTienda' });

TrasladoEfectivo.belongsTo(MovimientosCajasBancos, { as: 'movimiento', foreignKey: 'idMovimiento' });
// El sobrante tiene su propio movimiento: dos alias distintos sobre la misma tabla porque
// son dos hechos distintos del mismo traslado.
TrasladoEfectivo.belongsTo(MovimientosCajasBancos, { as: 'movimientoExcedente', foreignKey: 'idMovimientoExcedente' });

// El egreso que descuenta el cajón por este traslado. Uno solo: un traslado saca la
// plata del cajón una vez. El egreso es lo que ve el cuadre de caja; el traslado es el
// documento que viaja hasta que alguien lo acepta.
TrasladoEfectivo.hasOne(Egresos,    { as: 'egreso',           foreignKey: 'idTrasladoEfectivo' });
Egresos.belongsTo(TrasladoEfectivo, { as: 'trasladoEfectivo', foreignKey: 'idTrasladoEfectivo' });

// La bitácora del traslado: varios pasos por envío, en orden.
TrasladoEfectivo.hasMany(TrasladoEfectivoHistorial,   { as: 'historial', foreignKey: 'idTrasladosEfectivo' });
TrasladoEfectivoHistorial.belongsTo(TrasladoEfectivo, { as: 'traslado',  foreignKey: 'idTrasladosEfectivo' });
TrasladoEfectivoHistorial.belongsTo(Empleados,        { as: 'empleado',  foreignKey: 'idEmpleado' });

// ── CAJAS Y BANCOS ↔ SUS MOVIMIENTOS ─────────────────────────────────────────
// El saldo de una caja no se guarda en ninguna columna: se calcula sumando sus
// movimientos. Así el saldo nunca puede contradecir al libro que lo respalda.
CajasYBancos.hasMany(MovimientosCajasBancos, { as: 'movimientos', foreignKey: 'idCajaBanco' });
MovimientosCajasBancos.belongsTo(CajasYBancos, { as: 'cajaBanco',  foreignKey: 'idCajaBanco' });

// Quién registró cada movimiento. EMPLEADOS es paranoid: un empleado despedido sigue
// apareciendo como autor del movimiento que hizo.
Empleados.hasMany(MovimientosCajasBancos, { as: 'movimientosCaja', foreignKey: 'idEmpleado' });
MovimientosCajasBancos.belongsTo(Empleados, { as: 'empleado',       foreignKey: 'idEmpleado' });

Productos.hasMany(ReservasCarrito, { as: 'reservas', foreignKey: 'idProducto' });
ReservasCarrito.belongsTo(Productos, { as: 'producto', foreignKey: 'idProducto' });
ReservasCarrito.belongsTo(PuntosDeVenta, { as: 'puntoDeVenta', foreignKey: 'idPuntoDeVenta' });

Productos.hasMany(Imagenes, {
  as: 'imagenes',
  foreignKey: 'idProducto'
});

Imagenes.belongsTo(Productos, {
  as: 'producto',
  foreignKey: 'idProducto'
});


// Cuentas bancarias de un proveedor (a dónde se le paga).
Provedores.hasMany(ProvedoresCuentasBancarias, { foreignKey: 'idProveedor', as: 'cuentasBancarias', onDelete: 'CASCADE' });
ProvedoresCuentasBancarias.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor', onDelete: 'CASCADE' });

Provedores.belongsToMany(CategoriasDeProvedores, {
  through: 'PROVEDOR_CATEGORIAS',
  foreignKey: 'idProveedor',
  otherKey: 'idCategoria',
  as: 'categorias', // Alias útil para consultas (include)
  onDelete: 'CASCADE'
});

CategoriasDeProvedores.belongsToMany(Provedores, {
  through: 'PROVEDOR_CATEGORIAS',
  foreignKey: 'idCategoria',
  otherKey: 'idProveedor',
  onDelete: 'CASCADE'
});


// 1. Relación Dosificación -> Packs
Dosificaciones.hasMany(Pack, { foreignKey: 'idDosificacion' });
Pack.belongsTo(Dosificaciones, { foreignKey: 'idDosificacion' });

// 2. Relación Pack -> DetallesPack
Pack.hasMany(DetallesPack, { foreignKey: 'idPack' });
DetallesPack.belongsTo(Pack, { foreignKey: 'idPack' });

// 3. Relación DetallesPack -> Producto (Relación doble vía)
DetallesPack.belongsTo(Productos, { as: 'producto', foreignKey: 'idProducto', targetKey: 'idProducto' });
Productos.hasMany(DetallesPack, { foreignKey: 'idProducto' });



Stock.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto' });
Productos.hasMany(Stock, { foreignKey: 'idProducto', as: 'existencias' });
// Bitácora de precios: sin FK en la base (constraints: false). Es append-only y un producto
// que se borrara no puede quedar trabado por su historial, ni el historial perderse con él.
Productos.hasMany(ProductosCambiosPrecio, { foreignKey: 'idProducto', as: 'cambiosPrecio', constraints: false });
ProductosCambiosPrecio.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto', constraints: false });

Stock.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoVenta', as: 'ubicacion' });
PuntosDeVenta.hasMany(Stock, { foreignKey: 'idPuntoVenta', as: 'inventario' });

Stock.belongsTo(Pack, { foreignKey: 'idPack', as: 'packOrigen' });
Pack.hasMany(Stock, { foreignKey: 'idPack', as: 'stocksGenerados' });

Stock.belongsTo(FacturaProveedores, { foreignKey: 'idFacturaPro', as: 'factura' });
FacturaProveedores.hasMany(Stock, { foreignKey: 'idFacturaPro', as: 'ingresos' });


FacturaProveedores.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoVentaDestino', as: 'destino' });

// Un Traslado tiene muchos detalles
Traslados.hasMany(DetalleTraslados, { foreignKey: 'idTraslado', as: 'items' });
DetalleTraslados.belongsTo(Traslados, { foreignKey: 'idTraslado' });

// Relaciones de Origen y Destino (Puntos de Venta)
Traslados.belongsTo(PuntosDeVenta, { foreignKey: 'idOrigen', as: 'origen' });
Traslados.belongsTo(PuntosDeVenta, { foreignKey: 'idDestino', as: 'destino' });

// Relaciones del Detalle
DetalleTraslados.belongsTo(Pack, { foreignKey: 'idPack', as: 'pack' });
DetalleTraslados.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto' });

// Insidencias
Traslados.hasMany(InsidenciaTraslado, { foreignKey: 'idTraslado', as: 'insidencias' });
InsidenciaTraslado.belongsTo(Traslados, { foreignKey: 'idTraslado' });
InsidenciaTraslado.belongsTo(DetalleTraslados, { foreignKey: 'idDetalleTraslado', as: 'detalle' });
InsidenciaTraslado.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });

// Clientes
Clientes.hasMany(ClientesTributario, { foreignKey: 'idCliente', as: 'tributario' });
ClientesTributario.belongsTo(Clientes, { foreignKey: 'idCliente' });

Clientes.hasMany(ClientesUbicacion, { foreignKey: 'idCliente', as: 'ubicaciones' });
ClientesUbicacion.belongsTo(Clientes, { foreignKey: 'idCliente' });

// Constancia del registro desde el formulario público (autorizaciones Ley 1581)
// RESTRICT y no CASCADE: MySQL no dispara triggers en un borrado en cascada, así que con
// CASCADE borrar un cliente se llevaría la constancia sin que el trigger lo impida.
Clientes.hasMany(ClientesRegistroWeb, { foreignKey: 'idCliente', as: 'registrosWeb', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
ClientesRegistroWeb.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
// Mismo criterio para el registro web de proveedores: RESTRICT, porque MySQL no dispara
// triggers en un borrado en cascada y la constancia es append-only.
Provedores.hasMany(ProvedoresRegistroWeb, { foreignKey: 'idProveedor', as: 'registrosWeb', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
ProvedoresRegistroWeb.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });

// Caja tienda
Empleados.hasMany(CajaTienda, { foreignKey: 'idEmpleadoApertura', as: 'cajasApertura' });
CajaTienda.belongsTo(Empleados, { foreignKey: 'idEmpleadoApertura', as: 'empleadoApertura' });

Empleados.hasMany(CajaTienda, { foreignKey: 'idEmpleadoCierre', as: 'cajasCierre' });
CajaTienda.belongsTo(Empleados, { foreignKey: 'idEmpleadoCierre', as: 'empleadoCierre' });

PuntosDeVenta.hasMany(CajaTienda, { foreignKey: 'idPuntoDeVenta', as: 'cajas' });
CajaTienda.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoDeVenta', as: 'puntoDeVenta' });

// Facturación clientes
Clientes.hasMany(FacturaClientes, { foreignKey: 'idCliente', as: 'facturas' });
FacturaClientes.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente' });

RegimenFacturacion.hasMany(FacturaClientes, { foreignKey: 'idRegimenFacturacion', as: 'facturas' });
FacturaClientes.belongsTo(RegimenFacturacion, { foreignKey: 'idRegimenFacturacion', as: 'regimen' });

PuntosDeVenta.hasMany(FacturaClientes, { foreignKey: 'idPuntoDeVenta', as: 'facturas' });
FacturaClientes.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoDeVenta', as: 'puntoDeVenta' });

Empleados.hasMany(FacturaClientes, { foreignKey: 'idEmpleado', as: 'facturas' });
FacturaClientes.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'vendedor' });

FacturaClientes.hasMany(DetallesFactura, { foreignKey: 'idFacturaCliente', as: 'detalles' });
DetallesFactura.belongsTo(FacturaClientes, { foreignKey: 'idFacturaCliente', as: 'factura' });

DetallesFactura.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto' });
Productos.hasMany(DetallesFactura, { foreignKey: 'idProducto', as: 'lineasFactura' });

FacturaClientes.hasMany(DetallesImpuestosFacturaCliente, { foreignKey: 'idFacturaCliente', as: 'impuestos' });
DetallesImpuestosFacturaCliente.belongsTo(FacturaClientes, { foreignKey: 'idFacturaCliente', as: 'factura' });

DetallesFactura.hasMany(DetallesImpuestosFacturaCliente, { foreignKey: 'idDetallesFactura', as: 'impuestos' });
DetallesImpuestosFacturaCliente.belongsTo(DetallesFactura, { foreignKey: 'idDetallesFactura', as: 'lineaFactura' });



// 1. Relación con Acceso al Sistema
// El idUsuario en Empleados es opcional (null para operativos)
Usuarios.hasOne(Empleados, { foreignKey: 'idUsuario', as: 'perfil' });
Empleados.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'cuenta' });
Usuarios.hasMany(RecuperacionContrasena, { foreignKey: 'idUsuario', as: 'recuperaciones' });
RecuperacionContrasena.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

// 2. Relación con Sedes (Fábrica, Tiendas, Bodegas)
PuntosDeVenta.hasMany(Empleados, { foreignKey: 'idPuntoDeVenta', as: 'personal' });
Empleados.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoDeVenta', as: 'sede' });

// ─── Órdenes de compra (admin/insumos/compra) ────────────────────────────────
Provedores.hasMany(OrdenesCompra, { foreignKey: 'idProveedor', as: 'ordenesCompra', onDelete: 'RESTRICT' });
OrdenesCompra.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor' });

Usuarios.hasMany(OrdenesCompra, { foreignKey: 'idUsuarioCrea', as: 'ordenesCompraCreadas' });
OrdenesCompra.belongsTo(Usuarios, { foreignKey: 'idUsuarioCrea', as: 'usuarioCrea' });

Empleados.hasMany(OrdenesCompra, { foreignKey: 'idEmpleadoAutoriza', as: 'ordenesCompraAutorizadas' });
OrdenesCompra.belongsTo(Empleados, { foreignKey: 'idEmpleadoAutoriza', as: 'empleadoAutoriza' });

OrdenesCompra.hasMany(DetallesOrdenCompra, { foreignKey: 'idOrdenCompra', as: 'detalles', onDelete: 'CASCADE' });
DetallesOrdenCompra.belongsTo(OrdenesCompra, { foreignKey: 'idOrdenCompra', as: 'orden' });

Material.hasMany(DetallesOrdenCompra, { foreignKey: 'idMaterial', as: 'comprasDetalle' });
DetallesOrdenCompra.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });

Atributos.hasMany(DetallesOrdenCompra, { foreignKey: 'idAtributoColor', as: 'detallesOrdenCompra' });

// Inventario de insumos (helpers/inventarioInsumos.js, PLAN_COSTEO_PRODUCCION.md).
Material.hasMany(InsumoCapa, { foreignKey: 'idMaterial', as: 'capas' });
InsumoCapa.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });
InsumoCapa.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });
InsumoCapa.belongsTo(DetallesOrdenCompra, { foreignKey: 'idDetalleOrdenCompra', as: 'detalleOrdenCompra' });
DetallesOrdenCompra.hasMany(InsumoCapa, { foreignKey: 'idDetalleOrdenCompra', as: 'capas' });
InsumoCapa.hasMany(InsumoMovimiento, { foreignKey: 'idCapa', as: 'movimientos' });
InsumoMovimiento.belongsTo(InsumoCapa, { foreignKey: 'idCapa', as: 'capa' });
Material.hasMany(InsumoMovimiento, { foreignKey: 'idMaterial', as: 'movimientosInventario' });
Material.hasMany(MaterialPresentacion, { foreignKey: 'idMaterial', as: 'presentaciones' });
DetallesOrdenCompra.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });

OrdenesCompra.hasMany(OrdenesCompraHistorial, { foreignKey: 'idOrdenCompra', as: 'historial', onDelete: 'CASCADE' });
OrdenesCompraHistorial.belongsTo(OrdenesCompra, { foreignKey: 'idOrdenCompra', as: 'orden' });

Usuarios.hasMany(OrdenesCompraHistorial, { foreignKey: 'idUsuario', as: 'movimientosOrdenesCompra' });
OrdenesCompraHistorial.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

Empleados.hasMany(OrdenesCompraHistorial, { foreignKey: 'idEmpleado', as: 'movimientosOrdenesCompra' });
OrdenesCompraHistorial.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });

// ─── Archivos DXF de fichas de confección ────────────────────────────────────
Usuarios.hasMany(FichaConfeccionDxf, { foreignKey: 'idUsuarioCarga', as: 'archivosDxfCargados' });
FichaConfeccionDxf.belongsTo(Usuarios, { foreignKey: 'idUsuarioCarga', as: 'usuarioCarga' });

Familia.hasMany(FichaConfeccionDxf, { foreignKey: 'idFamiliaAsociada', as: 'archivosDxfAsociados' });
FichaConfeccionDxf.belongsTo(Familia, { foreignKey: 'idFamiliaAsociada', as: 'familiaAsociada' });

// Materiales detectados en el DXF — uno por código DISTINTO ("Material: 1", "Material: 2"…
// helpers/dxf.js), no un solo belongsTo como antes (ver el aviso en models/FichaConfeccionDxf.js).
FichaConfeccionDxf.hasMany(FichaConfeccionDxfMaterial, { foreignKey: 'idArchivoDxf', as: 'materialesDetalle' });
FichaConfeccionDxfMaterial.belongsTo(FichaConfeccionDxf, { foreignKey: 'idArchivoDxf', as: 'dxf' });

Material.hasMany(FichaConfeccionDxfMaterial, { foreignKey: 'idMaterial', as: 'detallesDxf' });
FichaConfeccionDxfMaterial.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });

// ─── Moldes de fichas de confección + sus intentos de generación con IA ──────
Usuarios.hasMany(FichaConfeccionMolde, { foreignKey: 'idUsuarioCarga', as: 'moldesCargados' });
FichaConfeccionMolde.belongsTo(Usuarios, { foreignKey: 'idUsuarioCarga', as: 'usuarioCarga' });

FichaConfeccionMolde.hasMany(FichaConfeccionMoldeIaIntento, { foreignKey: 'idMolde', as: 'intentos', onDelete: 'CASCADE' });
FichaConfeccionMoldeIaIntento.belongsTo(FichaConfeccionMolde, { foreignKey: 'idMolde', as: 'molde' });

FichaConfeccionDxf.hasMany(FichaConfeccionMoldeIaIntento, { foreignKey: 'idDxf', as: 'intentosMoldeIa' });
FichaConfeccionMoldeIaIntento.belongsTo(FichaConfeccionDxf, { foreignKey: 'idDxf', as: 'dxf' });

Usuarios.hasMany(FichaConfeccionMoldeIaIntento, { foreignKey: 'idUsuarioSolicita', as: 'intentosMoldeIaSolicitados' });
FichaConfeccionMoldeIaIntento.belongsTo(Usuarios, { foreignKey: 'idUsuarioSolicita', as: 'usuarioSolicita' });

// ─── Videos del proceso de fichas de confección ──────────────────────────────
Usuarios.hasMany(FichaConfeccionVideo, { foreignKey: 'idUsuarioCarga', as: 'videosCargados' });
FichaConfeccionVideo.belongsTo(Usuarios, { foreignKey: 'idUsuarioCarga', as: 'usuarioCarga' });

// ─── Ficha de confección (entidad final del asistente) ───────────────────────
Usuarios.hasMany(FichaConfeccion, { foreignKey: 'idUsuarioCreacion', as: 'fichasConfeccionCreadas' });
FichaConfeccion.belongsTo(Usuarios, { foreignKey: 'idUsuarioCreacion', as: 'usuarioCreacion' });

FichaConfeccionDxf.hasOne(FichaConfeccion, { foreignKey: 'idDxf', as: 'ficha' });
FichaConfeccion.belongsTo(FichaConfeccionDxf, { foreignKey: 'idDxf', as: 'dxf' });

FichaConfeccionMolde.hasOne(FichaConfeccion, { foreignKey: 'idMolde', as: 'ficha' });
FichaConfeccion.belongsTo(FichaConfeccionMolde, { foreignKey: 'idMolde', as: 'molde' });

FichaConfeccion.belongsTo(FichaConfeccionMolde, { foreignKey: 'idMoldeReferencia', as: 'moldeReferencia' });

FichaConfeccionMoldeIaIntento.hasOne(FichaConfeccion, { foreignKey: 'idMoldeIaIntento', as: 'ficha' });
FichaConfeccion.belongsTo(FichaConfeccionMoldeIaIntento, { foreignKey: 'idMoldeIaIntento', as: 'moldeIaIntento' });

FichaConfeccion.hasMany(FichaConfeccionVideo, { foreignKey: 'idFicha', as: 'videos' });
FichaConfeccionVideo.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });

FichaConfeccion.hasMany(FichaConfeccionColor, { foreignKey: 'idFicha', as: 'colores' });
FichaConfeccionColor.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });

Atributos.hasMany(FichaConfeccionColor, { foreignKey: 'idAtributoColor', as: 'fichasConfeccionColores' });
FichaConfeccionColor.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });

// De qué tela es esa línea de color — solo hace falta elegirlo cuando la ficha tiene más
// de un material (models/FichaConfeccionColor.js).
Material.hasMany(FichaConfeccionColor, { foreignKey: 'idMaterial', as: 'lineasColorFicha' });
FichaConfeccionColor.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });

// Insumos adicionales de una ficha (botones, cierres, elástico… models/FichaConfeccionInsumo.js).
FichaConfeccion.hasMany(FichaConfeccionInsumo, { foreignKey: 'idFicha', as: 'insumos' });
FichaConfeccionInsumo.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });

Material.hasMany(FichaConfeccionInsumo, { foreignKey: 'idMaterial', as: 'lineasInsumoFicha' });
FichaConfeccionInsumo.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });

// Talleres de confección asignados a una ficha, cada uno con su propio precio
// (models/FichaConfeccionTaller.js) y los colores que le tocan a cada uno
// (models/FichaConfeccionTallerColor.js).
FichaConfeccion.hasMany(FichaConfeccionTaller, { foreignKey: 'idFicha', as: 'talleres' });
FichaConfeccionTaller.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });

Provedores.hasMany(FichaConfeccionTaller, { foreignKey: 'idProveedor', as: 'fichasConfeccionAsignadas' });
FichaConfeccionTaller.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor' });

FichaConfeccionTaller.hasMany(FichaConfeccionTallerColor, { foreignKey: 'idTaller', as: 'colores' });
FichaConfeccionTallerColor.belongsTo(FichaConfeccionTaller, { foreignKey: 'idTaller', as: 'taller' });

Atributos.hasMany(FichaConfeccionTallerColor, { foreignKey: 'idAtributoColor', as: 'talleresConfeccionColor' });
FichaConfeccionTallerColor.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });

// Seguimiento de producción por taller (models/FichaConfeccionProceso.js) — uno por
// FichaConfeccionTaller, con su historial de etapas y su bitácora de novedades.
FichaConfeccionTaller.hasOne(FichaConfeccionProceso, { foreignKey: 'idTaller', as: 'proceso' });
FichaConfeccionProceso.belongsTo(FichaConfeccionTaller, { foreignKey: 'idTaller', as: 'taller' });

FichaConfeccionProceso.hasMany(FichaConfeccionProcesoHistorial, { foreignKey: 'idProceso', as: 'historial' });
FichaConfeccionProcesoHistorial.belongsTo(FichaConfeccionProceso, { foreignKey: 'idProceso', as: 'proceso' });
Usuarios.hasMany(FichaConfeccionProcesoHistorial, { foreignKey: 'idUsuario', as: 'cambiosProcesoConfeccion' });

// Anulaciones, reactivaciones y borrados de una ficha (models/FichaConfeccionEstado.js).
FichaConfeccion.hasMany(FichaConfeccionEstado, { foreignKey: 'idFicha', as: 'cambiosEstado' });
FichaConfeccionEstado.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });
FichaConfeccionEstado.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

// Suspensiones y reactivaciones de un proveedor (models/ProvedorEstado.js).
Provedores.hasMany(ProvedorEstado, { foreignKey: 'idProveedor', as: 'cambiosEstado' });
ProvedorEstado.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor' });

// Enlaces del portal de proveedores de una orden de compra (models/OrdenCompraAcceso.js).
OrdenesCompra.hasMany(OrdenCompraAcceso, { foreignKey: 'idOrdenCompra', as: 'accesos' });
OrdenCompraAcceso.belongsTo(OrdenesCompra, { foreignKey: 'idOrdenCompra', as: 'orden' });

// Despachos que el proveedor declara en el portal (models/DespachoProveedor.js).
OrdenesCompra.hasMany(DespachoProveedor, { foreignKey: 'idOrdenCompra', as: 'despachos' });
DespachoProveedor.belongsTo(OrdenesCompra, { foreignKey: 'idOrdenCompra', as: 'orden' });
DespachoProveedor.hasMany(DespachoProveedorRollo, { foreignKey: 'idDespacho', as: 'rollos' });
DespachoProveedorRollo.belongsTo(DespachoProveedor, { foreignKey: 'idDespacho', as: 'despacho' });
DespachoProveedorRollo.belongsTo(DetallesOrdenCompra, { foreignKey: 'idDetalleOrdenCompra', as: 'linea' });
DespachoProveedor.hasMany(DespachoProveedorEstado, { foreignKey: 'idDespacho', as: 'constancias' });

// ─── Órdenes de producción (models/OrdenProduccion.js) ───────────────────────
FichaConfeccion.hasMany(OrdenProduccion, { foreignKey: 'idFicha', as: 'ordenesProduccion' });
OrdenProduccion.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });
OrdenProduccion.belongsTo(Usuarios, { foreignKey: 'idUsuarioCreacion', as: 'usuarioCreacion' });

OrdenProduccion.hasMany(OrdenProduccionCantidad, { foreignKey: 'idOrdenProduccion', as: 'cantidades', onDelete: 'CASCADE' });
OrdenProduccionCantidad.belongsTo(OrdenProduccion, { foreignKey: 'idOrdenProduccion', as: 'ordenProduccion' });
OrdenProduccionCantidad.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });

OrdenProduccion.hasMany(OrdenProduccionInsumo, { foreignKey: 'idOrdenProduccion', as: 'insumos', onDelete: 'CASCADE' });
OrdenProduccionInsumo.belongsTo(OrdenProduccion, { foreignKey: 'idOrdenProduccion', as: 'ordenProduccion' });
OrdenProduccionInsumo.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });

OrdenProduccionInsumo.hasMany(OrdenProduccionInsumoColor, { foreignKey: 'idInsumoOrden', as: 'colores', onDelete: 'CASCADE' });
OrdenProduccionInsumoColor.belongsTo(OrdenProduccionInsumo, { foreignKey: 'idInsumoOrden', as: 'insumo' });
OrdenProduccionInsumoColor.belongsTo(Atributos, { foreignKey: 'idAtributoColorPrenda', as: 'colorPrenda' });
OrdenProduccionInsumoColor.belongsTo(Atributos, { foreignKey: 'idAtributoColorInsumo', as: 'colorInsumo' });

OrdenProduccion.hasMany(OrdenProduccionEstado, { foreignKey: 'idOrdenProduccion', as: 'cambiosEstado' });
OrdenProduccionEstado.belongsTo(OrdenProduccion, { foreignKey: 'idOrdenProduccion', as: 'ordenProduccion' });
OrdenProduccionEstado.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

// Confeccionistas asignados a una orden y reparto manual por color/talla.
OrdenProduccion.hasMany(OrdenProduccionTaller, { foreignKey: 'idOrdenProduccion', as: 'talleres', onDelete: 'CASCADE' });
OrdenProduccionTaller.belongsTo(OrdenProduccion, { foreignKey: 'idOrdenProduccion', as: 'ordenProduccion' });
Provedores.hasMany(OrdenProduccionTaller, { foreignKey: 'idProveedor', as: 'ordenesProduccionAsignadas' });
OrdenProduccionTaller.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor' });
OrdenProduccionTaller.hasMany(OrdenProduccionTallerCantidad, { foreignKey: 'idTaller', as: 'cantidades', onDelete: 'CASCADE' });
OrdenProduccionTallerCantidad.belongsTo(OrdenProduccionTaller, { foreignKey: 'idTaller', as: 'taller' });
OrdenProduccionTallerCantidad.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });

// ─── Rollos de tela (models/InsumoRollo.js, helpers/rollosTela.js) ───────────
InsumoCapa.hasMany(InsumoRollo, { foreignKey: 'idCapa', as: 'rollos' });
InsumoRollo.belongsTo(InsumoCapa, { foreignKey: 'idCapa', as: 'capa' });
Material.hasMany(InsumoRollo, { foreignKey: 'idMaterial', as: 'rollos' });
InsumoRollo.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });
InsumoRollo.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });
InsumoRollo.belongsTo(MesaCorte, { foreignKey: 'idMesa', as: 'mesa' });
MesaCorte.hasMany(InsumoRollo, { foreignKey: 'idMesa', as: 'rollos' });
InsumoRollo.hasMany(InsumoRolloEstado, { foreignKey: 'idRollo', as: 'cambiosEstado' });
InsumoRolloEstado.belongsTo(InsumoRollo, { foreignKey: 'idRollo', as: 'rollo' });

// ─── Piezas de la prenda según el DXF de su ficha ───────────────────────────
FichaConfeccionDxf.hasMany(FichaConfeccionDxfPieza, { foreignKey: 'idArchivoDxf', as: 'piezas', onDelete: 'CASCADE' });
FichaConfeccionDxfPieza.belongsTo(FichaConfeccionDxf, { foreignKey: 'idArchivoDxf', as: 'dxf' });

// ─── Órdenes de corte (models/OrdenCorte.js, helpers/ordenesCorte.js) ────────
OrdenCorte.belongsTo(Material, { foreignKey: 'idMaterial', as: 'material' });
OrdenCorte.belongsTo(Usuarios, { foreignKey: 'idUsuarioCreacion', as: 'usuarioCreacion' });
OrdenCorte.hasMany(OrdenCorteReferencia, { foreignKey: 'idOrdenCorte', as: 'referencias', onDelete: 'CASCADE' });
OrdenCorteReferencia.belongsTo(OrdenCorte, { foreignKey: 'idOrdenCorte', as: 'ordenCorte' });
OrdenCorteReferencia.belongsTo(FichaConfeccion, { foreignKey: 'idFicha', as: 'ficha' });
FichaConfeccion.hasMany(OrdenCorteReferencia, { foreignKey: 'idFicha', as: 'referenciasCorte' });
OrdenCorteReferencia.hasMany(OrdenCortePieza, { foreignKey: 'idReferencia', as: 'piezas', onDelete: 'CASCADE' });
OrdenCortePieza.belongsTo(OrdenCorteReferencia, { foreignKey: 'idReferencia', as: 'referencia' });
OrdenCorte.hasMany(OrdenCorteRollo, { foreignKey: 'idOrdenCorte', as: 'rollos', onDelete: 'CASCADE' });
OrdenCorteRollo.belongsTo(OrdenCorte, { foreignKey: 'idOrdenCorte', as: 'ordenCorte' });
OrdenCorteRollo.belongsTo(InsumoRollo, { foreignKey: 'idRollo', as: 'rollo' });
OrdenCorteRollo.belongsTo(Atributos, { foreignKey: 'idAtributoColor', as: 'color' });
OrdenCorteRollo.hasMany(OrdenCorteRolloPieza, { foreignKey: 'idOrdenCorteRollo', as: 'piezas', onDelete: 'CASCADE' });
OrdenCorteRolloPieza.belongsTo(OrdenCorteRollo, { foreignKey: 'idOrdenCorteRollo', as: 'rolloCorte' });
OrdenCorte.hasMany(OrdenCorteEstado, { foreignKey: 'idOrdenCorte', as: 'cambiosEstado' });
OrdenCorteEstado.belongsTo(OrdenCorte, { foreignKey: 'idOrdenCorte', as: 'ordenCorte' });
OrdenCorte.hasMany(OrdenProduccion, { foreignKey: 'idOrdenCorte', as: 'ordenesConfeccion' });
OrdenProduccion.belongsTo(OrdenCorte, { foreignKey: 'idOrdenCorte', as: 'ordenCorte' });
FichaConfeccionProcesoHistorial.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

FichaConfeccionProceso.hasMany(FichaConfeccionProcesoBitacora, { foreignKey: 'idProceso', as: 'bitacora' });
FichaConfeccionProcesoBitacora.belongsTo(FichaConfeccionProceso, { foreignKey: 'idProceso', as: 'proceso' });
Usuarios.hasMany(FichaConfeccionProcesoBitacora, { foreignKey: 'idUsuario', as: 'novedadesProcesoConfeccion' });
FichaConfeccionProcesoBitacora.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });


// ─── DetallesPagosFactura ────────────────────────────────────────────────────
FacturaClientes.hasMany(DetallesPagosFactura, { foreignKey: 'idFacturaCliente', as: 'pagos' });
DetallesPagosFactura.belongsTo(FacturaClientes, { foreignKey: 'idFacturaCliente' });
DetallesPagosFactura.belongsTo(Entidades, { foreignKey: 'idEntidad', as: 'entidad' });
Entidades.hasMany(DetallesPagosFactura, { foreignKey: 'idEntidad' });

// ─── Historial del QR de pago por entidad ────────────────────────────────────
Entidades.hasMany(EntidadesQrHistorial, { foreignKey: 'idEntidad', as: 'historialQr' });
EntidadesQrHistorial.belongsTo(Entidades, { foreignKey: 'idEntidad', as: 'entidad' });
EntidadesQrHistorial.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });
Entidades.belongsTo(Usuarios, { foreignKey: 'qrUploadedBy', as: 'qrAutor' });

// ─── Permisos de usuario ──────────────────────────────────────────────────────
Usuarios.hasMany(UserPermisos, { foreignKey: 'idUsuario', as: 'accesos' });
UserPermisos.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

PermisosRecursos.hasMany(UserPermisos, { foreignKey: 'idRecurso', as: 'permisos' });
UserPermisos.belongsTo(PermisosRecursos, { foreignKey: 'idRecurso', as: 'recurso' });

PermisosAcciones.hasMany(UserPermisos, { foreignKey: 'idAccion', as: 'permisos' });
UserPermisos.belongsTo(PermisosAcciones, { foreignKey: 'idAccion', as: 'accion' });

// ─── Provedores ↔ FacturaProveedores ─────────────────────────────────────────
Provedores.hasMany(FacturaProveedores, { foreignKey: 'idProveedor', as: 'facturas' });
FacturaProveedores.belongsTo(Provedores, { foreignKey: 'idProveedor', as: 'proveedor' });

// ─── Detalles Factura Proveedores ─────────────────────────────────────────────
FacturaProveedores.hasMany(DetallesFacturaProvedores, { foreignKey: 'idFacturaPro', as: 'detalles' });
DetallesFacturaProvedores.belongsTo(FacturaProveedores, { foreignKey: 'idFacturaPro', as: 'factura' });

DetallesFacturaProvedores.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto' });
Productos.hasMany(DetallesFacturaProvedores, { foreignKey: 'idProducto', as: 'detallesCompra' });

// ─── Cuentas por Pagar ────────────────────────────────────────────────────────
FacturaProveedores.hasMany(CuentasPorPagar, { foreignKey: 'idFacturaPro', as: 'cuentasPorPagar' });
CuentasPorPagar.belongsTo(FacturaProveedores, { foreignKey: 'idFacturaPro', as: 'factura' });

// ─── Egresos ─────────────────────────────────────────────────────────────────
PuntosDeVenta.hasMany(Egresos, { foreignKey: 'idPuntoDeVenta', as: 'egresos' });
Egresos.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoDeVenta', as: 'puntoDeVenta' });

Empleados.hasMany(Egresos, { foreignKey: 'idEmpleado', as: 'egresos' });
Egresos.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });

CajaTienda.hasMany(Egresos, { foreignKey: 'idCajaTienda', as: 'egresos' });
Egresos.belongsTo(CajaTienda, { foreignKey: 'idCajaTienda', as: 'caja' });

// ─── Web e-commerce ──────────────────────────────────────────────────────────
SeccionesWeb.belongsTo(Categorias, { foreignKey: 'idCategoria', as: 'categoria' });
Categorias.hasMany(SeccionesWeb, { foreignKey: 'idCategoria', as: 'seccionesWeb' });

// ─── Interesados ─────────────────────────────────────────────────────────────
Interesados.belongsTo(Productos, { foreignKey: 'producto', as: 'productoDetalle' });
Productos.hasMany(Interesados, { foreignKey: 'producto', as: 'interesados' });

// ─── Visitantes web / remarketing ─────────────────────────────────────────────
VisitasProducto.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto' });
Productos.hasMany(VisitasProducto, { foreignKey: 'idProducto', as: 'visitas' });

VisitasProducto.belongsTo(VisitantesWeb, { foreignKey: 'idVisitante', as: 'visitante' });
VisitantesWeb.hasMany(VisitasProducto, { foreignKey: 'idVisitante', as: 'vistasProducto' });

// ─── Pedidos web ───────────────────────────────────────────────────────────
PedidosWeb.belongsTo(VisitantesWeb, { foreignKey: 'idVisitante', as: 'visitante' });
PedidosWeb.belongsTo(PuntosDeVenta, { foreignKey: 'idPuntoVentaRecogida', as: 'puntoRecogida' });
PedidosWeb.belongsTo(PuntosDeVenta, { foreignKey: 'idTiendaFacturacion', as: 'tiendaFacturacion' });
PedidosWeb.belongsTo(Empleados, { foreignKey: 'idOperadorRevisor', as: 'operadorRevisor' });
PedidosWeb.belongsTo(FacturaClientes, { foreignKey: 'idFacturaCliente', as: 'factura' });
PedidosWeb.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente' });
// Entidad a la que el comprador transfirió cuando eligió pagar por QR
PedidosWeb.belongsTo(Entidades, { foreignKey: 'idEntidadPagoQr', as: 'entidadPagoQr' });

// ─── Bitácora de cambios de estado hechos a mano desde el panel ──────────────
PedidosWeb.hasMany(PedidosWebHistorialEstado, { foreignKey: 'idPedido', as: 'historialEstado' });
PedidosWebHistorialEstado.belongsTo(PedidosWeb, { foreignKey: 'idPedido', as: 'pedido' });
PedidosWebHistorialEstado.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });
PedidosWebHistorialEstado.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

// ─── Bitácora de otorgar/suspender crédito de un cliente ─────────────────────
Clientes.hasMany(ClientesCreditoHistorial, { foreignKey: 'idCliente', as: 'historialCredito' });
ClientesCreditoHistorial.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente' });
ClientesCreditoHistorial.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });
ClientesCreditoHistorial.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

// ─── Cupo de crédito / saldo a favor disponible de un cliente ────────────────
Clientes.hasMany(CreditoDisponibleCliente, { foreignKey: 'idCliente', as: 'creditosDisponibles' });
CreditoDisponibleCliente.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente' });
CreditoDisponibleCliente.belongsTo(Empleados, { foreignKey: 'autorizo', as: 'empleadoAutoriza' });

// ─── Bitácora de aumentos de cupo ────────────────────────────────────────────
CreditoDisponibleCliente.hasMany(CreditoDisponibleClienteHistorial, { foreignKey: 'idCreditoDisponible', as: 'historialAumentos' });
CreditoDisponibleClienteHistorial.belongsTo(CreditoDisponibleCliente, { foreignKey: 'idCreditoDisponible', as: 'creditoDisponible' });
CreditoDisponibleClienteHistorial.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente' });
CreditoDisponibleClienteHistorial.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });
CreditoDisponibleClienteHistorial.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });

// ─── Ledger de abonos a facturas de crédito de cliente ───────────────────────
FacturaClientes.hasMany(AbonoClienteCreditos, { foreignKey: 'idFacturaCliente', as: 'abonosCredito' });
AbonoClienteCreditos.belongsTo(FacturaClientes, { foreignKey: 'idFacturaCliente', as: 'factura' });
Clientes.hasMany(AbonoClienteCreditos, { foreignKey: 'idCliente', as: 'abonosCredito' });
AbonoClienteCreditos.belongsTo(Clientes, { foreignKey: 'idCliente', as: 'cliente' });
AbonoClienteCreditos.belongsTo(Empleados, { foreignKey: 'idEmpleado', as: 'empleado' });
AbonoClienteCreditos.belongsTo(Usuarios, { foreignKey: 'idUsuario', as: 'usuario' });
AbonoClienteCreditos.belongsTo(Entidades, { foreignKey: 'idEntidad', as: 'entidad' });
AbonoClienteCreditos.belongsTo(CajasYBancos, { foreignKey: 'idCajaBanco', as: 'cuenta' });
CajasYBancos.hasMany(AbonoClienteCreditos, { foreignKey: 'idCajaBanco', as: 'abonosCredito' });
Entidades.hasMany(AbonoClienteCreditos, { foreignKey: 'idEntidad' });

PedidosWeb.hasMany(DetallesPedidoWeb, { foreignKey: 'idPedido', as: 'detalles' });
DetallesPedidoWeb.belongsTo(PedidosWeb, { foreignKey: 'idPedido', as: 'pedido' });
DetallesPedidoWeb.belongsTo(Productos, { foreignKey: 'idProducto', as: 'producto' });
Productos.hasMany(DetallesPedidoWeb, { foreignKey: 'idProducto', as: 'detallesPedidoWeb' });

PedidosWeb.hasMany(PagosPedidoWeb, { foreignKey: 'idPedido', as: 'pagos' });
PagosPedidoWeb.belongsTo(PedidosWeb, { foreignKey: 'idPedido', as: 'pedido' });

Traslados.belongsTo(PedidosWeb, { foreignKey: 'idPedidoWeb', as: 'pedidoWeb' });
PedidosWeb.hasMany(Traslados, { foreignKey: 'idPedidoWeb', as: 'traslados' });

// PUC de egresos: una cuenta y sus subcuentas. `constraints: false` porque `padre` vale 0
// en una cuenta raíz y la tabla no tiene llave foránea (ver models/PucEgresos.js).
PucEgresos.hasMany(PucEgresos,   { foreignKey: 'padre', as: 'subcuentas',  constraints: false });
PucEgresos.belongsTo(PucEgresos, { foreignKey: 'padre', as: 'cuentaPadre', constraints: false });

// La subcuenta del PUC en la que se clasifica cada gasto: los egresos de tienda y los
// egresos manuales de una caja o banco.
PucEgresos.hasMany(Egresos,   { foreignKey: 'idPucEgreso', as: 'egresos' });
Egresos.belongsTo(PucEgresos, { foreignKey: 'idPucEgreso', as: 'pucEgreso' });
PucEgresos.hasMany(MovimientosCajasBancos,   { foreignKey: 'idPucEgreso', as: 'movimientos' });
MovimientosCajasBancos.belongsTo(PucEgresos, { foreignKey: 'idPucEgreso', as: 'pucEgreso' });

export {
  Usuarios,
  RecuperacionContrasena,
  Departamentos,
  Municipios,
  PuntosDeVenta,
  RegimenFacturacion, CajasYBancos, MovimientosCajasBancos, TrasladoEfectivo, TrasladoEfectivoHistorial, FacturaProveedores, AbonosProveedores,
  Categorias, Atributos, VariacionesProducto,
  Productos, Provedores, CategoriasDeProvedores,
  Dosificaciones, Pack, DetallesPack, Stock,
  Traslados, DetalleTraslados, InsidenciaTraslado,
  Imagenes, Documentacion, Empleados,
  Clientes, ClientesTributario, ClientesUbicacion, ClientesCreditoHistorial, CreditoDisponibleCliente,
  CreditoDisponibleClienteHistorial, AbonoClienteCreditos,
  CajaTienda, Entidades, EntidadesQrHistorial,
  FacturaClientes, DetallesFactura, DetallesImpuestosFacturaCliente, DetallesPagosFactura,
  Egresos, PucEgresos,
  PermisosRecursos, PermisosAcciones, UserPermisos,
  DetallesFacturaProvedores, CuentasPorPagar,
  BannersWeb, CenefasWeb, SeccionesWeb, PopupWeb,
  Interesados,
  EtiquetasWeb,
  PaginasWeb,
  VisitantesWeb,
  VisitasProducto,
  PedidosWeb, PedidosWebHistorialEstado,
  Secuencias,
  DetallesPedidoWeb,
  PagosPedidoWeb,
  Familia,
  ReservasCarrito,
  ClientesRegistroWeb,
  ProvedoresRegistroWeb,
  ProductosCambiosPrecio,
  ProductoSinExistencia,
  ProductoEstado,
  ProvedoresCuentasBancarias,
  Material,
  OrdenesCompra,
  DetallesOrdenCompra,
  OrdenesCompraHistorial,
  InsumoCapa,
  InsumoMovimiento,
  MaterialPresentacion,
  FichaConfeccionDxf,
  FichaConfeccionDxfMaterial,
  FichaConfeccionMolde,
  FichaConfeccionMoldeIaIntento,
  FichaConfeccionVideo,
  FichaConfeccion,
  FichaConfeccionColor,
  FichaConfeccionInsumo,
  FichaConfeccionTaller,
  FichaConfeccionTallerColor,
  FichaConfeccionProceso,
  FichaConfeccionProcesoHistorial,
  FichaConfeccionProcesoBitacora,
  FichaConfeccionEstado,
  ProvedorEstado,
  OrdenCompraAcceso,
  DespachoProveedor,
  DespachoProveedorRollo,
  DespachoProveedorEstado,
  OrdenProduccion,
  OrdenProduccionCantidad,
  OrdenProduccionInsumo,
  OrdenProduccionInsumoColor,
  OrdenProduccionEstado,
  OrdenProduccionTaller,
  OrdenProduccionTallerCantidad,
  InsumoRollo,
  MesaCorte,
  InsumoRolloEstado,
  FichaConfeccionDxfPieza,
  OrdenCorte,
  OrdenCorteReferencia,
  OrdenCortePieza,
  OrdenCorteRollo,
  OrdenCorteRolloPieza,
  OrdenCorteEstado,
}