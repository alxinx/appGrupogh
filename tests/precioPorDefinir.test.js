import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import db from '../config/bd.js';
import { Provedores, Material, OrdenesCompra, DetallesOrdenCompra, OrdenesCompraHistorial, DespachoProveedorEstado } from '../models/index.js';
import {
    validarLineaOrden, calcularTotalesOrden, precioDesdeRollos, validarRecepcionOrden, lineasSinPrecio
} from '../helpers/ordenesCompra.js';
import { guardarBorradorDespacho, enviarDespacho } from '../helpers/despachosProveedor.js';
import { migrarTablaAppendOnly } from '../seed/tablaAppendOnly.js';

// Precio por definir (decidido con el dueño el 2026-12-01): la materia prima se pide sin valor
// unitario; lo pone el proveedor con su valor por kilo al despachar (si GH no puso uno) y, si
// todavía falta al recibir, se escribe ahí. Nunca entra al inventario en $0.

let proveedor, tela, insumo, idUsuario, n = 0;

before(async () => {
    await prepararBaseDePrueba();
    await migrarTablaAppendOnly({ modelo: DespachoProveedorEstado, tabla: 'DESPACHOS_PROVEEDOR_ESTADOS', mensaje: 'append-only', argv: [] });
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('rollo_tela', 0), ('lote_tela', 0)");
    ({ idUsuario } = await crearEmpleadoConUsuario());
    proveedor = await Provedores.create({
        razonSocial: 'Textiles Prueba', tipoDocumento: 'NIT', taxIdSupplier: String(Date.now()).slice(-10), nombreContacto: 'Ana',
        direccionProvedor: 'Calle 1', emailProvedor: `t${randomUUID().slice(0, 8)}@prueba.co`, ciudad: '05001', departamento: '05'
    });
    const base = 810000 + (Date.now() % 9999);
    tela = await Material.create({ codigoMaterial: String(base), nombre: `Rib ${base}`, tipo: 'materia_prima', unidadCompra: 'kg', unidadConsumo: 'cm' });
    insumo = await Material.create({ codigoMaterial: String(base + 1), nombre: `Argolla ${base}`, tipo: 'insumo', unidadCompra: 'unidad', unidadConsumo: 'unidad' });
});
after(cerrarBase);

const linea = (material, extra = {}) => ({ idMaterial: material.idMaterial, cantidad: '100', unidadCompra: material.unidadCompra, ...extra });

test('la materia prima puede ir sin valor unitario; un insumo no', async () => {
    const sinPrecio = await validarLineaOrden(linea(tela, { valorUnitario: '' }));
    assert.equal(sinPrecio.errores, undefined);
    assert.equal(sinPrecio.datos.valorUnitario, null);
    assert.equal(sinPrecio.datos.valorTotal, null);

    const insumoSinPrecio = await validarLineaOrden(linea(insumo, { valorUnitario: null }));
    assert.ok(insumoSinPrecio.errores?.valorUnitario);

    // Si se escribe, tiene que ser un valor mayor a 0, también en materia prima.
    for (const malo of ['0', '-5', 'abc']) {
        assert.ok((await validarLineaOrden(linea(tela, { valorUnitario: malo }))).errores?.valorUnitario, malo);
    }
    const conPrecio = await validarLineaOrden(linea(tela, { valorUnitario: '18.500' }));
    assert.equal(conPrecio.datos.valorUnitario, 18500);
    assert.equal(conPrecio.datos.valorTotal, 1850000);
});

test('una línea sin precio no suma al total', () => {
    const totales = calcularTotalesOrden([{ valorTotal: 100000 }, { valorTotal: null }], 19);
    assert.deepEqual(totales, { subtotal: 100000, valorIva: 19000, total: 119000 });
    assert.equal(lineasSinPrecio([{ valorUnitario: null }, { valorUnitario: 5 }]), 1);
});

test('el valor por kilo del proveedor se traduce solo por kilo o por rollo', () => {
    const rollos = [{ pesoKg: '20', valorKg: '18000' }, { pesoKg: '30', valorKg: '19000' }, { pesoKg: '10', valorKg: null }];
    assert.equal(precioDesdeRollos('kg', rollos), 18600, 'promedio ponderado por peso, sin el rollo que no trae valor');
    assert.equal(precioDesdeRollos('rollo', rollos), 465000, 'lo cobrado por los rollos con valor, entre cuántos son');
    assert.equal(precioDesdeRollos('metro', rollos), null, 'el kilo no se traduce a metros');
    assert.equal(precioDesdeRollos('kg', [{ pesoKg: '20', valorKg: null }]), null);
});

