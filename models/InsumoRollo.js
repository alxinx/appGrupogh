import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// Un rollo (o pieza) de tela en bodega (helpers/rollosTela.js). La capa de inventario
// (INSUMOS_CAPAS) sigue siendo la fuente del costo; el rollo es el detalle físico de esa
// capa: cuántos rollos llegaron, cuánto mide cada uno y en qué estado está.
//
// Estado guardado:  sin_tender → tendido → en_corte → agotado
// "En reposo" y "Listo para cortar" son el mismo estado guardado (tendido): lo decide
// `listoDesde` (tendido + horas de reposo del material) contra la hora actual. Así no hace
// falta ningún proceso que lo cambie a las 48 horas: se calcula al consultarlo.
//
// `metrajeActualCm` es lo que le queda al rollo. La suma de los rollos vivos de una capa
// es lo que esa capa tiene (disponible + reservada + en proceso): todo lo que mueve tela
// pasa por helpers/rollosTela.js para que no se separen.
const InsumoRollo = db.define('INSUMOS_ROLLOS', {
    idRollo: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    codigoRollo: {
        type: DataTypes.STRING(20),
        allowNull: false,
        unique: true
    },
    // NULL mientras el rollo está sin medir: su capa nace al medirlo (medirRollo).
    // Tela + color de una recepción (LOT-AAAA-NNN): los rollos de una misma línea que
    // entraron juntos. NULL en los que no vienen de una compra (ajuste de entrada).
    lote: {
        type: DataTypes.STRING(20),
        allowNull: true
    },
    idCapa: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'INSUMOS_CAPAS', key: 'idCapa' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    idMaterial: {
        type: DataTypes.CHAR(36),
        allowNull: false,
        references: { model: 'MATERIAL', key: 'idMaterial' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    idAtributoColor: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: { model: 'ATRIBUTOS', key: 'idAtributo' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    // NULL = sin medir (tela pedida por rollo: se recibe con un interruptor y se mide al
    // usarla en un corte). Los dos van juntos (CHECK insumos_rollos_medicion_ck).
    metrajeInicialCm: {
        type: DataTypes.DECIMAL(15, 4),
        allowNull: true
    },
    metrajeActualCm: {
        type: DataTypes.DECIMAL(15, 4),
        allowNull: true
    },
    // Los kilos que declaró el proveedor (o que se escribieron al recibir un rollo que no venía
    // en su despacho).
    pesoKg: {
        type: DataTypes.DECIMAL(10, 3),
        allowNull: true
    },
    // Lo que necesita un rollo sin medir para crear su capa al medirlo: la línea de compra y
    // su costo por rollo, sin IVA y el IVA aparte (como la capa).
    // El ancho medido al tender (en cm; el portal lo pide en metros).
    anchoCm: {
        type: DataTypes.DECIMAL(8, 2),
        allowNull: true
    },
    idDetalleOrdenCompra: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: { model: 'DETALLES_ORDEN_COMPRA', key: 'idDetalleOrdenCompra' }
    },
    costoRollo: {
        type: DataTypes.DECIMAL(15, 4),
        allowNull: true
    },
    ivaRollo: {
        type: DataTypes.DECIMAL(15, 4),
        allowNull: true
    },
    medidoEn: {
        type: DataTypes.DATE,
        allowNull: true
    },
    estado: {
        type: DataTypes.ENUM('sin_tender', 'tendido', 'en_corte', 'agotado', 'devuelto'),
        allowNull: false,
        defaultValue: 'sin_tender'
    },
    // La mesa en que está tendido (MESAS_CORTE). NULL si no está tendido o se tendió sin mesa.
    idMesa: {
        type: DataTypes.INTEGER,
        allowNull: true,
        references: { model: 'MESAS_CORTE', key: 'idMesa' }
    },
    tendidoEn: {
        type: DataTypes.DATE,
        allowNull: true
    },
    // Desde cuándo se puede cortar: tendidoEn + reposoHoras del material, o antes si un
    // operador lo adelantó con motivo.
    listoDesde: {
        type: DataTypes.DATE,
        allowNull: true
    },
    // Cuándo quedaba listo según el reposo del tendido (2026-12-02). Finalizar el extendido
    // antes mueve listoDesde, no esto: la diferencia es cuánto se adelantó.
    listoProgramado: {
        type: DataTypes.DATE,
        allowNull: true
    },
    // Apartado para un corte guardado sin tela (2026-12-11, helpers/ordenesCorte.js
    // separarRollosParaCorte): ninguna otra orden lo toma y al terminar el reposo aparece ya
    // elegido en ésa. NULL = libre. Se suelta solo al asignarle los rollos, cancelarla,
    // devolver el rollo o deshacer su tendido.
    idOrdenCorteSeparado: {
        type: DataTypes.CHAR(36),
        allowNull: true,
        references: { model: 'ORDENES_CORTE', key: 'idOrdenCorte' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
    },
    separadoEn: {
        type: DataTypes.DATE,
        allowNull: true
    }
}, {
    tableName: 'INSUMOS_ROLLOS',
    timestamps: true,
    indexes: [
        { fields: ['idMaterial', 'estado'], name: 'insumos_rollos_material_idx' },
        { fields: ['idCapa'], name: 'insumos_rollos_capa_idx' }
    ]
});

export default InsumoRollo;
