import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import db from '../config/bd.js';
import {
    Provedores, Material, Atributos, OrdenesCompra, DetallesOrdenCompra, DespachoProveedor,
    DespachoProveedorEstado, OrdenesCompraHistorial
} from '../models/index.js';
import {
    validarRollosDeclarados, guardarBorradorDespacho, enviarDespacho, despachosDeOrden, lineasDeclarables, LIMITES_DESPACHO
} from '../helpers/despachosProveedor.js';
import { plantillaDespacho, leerExcelDespacho } from '../helpers/excelDespacho.js';
import { migrarTablaAppendOnly } from '../seed/tablaAppendOnly.js';

// Portal de proveedores, entrega 2 (2026-11-25): el proveedor declara rollo por rollo lo que
// despacha. Todo pasa por la validación del servidor; lo enviado ya no cambia.

let proveedor, tela, insumo, camel, negro, codigo = 0;

before(async () => {
    await prepararBaseDePrueba();
    await migrarTablaAppendOnly({ modelo: DespachoProveedorEstado, tabla: 'DESPACHOS_PROVEEDOR_ESTADOS', mensaje: 'DESPACHOS_PROVEEDOR_ESTADOS es append-only: no se edita ni se borra.', argv: [] });
    const { idUsuario } = await crearEmpleadoConUsuario();
    proveedor = await Provedores.create({
        razonSocial: 'Telas del Valle', tipoDocumento: 'NIT', taxIdSupplier: String(Date.now()).slice(-10), nombreContacto: 'Carlos',
        direccionProvedor: 'Calle 1', emailProvedor: `t${randomUUID().slice(0, 8)}@prueba.co`, ciudad: '05001', departamento: '05'
    });
    const base = 700000 + (Date.now() % 9999);
    tela = await Material.create({ codigoMaterial: String(base), nombre: 'Poli lycra', tipo: 'materia_prima', unidadCompra: 'kg', unidadConsumo: 'cm' });
    insumo = await Material.create({ codigoMaterial: String(base + 1), nombre: 'Argolla', tipo: 'insumo', unidadCompra: 'unidad', unidadConsumo: 'unidad' });
    camel = await Atributos.create({ tipo: 'COLOR', valor: 'Camel', codigo1: '#C19A6B' });
    negro = await Atributos.create({ tipo: 'COLOR', valor: 'Negro', codigo1: '#000000' });
    global.__idUsuario = idUsuario;
});
after(cerrarBase);