async function ordenConTela({ precioTela = null } = {}) {
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-PD${++n}`, tipo: 'orden_compra', estado: 'enviada', idProveedor: proveedor.idProveedor, origen: 'operador',
        fechaOrden: '2026-12-01', subtotal: 20000, porcentajeIva: 19, valorIva: 3800, total: 23800, idUsuarioCrea: idUsuario
    });
    const lineaTela = await DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: tela.idMaterial, nombreMaterial: tela.nombre, codigoMaterialDxf: tela.codigoMaterial,
        cantidad: 50, unidadCompra: 'kg', valorUnitario: precioTela, valorTotal: precioTela === null ? null : 50 * precioTela
    });
    await DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: insumo.idMaterial, nombreMaterial: insumo.nombre, codigoMaterialDxf: insumo.codigoMaterial,
        cantidad: 100, unidadCompra: 'unidad', valorUnitario: 200, valorTotal: 20000
    });
    return { orden, lineaTela };
}

const despachar = async (orden, rollos) => {
    await db.transaction((transaction) => guardarBorradorDespacho({ idOrdenCompra: orden.idOrdenCompra, rollos, ip: '10.0.0.1', navegador: 'prueba', transaction }));
    return db.transaction((transaction) => enviarDespacho({
        idOrdenCompra: orden.idOrdenCompra, firmadoPor: 'Ana Pérez', confirmo: true, razonSocial: proveedor.razonSocial, ip: '10.0.0.1', navegador: 'prueba', transaction
    }));
};

test('al enviar el despacho, la línea sin precio toma el valor por kilo del proveedor y el total se recalcula', async () => {
    const { orden, lineaTela } = await ordenConTela();
    const id = lineaTela.idDetalleOrdenCompra;
    await despachar(orden, [{ idLinea: id, pesoKg: '20', valorKg: '18.000' }, { idLinea: id, pesoKg: '30', valorKg: '19.000' }]);

    const lineaDespues = await DetallesOrdenCompra.findByPk(id);
    assert.equal(Number(lineaDespues.valorUnitario), 18600);
    assert.equal(Number(lineaDespues.valorTotal), 930000, '50 kg pedidos × $18.600');
    const ordenDespues = await OrdenesCompra.findByPk(orden.idOrdenCompra);
    assert.equal(Number(ordenDespues.subtotal), 950000, '930.000 de la tela + 20.000 de las argollas');
    assert.equal(Number(ordenDespues.total), 1130500);
    const h = await OrdenesCompraHistorial.findOne({ where: { idOrdenCompra: orden.idOrdenCompra, accion: 'despacho_proveedor' }, raw: true });
    assert.match(h.resumen, /Precio tomado de su valor por kilo/);
});

test('si GH ya puso el precio, el del proveedor no lo cambia', async () => {
    const { orden, lineaTela } = await ordenConTela({ precioTela: 20000 });
    await despachar(orden, [{ idLinea: lineaTela.idDetalleOrdenCompra, pesoKg: '25', valorKg: '15.000' }]);
    assert.equal(Number((await DetallesOrdenCompra.findByPk(lineaTela.idDetalleOrdenCompra)).valorUnitario), 20000);
});

test('al recibir una línea sin precio, el valor es obligatorio', async () => {
    const { lineaTela } = await ordenConTela();
    const detalle = await DetallesOrdenCompra.findByPk(lineaTela.idDetalleOrdenCompra, { include: ['material'] });
    const base = { idDetalleOrdenCompra: detalle.idDetalleOrdenCompra, cantidadLlega: '50', contenido: '1000' };

    const sinValor = validarRecepcionOrden({ lineas: [base] }, [detalle]);
    assert.match(sinValor.errores[0].mensaje, /escribe su valor unitario/);

    const conValor = validarRecepcionOrden({ lineas: [{ ...base, valorUnitario: '18.500' }] }, [detalle]);
    assert.equal(conValor.errores, undefined);
    assert.equal(conValor.datos.lineas[0].valorUnitario, 18500);

    // Si de esa línea no llega nada ahora, no se le pide precio.
    const nada = validarRecepcionOrden({ lineas: [{ ...base, cantidadLlega: '0' }] }, [detalle]);
    assert.match(nada.errores[0].mensaje, /al menos un insumo/);
});
