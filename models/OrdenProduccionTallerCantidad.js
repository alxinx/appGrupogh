import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

const OrdenProduccionTallerCantidad = db.define('ORDENES_PRODUCCION_TALLERES_CANTIDADES', {
    idDetalle: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    idTaller: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: { model: 'ORDENES_PRODUCCION_TALLERES', key: 'idDetalle' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
    },
    idAtributoColor: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: { model: 'ATRIBUTOS', key: 'idAtributo' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    talla: {
        type: DataTypes.STRING(20),
        allowNull: false
    },
    cantidad: {
        type: DataTypes.INTEGER,
        allowNull: false,
        validate: { min: { args: [1], msg: 'La cantidad debe ser mayor a 0.' } }
    }
}, {
    tableName: 'ORDENES_PRODUCCION_TALLERES_CANTIDADES',
    timestamps: true,
    indexes: [{
        unique: true,
        fields: ['idTaller', 'idAtributoColor', 'talla'],
        name: 'ordenes_produccion_talleres_cantidades_uk'
    }]
});

export default OrdenProduccionTallerCantidad;
