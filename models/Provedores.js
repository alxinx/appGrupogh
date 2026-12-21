import { DataTypes,  } from "sequelize";
import db from "../config/bd.js"


const Provedores = db.define('PROVEDORES', {
    idProveedor: { // Simplificado para facilitar la relación
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false
    },
    razonSocial: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: { notEmpty: { msg: "La razón social es obligatoria." } }
    },
    // Tipo del documento que va en taxIdSupplier. Mismo vocabulario que CLIENTES.tipoDocumento
    // (incluido PEP), MENOS la tarjeta de identidad: un menor de edad no puede contratar, así
    // que se registra a nombre de su padre, madre o tutor legal (helpers/tiposDocumento.js).
    tipoDocumento: {
        type: DataTypes.ENUM('CC', 'CE', 'NIT', 'PP', 'PPT', 'PEP'),
        allowNull: false,
        defaultValue: 'CC'
    },
    taxIdSupplier: {
        type: DataTypes.STRING(20),
        allowNull: false,
        unique: { msg: "Este NIT ya está registrado." }
    },
    nombreContacto : {
        type : DataTypes.STRING,
        allowNull : false
    },
    direccionProvedor : {
        type : DataTypes.STRING,
        allowNull : false
    },
    latitud: {
        type: DataTypes.DECIMAL(10, 7),
        allowNull: true
    },
    longitud: {
        type: DataTypes.DECIMAL(10, 7),
        allowNull: true
    },
    // De dónde salieron latitud y longitud (seed/migracionUbicacionProveedores.js): NULL = sin
    // coordenadas propias (se usa el centro del municipio).
    coordenadasOrigen: { type: DataTypes.ENUM('geocodificada', 'mapa', 'formulario'), allowNull: true },
    coordenadasPrecision: { type: DataTypes.STRING(30), allowNull: true },
    coordenadasRevisadas: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    coordenadasEn: { type: DataTypes.DATE, allowNull: true },
    coordenadasDuda: { type: DataTypes.STRING(160), allowNull: true },
    telefonoContacto : {
        type : DataTypes.STRING(10),
        allowNull : true
    },
    emailProvedor : {
        type : DataTypes.STRING,
        validate : {
            isEmail : true
        },
        allowNull : false
    },
    telefonoProvedor : DataTypes.STRING(20),
    ciudad : {
        type : DataTypes.CHAR(35),
        allowNull : false
    },
    departamento : {
        type : DataTypes.CHAR(35),
        allowNull : false
    },
    estado : {
        type : DataTypes.BOOLEAN,
        defaultValue : true
    }
},
{
    tableName : "PROVEDORES",
    timestamps: true,
    paranoid : true
}
);

export default Provedores;