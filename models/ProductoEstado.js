import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Constancia de cada suspensión o reactivación automática de un producto por falta de
// existencia. Append-only con triggers (seed/migracionProductosSinExistencia.js): el estado
// actual vive en PRODUCTOS.activo; esto es cómo se llegó ahí. Sin FK, igual que
// PRODUCTOS_CAMBIOS_PRECIO, con el nombre y el SKU congelados.
const ProductoEstado = db.define('PRODUCTOS_ESTADOS', {
    idRegistro: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    idProducto: { type: DataTypes.UUID, allowNull: false },
    nombreProducto: { type: DataTypes.STRING(100), allowNull: false },
    sku: { type: DataTypes.STRING(50), allowNull: false },
    accion: { type: DataTypes.ENUM('suspendido', 'reactivado'), allowNull: false },
    motivo: { type: DataTypes.STRING(300), allowNull: false },
    sinExistenciaDesde: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'PRODUCTOS_ESTADOS',
    timestamps: true,
    updatedAt: false,
    indexes: [{ name: 'productos_estados_producto_idx', fields: ['idProducto', 'createdAt'] }]
});

export default ProductoEstado;
