// El color en la web sale de la variación "talla|color" del producto: filtro, lista de
// filtros y selector de la ficha.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/bd.js';
import { prepararBaseDePrueba } from './bdPrueba.js';
import { Atributos, Familia, Imagenes, Productos, VariacionesProducto } from '../models/index.js';
import { getCatalogo, getFiltros, getProducto } from '../controller/web/catalogoWebController.js';
import { idsDeAtributos } from '../helpers/catalogoWeb.js';

const llamar = async (accion, { query = {}, params = {} } = {}) => {
    let cuerpo;
    const res = { status: () => res, json: (b) => { cuerpo = b; return res; } };
    await accion({ query, params }, res);
    return cuerpo;
};

const ids = {};
before(async () => {
    await prepararBaseDePrueba();
    const atributo = async (tipo, valor, codigo1 = null) => (await Atributos.create({ tipo, valor, codigo1 })).idAtributo;
    const unica = await atributo('TALLA', 'Unica');
    const lxl   = await atributo('TALLA', 'L/XL');
    const negro = await atributo('COLOR', 'Negro', '#000000');
    const cafe  = await atributo('COLOR', 'Café', '#6F4E37');
    const { idFamilia } = await Familia.create({ nombreFamilia: 'BODY VENECIA' });
    const producto = async (nombreProducto, sku, talla, color) => {
        const p = await Productos.create({ nombreProducto, sku, slug: sku, idFamilia, idCategoria: '1', activo: true, web: true, precioVentaPublicoFinal: 100 });
        await VariacionesProducto.create({ idProducto: p.idProducto, idAtributos: `${talla}|${color}`, valor: 0 });
        return p.idProducto;
    };
    ids.cafe     = await producto('Body Venecia Cafe', 'T-1', unica, cafe);
    ids.negro    = await producto('Body Venecia Negro', 'T-2', unica, negro);
    ids.negroLxl = await producto('Body Venecia Negro L/Xl', 'T-3', lxl, negro);
});
after(() => db.close());

test('idAtributos se lee completo, no solo la talla', () => {
    assert.deepEqual(idsDeAtributos('58|15'), [58, 15]);
    assert.deepEqual(idsDeAtributos(null), []);
});

test('el catálogo filtra por color y por talla', async () => {
    const encontrados = async (query) => (await llamar(getCatalogo, { query })).productos.map(p => p.idProducto).sort();
    assert.deepEqual(await encontrados({ color: 'Negro' }), [ids.negro, ids.negroLxl].sort());
    assert.deepEqual(await encontrados({ talla: 'L/XL' }), [ids.negroLxl]);
    assert.deepEqual(await encontrados({ color: 'Café', talla: 'L/XL' }), []);
});

test('los filtros ofrecen los colores que existen', async () => {
    const todos = await llamar(getFiltros);
    assert.deepEqual(todos.colores.map(c => c.valor).sort(), ['Café', 'Negro']);
    assert.deepEqual(todos.tallas.map(t => t.valor).sort(), ['L/XL', 'Unica']);
    const deLxl = await llamar(getFiltros, { query: { talla: 'L/XL' } });
    assert.deepEqual(deLxl.colores.map(c => c.valor), ['Negro']);
});

test('la ficha usa el color real y suma la talla solo si el color se repite', async () => {
    const { producto } = await llamar(getProducto, { params: { slug: 'T-1' } });
    assert.deepEqual(producto.colores.map(c => c.valor), ['Café']);
    const porId = Object.fromEntries(producto.familiares.map(f => [f.idProducto, f]));
    assert.equal(porId[ids.cafe].color, 'Café');
    assert.equal(porId[ids.cafe].colorHex, '#6F4E37');
    assert.equal(porId[ids.negro].color, 'Negro');
    assert.equal(porId[ids.negroLxl].color, 'Negro · L/XL');
});

test('la web recibe la principal primero, con sus medidas', async () => {
    await Imagenes.bulkCreate([
        { idProducto: ids.cafe, nombreImagen: 'espalda.webp', tipo: 'galeria' },
        { idProducto: ids.cafe, nombreImagen: 'frente.webp', tipo: 'principal', ancho: 667, alto: 1000 }
    ]);
    const { producto } = await llamar(getProducto, { params: { slug: 'T-1' } });
    const resumen = (fotos) => fotos.map(f => [f.url.split('/').pop(), f.ancho, f.alto]);
    const esperado = [['frente.webp', 667, 1000], ['espalda.webp', null, null]];
    assert.deepEqual(resumen(producto.imagenes), esperado);
    assert.match(producto.imagen, /frente\.webp$/);
    const hermano = producto.familiares.find(f => f.esActual);
    assert.deepEqual(resumen(hermano.fotos), esperado);
    assert.deepEqual(hermano.imagenes, producto.imagenes.map(f => f.url));
    const tarjeta = (await llamar(getCatalogo)).productos.find(p => p.idProducto === ids.cafe);
    assert.deepEqual([tarjeta.imagen.split('/').pop(), tarjeta.imagenAncho, tarjeta.imagenAlto], esperado[0]);
});
