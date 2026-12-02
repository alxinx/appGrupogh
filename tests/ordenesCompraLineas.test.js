import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario, llamar } from './bdPrueba.js';
import db from '../config/bd.js';
import { Provedores, Material, Atributos, OrdenesCompra, OrdenCompraAcceso } from '../models/index.js';
import { revisarLineasOrden, claveLineaOrden, MENSAJE_FALTA_COLOR, MENSAJE_LINEA_REPETIDA } from '../helpers/ordenesCompra.js';
import { crearOrdenCompra } from '../controller/ordenesCompraController.js';

// Líneas de una orden de compra (2026-11-26): un insumo que se pide por color lo exige, el
// mismo insumo + color no se repite (se suma en el navegador), y "Enviar la orden al
// proveedor" al crearla solo acepta un booleano y no crea nada si el proveedor no puede recibirla.

let usuario, tela, boton, negro, rojo, proveedorSinCorreo;

before(async () => {
    await prepararBaseDePrueba();
    // El clon de prueba solo copia tablas: la numeración de órdenes se siembra acá.
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('orden_compra_insumo', 900000)");
    const { idUsuario } = await crearEmpleadoConUsuario();
    usuario = { idUsuario, nombreUsuario: 'Prueba', apellidoUsuario: 'Lineas' };
    const codigo = () => String(700000 + Math.floor(Math.random() * 99999));
    tela = await Material.create({ codigoMaterial: codigo(), nombre: 'Polilicra', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    boton = await Material.create({ codigoMaterial: codigo(), nombre: 'Botón', tipo: 'insumo', unidadCompra: 'bolsa', unidadConsumo: 'unidad' });
    negro = await Atributos.create({ tipo: 'COLOR', valor: `Negro ${randomUUID().slice(0, 4)}`, codigo1: '#000000' });
    rojo = await Atributos.create({ tipo: 'COLOR', valor: `Rojo ${randomUUID().slice(0, 4)}`, codigo1: '#FF0000' });
    proveedorSinCorreo = await Provedores.create({
        razonSocial: 'Sin correo', tipoDocumento: 'NIT', taxIdSupplier: String(Date.now()).slice(-10),
        nombreContacto: 'Contacto', direccionProvedor: 'Calle 1', emailProvedor: `p${randomUUID().slice(0, 8)}@prueba.co`,
        ciudad: '05001', departamento: '05'
    });
    // Un proveedor viejo sin correo: el modelo hoy lo exige, la base no.
    await proveedorSinCorreo.update({ emailProvedor: '' }, { validate: false });
});
after(cerrarBase);

const linea = (material, color = null, extra = {}) => ({
    idMaterial: material.idMaterial, idAtributoColor: color?.idAtributo ?? null,
    unidadCompra: material.unidadCompra, caracteristicas: null, cantidad: 4, valorUnitario: 480000, ...extra
});
const nuevas = (...lineas) => lineas.map((l, indice) => ({ indice, linea: l }));

test('una tela sin color no pasa; un insumo sin colores sí', async () => {
    const errores = await revisarLineasOrden({ nuevas: nuevas(linea(tela), linea(boton)) });
    assert.deepEqual(errores, [{ indice: 0, errores: { idAtributoColor: MENSAJE_FALTA_COLOR } }]);
});

test('el mismo insumo con el mismo color no se repite, ni contra las líneas que la orden ya tiene', async () => {
    const repetidas = await revisarLineasOrden({ nuevas: nuevas(linea(tela, negro), linea(tela, rojo), linea(tela, negro, { cantidad: 3 })) });
    assert.deepEqual(repetidas, [{ indice: 2, errores: { idAtributoColor: MENSAJE_LINEA_REPETIDA } }]);

    const contraGuardada = await revisarLineasOrden({ nuevas: nuevas(linea(tela, negro)), existentes: [linea(tela, negro)] });
    assert.equal(contraGuardada[0].errores.idAtributoColor, MENSAJE_LINEA_REPETIDA);
});

test('otra presentación u otras características no son la misma línea', async () => {
    assert.notEqual(claveLineaOrden(linea(tela, negro)), claveLineaOrden(linea(tela, negro, { unidadCompra: 'kg' })));
    assert.notEqual(claveLineaOrden(linea(tela, negro)), claveLineaOrden(linea(tela, negro, { caracteristicas: { Ancho: '1,60 m' } })));
    // El orden de las características y el JSON guardado como texto no cambian la clave.
    assert.equal(
        claveLineaOrden(linea(tela, negro, { caracteristicas: { a: '1', b: '2' } })),
        claveLineaOrden(linea(tela, negro, { caracteristicas: '{"b":"2","a":"1"}' })));
});

const crear = (body) => llamar(crearOrdenCompra, {
    body: { tipo: 'orden_compra', fechaOrden: '2026-11-26', idProveedores: [proveedorSinCorreo.idProveedor], lineas: [linea(tela, negro)], ...body },
    usuario, empleadoVerificado: null
});

test('enviarAlProveedor solo acepta un booleano y no aplica a una cotización', async () => {
    const texto = await crear({ enviarAlProveedor: 'si' });
    assert.equal(texto.statusCode, 400);
    const cotizacion = await crear({ tipo: 'cotizacion', enviarAlProveedor: true });
    assert.equal(cotizacion.statusCode, 400);
});

test('si el proveedor no puede recibirla, la orden no se crea', async () => {
    const antes = await OrdenesCompra.count({ where: { idProveedor: proveedorSinCorreo.idProveedor } });
    const res = await crear({ enviarAlProveedor: true });
    assert.equal(res.statusCode, 409);
    assert.match(res.body.mensaje, /correo válido/);
    assert.equal(await OrdenesCompra.count({ where: { idProveedor: proveedorSinCorreo.idProveedor } }), antes);
    assert.equal(await OrdenCompraAcceso.count({ where: { enviadoA: '' } }), 0);
});

test('crear una orden con una tela sin color responde el motivo y no guarda nada', async () => {
    const antes = await OrdenesCompra.count({ where: { idProveedor: proveedorSinCorreo.idProveedor } });
    const res = await crear({ lineas: [linea(tela)] });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.mensaje, MENSAJE_FALTA_COLOR);
    assert.equal(await OrdenesCompra.count({ where: { idProveedor: proveedorSinCorreo.idProveedor } }), antes);
});
