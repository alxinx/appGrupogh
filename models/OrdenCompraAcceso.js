import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Enlace del portal de proveedores para UNA orden de compra (decidido con el dueño el
// 2026-11-25). Mismo criterio que USUARIOS_RECUPERACION: solo se guarda el SHA-256 del
// token, que viaja únicamente en el correo al proveedor. Quien lea la base no puede abrir
// un pedido.
//
// Hay a lo sumo un enlace 'vigente' por orden: reenviar revoca el anterior. Además deja de
// servir sin tocar esta fila cuando la orden se recibe o se cancela, cuando el proveedor
// está suspendido o cuando pasan DIAS_VIGENCIA_ENLACE (helpers/portalProveedor.js).
// Cada envío y cada revocación quedan además en ORDENES_COMPRA_HISTORIAL.
// Lo escribe solo helpers/portalProveedor.js. Tabla: seed/migracionPortalProveedores.js.
const OrdenCompraAcceso = db.define('ORDENES_COMPRA_ACCESOS', {
    idAcceso: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    idOrdenCompra: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'ORDENES_COMPRA', key: 'idOrdenCompra' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    tokenHash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
    // El mismo token, cifrado con LLAVE_CIFRADO (helpers/cifrado.js), para "Copiar enlace" en
    // el panel. Lo que abre el portal es la huella; esto solo permite volver a mostrar el enlace.
    // NULL en los enlaces enviados antes de que existiera, o si el servidor no tiene la llave.
    tokenCifrado: { type: DataTypes.STRING(160), allowNull: true },
    estado: { type: DataTypes.ENUM('vigente', 'revocado'), allowNull: false, defaultValue: 'vigente' },
    // A qué correo se mandó, congelado: el proveedor puede cambiar su correo después.
    enviadoA: { type: DataTypes.STRING(150), allowNull: false },
    idUsuarioEnvia: { type: DataTypes.UUID, allowNull: false },
    nombreUsuarioEnvia: { type: DataTypes.STRING(150), allowNull: true },
    revocadoEn: { type: DataTypes.DATE, allowNull: true },
    motivoRevocacion: { type: DataTypes.STRING(300), allowNull: true },
    // Cuándo lo abrió el proveedor por última vez y cuántas veces: lo ve el operador.
    ultimoUsoEn: { type: DataTypes.DATE, allowNull: true },
    usos: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 }
}, {
    tableName: 'ORDENES_COMPRA_ACCESOS',
    timestamps: true,
    indexes: [{ fields: ['idOrdenCompra', 'estado'], name: 'oc_accesos_orden_estado_idx' }]
});

export default OrdenCompraAcceso;
