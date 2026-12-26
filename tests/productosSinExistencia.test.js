// Suspensión de productos con tres meses en cero, y su reactivación.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearStock, crearPack, crearTrasladoEnTransito, TIENDA_A, TIENDA_B } from './bdPrueba.js';
import db from '../config/bd.js';
import { Productos, Stock, DetallesPack, ProductoSinExistencia, ProductoEstado } from '../models/index.js';
import { revisarProductosSinExistencia as revisar } from '../helpers/productosSinExistencia.js';

const DIA1 = new Date('2026-01-10T12:00:00Z');
const CASI = new Date('2026-04-09T12:00:00Z');
const CUMPLE = new Date('2026-04-10T12:00:00Z');
let n = 0;

const producto = async ({ stock = 0, ...datos } = {}) => {
    const p = await Productos.create({ nombreProducto: `P ${++n}`, sku: `S-${n}`, slug: `s-${n}`, activo: true, ...datos });
    if (stock !== null) await crearStock({ idProducto: p.idProducto, idPuntoVenta: TIENDA_A, cantidadExistente: stock });
    return p;
};
const activo = async (p) => (await Productos.findByPk(p.idProducto)).activo;
const reponer = (p, cantidadExistente) => Stock.update({ cantidadExistente }, { where: { idProducto: p.idProducto } });

before(async () => {
    await prepararBaseDePrueba();
    await ProductoSinExistencia.sync();
    await ProductoEstado.sync();
});
beforeEach(async () => {
    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const tabla of ['PRODUCTOS_SIN_EXISTENCIA', 'PRODUCTOS_ESTADOS', 'STOCKS', 'DETALLES_PACK', 'DETALLE_TRASLADOS', 'TRASLADOS', 'DETALLES_PEDIDO_WEB', 'PEDIDOS_WEB', 'PRODUCTOS']) await db.query(`DELETE FROM ${tabla}`);
    await db.query('SET FOREIGN_KEY_CHECKS = 1');
});
after(() => cerrarBase());

test('suspende al cumplir tres meses, ni un día antes, y sin tocar updatedAt', async () => {
    const p = await producto();
    const { updatedAt } = await Productos.findByPk(p.idProducto);
    await revisar({ suspender: true, ahora: DIA1 });
    await revisar({ suspender: true, ahora: CASI });
    assert.equal(await activo(p), true);
    const r = await revisar({ suspender: true, ahora: CUMPLE });
    assert.equal(r.suspendidos.length, 1);
    const despues = await Productos.findByPk(p.idProducto);
    assert.equal(despues.activo, false);
    assert.equal(+despues.updatedAt, +updatedAt);
    assert.deepEqual((await ProductoEstado.findAll()).map(e => e.accion), ['suspendido']);
});

test('sin encenderla solo lleva la cuenta; en simulación no guarda nada', async () => {
    const p = await producto();
    await revisar({ simular: true, suspender: true, ahora: DIA1 });
    assert.equal(await ProductoSinExistencia.count(), 0);
    await revisar({ suspender: false, ahora: DIA1 });
    const r = await revisar({ suspender: false, ahora: CUMPLE });
    assert.equal(r.porSuspender.length, 1);
    assert.equal(r.suspendidos.length, 0);
    assert.equal(await activo(p), true);
});

test('si vuelve a tener existencia, la cuenta empieza de nuevo', async () => {
    const p = await producto();
    await revisar({ suspender: true, ahora: DIA1 });
    await reponer(p, 5);
    await revisar({ suspender: true, ahora: CASI });
    await reponer(p, 0);
    await revisar({ suspender: true, ahora: CUMPLE });
    assert.equal(await activo(p), true);
});

test('el que nunca tuvo existencia no se suspende', async () => {
    const p = await producto({ stock: null });
    await revisar({ suspender: true, ahora: DIA1 });
    const r = await revisar({ suspender: true, ahora: CUMPLE });
    assert.equal(r.nuncaTuvieron, 1);
    assert.equal(await activo(p), true);
});

