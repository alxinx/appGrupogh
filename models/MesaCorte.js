import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Mesa de corte y tendido (decidido con el dueño el 2026-12-01): al tender un lote se elige
// la mesa; una mesa con rollos tendidos está ocupada hasta que salen (helpers/mesasCorte.js).
// Catálogo pequeño y fijo: id entero (CLAUDE.md §3, como las líneas de detalle).
const MesaCorte = db.define('MESAS_CORTE', {
    idMesa: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    nombre: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
}, {
    tableName: 'MESAS_CORTE',
    timestamps: true
});

export default MesaCorte;
