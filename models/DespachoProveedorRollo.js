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
    pesoKg: { type: DataTypes.DECIMAL(10, 3), allowNull: false },
    // En cm, como INSUMOS_ROLLOS. El proveedor lo escribe en metros.
    metrajeCm: { type: DataTypes.DECIMAL(15, 4), allowNull: true },
    codigoProveedor: { type: DataTypes.STRING(40), allowNull: true }
}, {
    tableName: 'DESPACHOS_PROVEEDOR_ROLLOS',
    timestamps: true
});

export default DespachoProveedorRollo;