/** Orden con dos líneas de tela (Camel y Negro, a $20.000/kg) y una de insumo. */
async function nuevaOrden() {
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-DP${++codigo}`, tipo: 'orden_compra', estado: 'enviada', idProveedor: proveedor.idProveedor, origen: 'operador',
        fechaOrden: '2026-11-25', subtotal: 0, porcentajeIva: 19, valorIva: 0, total: 0, idUsuarioCrea: global.__idUsuario
    });
    const linea = (material, color, cantidad, unidad, valor) => DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: material.idMaterial, nombreMaterial: material.nombre, codigoMaterialDxf: material.codigoMaterial,
        idAtributoColor: color?.idAtributo ?? null, cantidad, unidadCompra: unidad, valorUnitario: valor, valorTotal: cantidad * valor
    });
    const lineaCamel = await linea(tela, camel, 100, 'kg', 20000);
    const lineaNegro = await linea(tela, negro, 50, 'kg', 20000);
    const lineaArgolla = await linea(insumo, null, 1000, 'unidad', 200);
    return { orden, lineaCamel, lineaNegro, lineaArgolla };
}

const guardar = (orden, rollos, origen) => db.transaction((transaction) => guardarBorradorDespacho({ idOrdenCompra: orden.idOrdenCompra, rollos, origen, ip: '10.0.0.1', navegador: 'prueba', transaction }));
const enviar = (orden, datos) => db.transaction((transaction) => enviarDespacho({ idOrdenCompra: orden.idOrdenCompra, razonSocial: proveedor.razonSocial, ip: '10.0.0.1', navegador: 'prueba', transaction, ...datos }));
const declarablesDe = async (orden) => lineasDeclarables(await DetallesOrdenCompra.findAll({ where: { idOrdenCompra: orden.idOrdenCompra }, include: ['material', 'color'] }));

test('valida cada rollo en el servidor y señala la fila y el campo', async () => {
    const { orden, lineaCamel, lineaArgolla } = await nuevaOrden();
    const declarables = await declarablesDe(orden);
    assert.equal(declarables.length, 2, 'la argolla no es tela: ahí no se declaran rollos');

    const { errores } = validarRollosDeclarados([
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '25.1' },                                 // bien
        { idLinea: lineaArgolla.idDetalleOrdenCompra, pesoKg: '10' },                                 // no es tela
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '0' },                                    // cero
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '25.1234' },                              // 4 decimales
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '-3' },                                   // negativo
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: String(LIMITES_DESPACHO.maxPesoKg + 1) }, // excede
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '20', metros: 'abc' },                    // metros no numéricos
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '20', codigo: 'BL-01' },
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '20', codigo: 'bl-01' },                  // código repetido
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '20', codigo: '<script>' }                 // código con símbolos
    ], declarables);
    const por = (i) => errores.filter(e => e.indice === i).map(e => e.campo);
    assert.deepEqual(por(0), []);
    assert.deepEqual(por(1), ['idLinea']);
    for (const i of [2, 3, 4, 5]) assert.deepEqual(por(i), ['pesoKg'], `fila ${i}`);
    assert.deepEqual(por(6), ['metros']);
    assert.deepEqual(por(8), ['codigo']);
    assert.deepEqual(por(9), ['codigo']);

    const demasiados = Array.from({ length: LIMITES_DESPACHO.maxRollos + 1 }, () => ({ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '1' }));
    assert.equal(validarRollosDeclarados(demasiados, declarables).errores.length, 1);
});

test('guardar reemplaza el borrador; un dato malo no guarda nada', async () => {
    const { orden, lineaCamel, lineaNegro } = await nuevaOrden();
    await guardar(orden, [{ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '25' }]);
    await guardar(orden, [
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '25.1', metros: '61', codigo: 'BL-1' },
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '24.9' },
        { idLinea: lineaNegro.idDetalleOrdenCompra, pesoKg: '23' }
    ], 'excel');
    let { borrador } = await despachosDeOrden(orden.idOrdenCompra);
    assert.equal(borrador.numero, 1);
    assert.deepEqual(borrador.rollos.map(r => [r.consecutivo, r.pesoKg, r.metros]), [[1, 25.1, 61], [2, 24.9, null], [1, 23, null]]);

    await assert.rejects(guardar(orden, [{ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: 'mucho' }]), (e) => e.status === 422 && e.errores[0].campo === 'pesoKg');
    ({ borrador } = await despachosDeOrden(orden.idOrdenCompra));
    assert.equal(borrador.rollos.length, 3, 'el borrador anterior sigue intacto');

    const constancias = await DespachoProveedorEstado.findAll({ where: { idDespacho: (await DespachoProveedor.findOne({ where: { idOrdenCompra: orden.idOrdenCompra } })).idDespacho }, raw: true });
    assert.deepEqual(constancias.map(c => c.accion), ['guardado', 'excel']);
});

test('enviar pide firma y casilla, confirma la orden y deja constancia a nombre del proveedor', async () => {
    const { orden, lineaCamel } = await nuevaOrden();
    await assert.rejects(enviar(orden, { firmadoPor: 'Carlos Gómez', confirmo: true }), (e) => e.status === 409, 'sin rollos no se envía');
    await guardar(orden, [{ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '25' }]);

    await assert.rejects(enviar(orden, { firmadoPor: 'Carlos Gómez', confirmo: 'true' }), (e) => e.status === 422);
    await assert.rejects(enviar(orden, { firmadoPor: 'C', confirmo: true }), (e) => e.status === 422);
    await assert.rejects(enviar(orden, { firmadoPor: 'Carlos <b>', confirmo: true }), (e) => e.status === 422);

    const r = await enviar(orden, { firmadoPor: '  Carlos   Gómez ', confirmo: true });
    assert.equal(r.firmadoPor, 'Carlos Gómez');
    assert.equal((await OrdenesCompra.findByPk(orden.idOrdenCompra)).estado, 'confirmada');
    const h = await OrdenesCompraHistorial.findOne({ where: { idOrdenCompra: orden.idOrdenCompra, accion: 'despacho_proveedor' }, raw: true });
    assert.equal(h.idUsuario, null);
    assert.match(h.usuarioNombre, /^Proveedor · Telas del Valle/);

    await assert.rejects(enviar(orden, { firmadoPor: 'Carlos Gómez', confirmo: true }), (e) => e.status === 409, 'no hay borrador que enviar');
    // Una entrega parcial más: el siguiente borrador es el despacho 2 y el 1 no cambia.
    await guardar(orden, [{ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '30' }]);
    const { borrador, enviados } = await despachosDeOrden(orden.idOrdenCompra);
    assert.equal(borrador.numero, 2);
    assert.deepEqual(enviados[0].rollos.map(x => x.pesoKg), [25]);
});

test('una orden recibida o cancelada no admite despachos', async () => {
    const { orden, lineaCamel } = await nuevaOrden();
    await orden.update({ estado: 'recibida' });
    const validarOrden = (o) => o.estado === 'recibida';
    await assert.rejects(db.transaction((transaction) => guardarBorradorDespacho({
        idOrdenCompra: orden.idOrdenCompra, rollos: [{ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '1' }], transaction, validarOrden
    })), (e) => e.status === 409);
});

test('la constancia del despacho no se edita ni se borra', async () => {
    const fila = await DespachoProveedorEstado.findOne();
    await assert.rejects(() => db.query('UPDATE DESPACHOS_PROVEEDOR_ESTADOS SET resumen = "x" WHERE idRegistro = :id', { replacements: { id: fila.idRegistro } }), /append-only/);
    await assert.rejects(() => db.query('DELETE FROM DESPACHOS_PROVEEDOR_ESTADOS WHERE idRegistro = :id', { replacements: { id: fila.idRegistro } }), /append-only/);
});

test('la plantilla de la orden se llena y se vuelve a leer igual', async () => {
    const { orden, lineaCamel, lineaNegro } = await nuevaOrden();
    const declarables = await declarablesDe(orden);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await plantillaDespacho({ numeroOrden: orden.numeroOrden, declarables }));
    const hoja = wb.getWorksheet('ROLLOS');
    hoja.getRow(2).values = ['Poli lycra · Camel', 25.1, 61, 'BL-1'];
    hoja.getRow(3).values = ['Poli lycra · Negro', '23,4', '', ''];
    hoja.getRow(4).values = ['Poli lycra · Camel', 999, '', ''];
    const archivo = Buffer.from(await wb.xlsx.writeBuffer());

    const vista = await leerExcelDespacho(archivo, declarables);
    assert.equal(vista.filas.length, 3);
    assert.deepEqual(vista.rollos.map(r => [r.idLinea, r.pesoKg]), [[lineaCamel.idDetalleOrdenCompra, '25.1'], [lineaNegro.idDetalleOrdenCompra, '23.4']]);
    assert.match(vista.filas[2].error, /no puede pasar/);
});

test('lee el Excel propio del proveedor por color y avisa si el precio no coincide', async () => {
    const { orden, lineaNegro } = await nuevaOrden();
    const declarables = await declarablesDe(orden);
    const wb = new ExcelJS.Workbook();
    const hoja = wb.addWorksheet('POLI LYCRA');
    hoja.addRow(['Remisión 123']);
    hoja.addRow(['COLOR', 'KG', 'VALOR KG', 'TOTAL']);
    hoja.addRow(['NEGRO', 23.7, 21000, 497700]);
    hoja.addRow(['VINO', 23.0, 20000, 460000]);
    const vista = await leerExcelDespacho(Buffer.from(await wb.xlsx.writeBuffer()), declarables);
    assert.deepEqual(vista.rollos.map(r => r.idLinea), [lineaNegro.idDetalleOrdenCompra]);
    assert.match(vista.filas[1].error, /VINO/);
    assert.equal(vista.avisos.length, 1);
    assert.match(vista.avisos[0], /Se mantiene el de la orden/);

    await assert.rejects(leerExcelDespacho(Buffer.from('no soy un excel'), declarables), (e) => e.status === 422);
});
