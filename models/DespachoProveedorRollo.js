import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Un rollo declarado por el proveedor: a qué línea de la orden va, cuánto pesa (obligatorio)
// y cuánto mide (si lo midió). Línea de detalle: id autoincremental, como DETALLES_ORDEN_COMPRA.
// Mientras el despacho está en borrador, guardar reemplaza todos sus rollos.
const DespachoProveedorRollo = db.define('DESPACHOS_PROVEEDOR_ROLLOS', {
    idRolloDeclarado: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    idDespacho: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'DESPACHOS_PROVEEDOR', key: 'idDespacho' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
    },
    idDetalleOrdenCompra: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: { model: 'DETALLES_ORDEN_COMPRA', key: 'idDetalleOrdenCompra' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    // 1, 2, 3… dentro de la línea: "Rollo 3 de Mallatex Negro".
    consecutivo: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    // Código definitivo del rollo en bodega (R-N, la misma secuencia de INSUMOS_ROLLOS), que se
    // reserva cuando el proveedor envía el despacho: el operador imprime la etiqueta antes de
    // que llegue, y al recibir el rollo nace con ese código (helpers/despachosProveedor.js
    // reservarCodigosRollos, recibirEnTransaccion). NULL mientras el despacho es borrador.
    codigoRollo: { type: DataTypes.STRING(20), allowNull: true, unique: true },
    // El lote (LOT-AAAA-NNN) reservado al enviar el despacho: uno por tela + color del despacho.
    // Al recibir, el rollo nace con él (helpers/rollosTela.js).
    lote: { type: DataTypes.STRING(20), allowNull: true },
    pesoKg: { type: DataTypes.DECIMAL(10, 3), allowNull: false },
    // En cm, como INSUMOS_ROLLOS. El proveedor lo escribe en metros.
    metrajeCm: { type: DataTypes.DECIMAL(15, 4), allowNull: true },
    codigoProveedor: { type: DataTypes.STRING(40), allowNull: true },
    // Lo que el proveedor dice que cobra por kilo de ESTE rollo (opcional, 2026-11-26). Es un
    // dato declarado para comparar al recibir: no cambia el precio ni el total de la orden.
    valorKg: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    // Devuelto al recibir la orden (2026-12-02): no entra a bodega, el proveedor ve el motivo y
    // le vuelve el cupo para reemplazarlo por uno del mismo color. NULL = no se devolvió.
    devueltoEn: { type: DataTypes.DATE, allowNull: true },
    motivoDevolucion: { type: DataTypes.STRING(300), allowNull: true },
    devueltoPor: { type: DataTypes.STRING(150), allowNull: true },
    // Lo que eligió el proveedor en su portal con un rollo devuelto: reponerlo con otro del mismo
    // color o descontarlo de la factura (la línea baja su cantidad). NULL = todavía no elige.
    decisionProveedor: { type: DataTypes.ENUM('reponer', 'descontar'), allowNull: true },
    decididoEn: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'DESPACHOS_PROVEEDOR_ROLLOS',
    timestamps: true
});

export default DespachoProveedorRollo;
