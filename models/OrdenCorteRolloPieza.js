import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Cuántas piezas de una pieza del trazo (ORDENES_CORTE_PIEZAS) salieron de verdad de un rollo
// de la orden (ORDENES_CORTE_ROLLOS), contra las esperadas (capas del rollo × colocadas).
// Solo constancia (2026-12-15): no cambia la orden de confección. Un CHECK de la base exige
// 0 ≤ sacadas ≤ esperadas. Migración: npm run db:migrar-piezas-rollo.
const OrdenCorteRolloPieza = db.define('ORDENES_CORTE_ROLLOS_PIEZAS', {
    idRegistro: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    idOrdenCorteRollo: {
        type: DataTypes.INTEGER, allowNull: false,
        references: { model: 'ORDENES_CORTE_ROLLOS', key: 'idDetalle' }, onUpdate: 'CASCADE', onDelete: 'CASCADE'
    },
    idPieza: {
        type: DataTypes.INTEGER, allowNull: false,
        references: { model: 'ORDENES_CORTE_PIEZAS', key: 'idDetalle' }, onUpdate: 'CASCADE', onDelete: 'CASCADE'
    },
    esperadas: { type: DataTypes.INTEGER, allowNull: false },
    sacadas: { type: DataTypes.INTEGER, allowNull: false }
}, {
    tableName: 'ORDENES_CORTE_ROLLOS_PIEZAS',
    timestamps: true
});

export default OrdenCorteRolloPieza;
