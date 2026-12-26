// El listado de productos del panel manda al navegador solo lo que la tabla muestra.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/bd.js';
import { prepararBaseDePrueba } from './bdPrueba.js';
import { Productos, Imagenes } from '../models/index.js';
import { filterProductListJson } from '../controller/admin/productosController.js';

before(async () => {
    await prepararBaseDePrueba();
    const p = await Productos.create({
        nombreProducto: 'Body Prueba', sku: 'L-1', slug: 'l-1', costo: 4321, descripcion: 'interna',
        precioVentaPublicoFinal: 100, precioVentaMayorista: 80, activo: true, web: false
    });
    await Imagenes.create({ idProducto: p.idProducto, nombreImagen: 'l-1.webp', tipo: 'principal' });
});
after(() => db.close());

test('el listado no manda el costo ni otras columnas internas', async () => {
    let cuerpo;
    const res = { status: () => res, json: (b) => { cuerpo = b; return res; } };
    await filterProductListJson({ query: {} }, res);
    assert.equal(cuerpo.success, true);
    assert.equal(cuerpo.totalRegistros, 1);
    assert.deepEqual(Object.keys(cuerpo.productos[0]).sort(), [
        'activo', 'createdAt', 'idProducto', 'imagenes', 'nombreProducto', 'precioVentaMayorista',
        'precioVentaPublicoFinal', 'sku', 'stockGlobal', 'web'
    ]);
    assert.equal(JSON.parse(JSON.stringify(cuerpo.productos[0].imagenes))[0].nombreImagen, 'l-1.webp');
});
