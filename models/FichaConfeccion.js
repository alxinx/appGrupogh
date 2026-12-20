import { DataTypes } from 'sequelize';
import db from '../config/bd.js';

// La ficha de confección terminada (admin/procesos/fichas-confeccion/nueva, "Guardar
// ficha") — el registro que por fin junta lo que el DXF, el molde y los videos venían
// subiendo sueltos (ver sus modelos). Se crea UNA sola vez, al finalizar el asistente —no
// hay borrador en base, el asistente guarda su estado solo en el navegador hasta ese punto.
//
// `referencia` y `materialNombre` son una FOTO del nombre de FAMILIA y MATERIAL en ese
// momento (texto, no solo la FK) — mismo criterio que el nombre/código de empleado
// congelados en las tablas append-only (CLAUDE.md §6): si alguien renombra la familia o el
// material después, esta ficha ya emitida no debe cambiar de referencia retroactivamente.
//
// `idMolde`/`idMoldeIaIntento` son opcionales: el molde y la generación con IA son pasos
// del asistente, no un requisito duro para poder finalizar (CLAUDE.md — no inventar una
// restricción que el usuario no pidió). El PDF (helpers/fichaConfeccionPdf.js) simplemente
// omite esas imágenes si no hay nada que mostrar.
//
// `cantidadTotal` nace como la suma de FICHAS_CONFECCION_COLORES.cantidad al crear la ficha
// (controller/fichaConfeccionController.js finalizarFicha) — se guarda acá también
// (desnormalizado) porque la Biblioteca lista fichas sin tener que sumar el detalle de cada
// una por fila (CLAUDE.md §7, prevención de N+1). Desde el editor (actualizarFichaConfeccion)
// deja de ser un derivado: el operador la pone a mano y pasa a ser el TOPE de unidades —
// la suma de los colores nunca puede superarla (pedido explícito del usuario), y si hay
// insumos ninguno puede pedir menos que ella (un botón/cierre hace falta al menos una vez
// por prenda).
//
// `objectKeyPdf` es la ruta del PDF ya generado en el bucket PRIVADO (carpeta
// `fichas-confeccion/`, helpers/almacenamientoDocumentos.js CARPETAS_PRIVADAS): el PDF trae
// el precio de confección, así que nunca es público.
//
// `paranoid: true` porque es una entidad de negocio real (CLAUDE.md §3) — anular una ficha
// es un cambio de estado, nunca un DELETE físico.
const FichaConfeccion = db.define('FICHAS_CONFECCION', {
    idFicha: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    idUsuarioCreacion: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'USUARIOS', key: 'idUsuario' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    idDxf: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'FICHAS_CONFECCION_DXF', key: 'idArchivoDxf' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    idMolde: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'FICHAS_CONFECCION_MOLDES', key: 'idMolde' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    idMoldeIaIntento: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'FICHAS_CONFECCION_MOLDES_IA_INTENTOS', key: 'idIntento' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    idMoldeReferencia: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'FICHAS_CONFECCION_MOLDES', key: 'idMolde' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
    },
    referencia: {
        type: DataTypes.STRING(150),
        allowNull: false
    },
    materialNombre: {
        type: DataTypes.STRING(150),
        allowNull: false
    },
    complementos: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    observaciones: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    precioConfeccion: {
        type: DataTypes.DECIMAL(15, 2),
        allowNull: false
    },
    cantidadTotal: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    objectKeyPdf: {
        type: DataTypes.STRING(500),
        allowNull: true
    },
    // 'pendiente' = ficha base creada desde un corte (la referencia del trazo no tenía ficha)
    // y todavía sin terminar: le falta el molde o la familia. No pasa a confección hasta
    // tenerlos (helpers/ordenesCorte.js faltantesFicha); al tenerlos pasa sola a 'activa'.
    estado: {
        type: DataTypes.ENUM('activa', 'pendiente', 'anulada'),
        allowNull: false,
        defaultValue: 'activa'
    },
    // Si ya se sabe qué telas lleva la prenda (decidido con el dueño el 2026-12-19). Una ficha
    // que nace de un corte solo conoce la tela de ese trazo: queda en false, suma las telas de
    // los cortes siguientes de su referencia y no entra a un proceso hasta que alguien la
    // confirma (helpers/telasFicha.js). La que nace de un DXF completo de Optitex, en true.
    telasConfirmadas: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true
    }
}, {
    tableName: 'FICHAS_CONFECCION',
    timestamps: true,
    paranoid: true
});

export default FichaConfeccion;