test('cuenta lo que está en packs y lo que va en traslado', async () => {
    const [empacado, enTienda, vendido, enCamino] = [await producto(), await producto(), await producto(), await producto()];
    const packCon = async (p, estado) => {
        const { idPack } = await crearPack(estado);
        await DetallesPack.create({ idPack, idProducto: p.idProducto, cantidad: 6 });
        return idPack;
    };
    await packCon(empacado, 'EMPACADO');
    const idPack = await packCon(enTienda, 'TRASLADADO');
    await crearStock({ idPack, idPuntoVenta: TIENDA_A, cantidadExistente: 1, estadoInterno: 'CERRADO' });
    await packCon(vendido, 'VENDIDO');
    await crearTrasladoEnTransito({ idOrigen: TIENDA_A, idDestino: TIENDA_B, lineas: [{ idProducto: enCamino.idProducto, cantidad: 2 }] });
    await revisar({ suspender: true, ahora: DIA1 });
    const r = await revisar({ suspender: true, ahora: CUMPLE });
    assert.deepEqual(r.suspendidos.map(p => p.idProducto), [vendido.idProducto]);
});

test('reactiva solo lo que suspendió el sistema', async () => {
    const delSistema = await producto();
    const dePersona = await producto();
    await revisar({ suspender: true, ahora: DIA1 });
    await Productos.update({ activo: false }, { where: { idProducto: dePersona.idProducto } });
    await revisar({ suspender: true, ahora: CUMPLE });
    await reponer(delSistema, 4);
    await reponer(dePersona, 4);
    const r = await revisar({ suspender: false, ahora: CUMPLE });
    assert.deepEqual(r.reactivados.map(p => p.idProducto), [delSistema.idProducto]);
    assert.equal(await activo(delSistema), true);
    assert.equal(await activo(dePersona), false);
});

test('si una persona lo reactiva, tiene otros tres meses', async () => {
    const p = await producto();
    await revisar({ suspender: true, ahora: DIA1 });
    await revisar({ suspender: true, ahora: CUMPLE });
    await Productos.update({ activo: true }, { where: { idProducto: p.idProducto } });
    await revisar({ suspender: true, ahora: CUMPLE });
    assert.equal(await activo(p), true);
    await revisar({ suspender: true, ahora: new Date('2026-07-10T12:00:00Z') });
    assert.equal(await activo(p), false);
});

test('con un pedido web abierto no se suspende', async () => {
    const p = await producto();
    const idPedido = randomUUID();
    await db.transaction(async (transaction) => {
        const insertar = async (tabla, valores) => {
            const [cols] = await db.query(`SHOW COLUMNS FROM ${tabla}`, { transaction });
            const fila = {};
            for (const c of cols) {
                if (c.Field in valores) fila[c.Field] = valores[c.Field];
                else if (c.Null === 'NO' && c.Default === null && !/auto_increment/.test(c.Extra)) {
                    fila[c.Field] = /int|decimal|double/.test(c.Type) ? 1 : /date|time/.test(c.Type) ? new Date() : /^enum/.test(c.Type) ? c.Type.match(/'([^']+)'/)[1] : randomUUID().slice(0, 8);
                }
            }
            const k = Object.keys(fila);
            await db.query(`INSERT INTO ${tabla} (${k.join(',')}) VALUES (${k.map(x => `:${x}`).join(',')})`, { replacements: fila, transaction });
        };
        await db.query('SET FOREIGN_KEY_CHECKS = 0', { transaction });
        await insertar('PEDIDOS_WEB', { idPedido, estado: 'en_revision' });
        await insertar('DETALLES_PEDIDO_WEB', { idPedido, idProducto: p.idProducto });
        await db.query('SET FOREIGN_KEY_CHECKS = 1', { transaction });
    });
    await revisar({ suspender: true, ahora: DIA1 });
    const r = await revisar({ suspender: true, ahora: CUMPLE });
    assert.equal(r.conPedido.length, 1);
    assert.equal(await activo(p), true);
});
