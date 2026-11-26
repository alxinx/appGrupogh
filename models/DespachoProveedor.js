import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Despacho que el proveedor declara en el portal para una orden de compra (entrega 2 del
// portal, CLAUDE.md §6.3): qué rollos manda, con su peso. Una orden puede tener varios
// (entregas parciales), pero a lo sumo uno en 'borrador'. Lo declarado NO es inventario:
// los rollos reales nacen al recibir (INSUMOS_ROLLOS), y ahí GH pesa y mide.
// Una vez 'enviado' no se toca. Lo escribe solo helpers/despachosProveedor.js.
const DespachoProveedor = db.define('DESPACHOS_PROVEEDOR', {
    idDespacho: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    idOrdenCompra: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'ORDENES_COMPRA', key: 'idOrdenCompra' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    // 1, 2, 3… dentro de la orden: "Despacho 2 de OC-5".
    numero: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    estado: { type: DataTypes.ENUM('borrador', 'enviado'), allowNull: false, defaultValue: 'borrador' },
    firmadoPor: { type: DataTypes.STRING(120), allowNull: true },
    enviadoEn: { type: DataTypes.DATE, allowNull: true }
}, {
    tableName: 'DESPACHOS_PROVEEDOR',
    timestamps: true,
    indexes: [{ unique: true, fields: ['idOrdenCompra', 'numero'], name: 'despachos_orden_numero_uq' }]
});

export default DespachoProveedor;
