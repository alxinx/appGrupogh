import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

const OrdenProduccionTaller = db.define('ORDENES_PRODUCCION_TALLERES', {
    idDetalle: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    idOrdenProduccion: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'ORDENES_PRODUCCION', key: 'idOrdenProduccion' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
    },
    idProveedor: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'PROVEDORES', key: 'idProveedor' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    orden: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    // Lo que se le paga por prenda (seed/migracionValorPrendaTaller.js); NULL en asignaciones viejas.
    valorPrenda: {
        type: DataTypes.DECIMAL(15, 2),
        allowNull: true
    }
}, {
    tableName: 'ORDENES_PRODUCCION_TALLERES',
    timestamps: true,
    indexes: [{
        unique: true,
        fields: ['idOrdenProduccion', 'idProveedor'],
        name: 'ordenes_produccion_talleres_orden_proveedor_uk'
    }]
});

export default OrdenProduccionTaller;
