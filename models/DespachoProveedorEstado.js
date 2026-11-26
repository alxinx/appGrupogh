import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Constancia de lo que hace el proveedor con su despacho: guardar, cargar un Excel y enviar
// (con el nombre de quien firma). Append-only con triggers (seed/migracionPortalProveedores.js):
// es la prueba de qué declaró el proveedor y cuándo. IP y navegador quedan para respaldarla.
const DespachoProveedorEstado = db.define('DESPACHOS_PROVEEDOR_ESTADOS', {
    idRegistro: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    idDespacho: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'DESPACHOS_PROVEEDOR', key: 'idDespacho' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    accion: { type: DataTypes.ENUM('guardado', 'excel', 'enviado'), allowNull: false },
    resumen: { type: DataTypes.STRING(300), allowNull: false },
    firmadoPor: { type: DataTypes.STRING(120), allowNull: true },
    ip: { type: DataTypes.STRING(64), allowNull: true },
    navegador: { type: DataTypes.STRING(300), allowNull: true }
}, {
    tableName: 'DESPACHOS_PROVEEDOR_ESTADOS',
    timestamps: true,
    updatedAt: false
});

export default DespachoProveedorEstado;
