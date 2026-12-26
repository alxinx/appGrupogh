import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Productos que hoy están en cero, y desde cuándo. Una fila aparece cuando un producto que ya
// tuvo existencia se queda sin nada y se borra cuando vuelve a tener (helpers/productosSinExistencia.js).
//
// Tabla aparte y no columnas en PRODUCTOS: así las consultas de productos no dependen de esta
// migración ni mandan estos datos al navegador.
//
// `suspendidoEn` lleno = la suspendió el sistema, no una persona: es lo que permite
// reactivarla sola cuando entra mercancía.
const ProductoSinExistencia = db.define('PRODUCTOS_SIN_EXISTENCIA', {
    idProducto: {
        type: DataTypes.UUID,
        primaryKey: true,
        allowNull: false,
        references: { model: 'PRODUCTOS', key: 'idProducto' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
    },
    desde: { type: DataTypes.DATE, allowNull: false },
    suspendidoEn: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'PRODUCTOS_SIN_EXISTENCIA',
    timestamps: false,
    indexes: [{ name: 'productos_sin_existencia_desde_idx', fields: ['desde'] }]
});

export default ProductoSinExistencia;
