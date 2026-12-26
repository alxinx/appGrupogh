// "Eliminar producto": existe solo con NODE_ENV=development y nunca borra uno con historial.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario, crearStock, TIENDA_A } from './bdPrueba.js';
import { levantarApp, cookieDe, pedirCon, darPermiso, permisoEnCatalogo } from './httpPrueba.js';
import { Atributos, Productos, VariacionesProducto, Imagenes, Stock, DetallesPack } from '../models/index.js';
import { rutaProtegida, verificarRol } from '../middlewares/authMiddleware.js';
import permisosAdmin from '../middlewares/permisosAdmin.js';
import adminRoutes from '../routes/adminRoutes.js';

const RECURSO = 'Inventario y Productos';
const entornoOriginal = process.env.NODE_ENV;
let app, quien, sinPermiso, n = 0;

const nuevoProducto = () => Productos.create({ nombreProducto: `Prueba ${++n}`, sku: `E-${n}`, slug: `e-${n}`, activo: true, precioVentaPublicoFinal: 1 });
const eliminar = (idProducto, usuario = quien) =>
    pedirCon(app.base)(`/admin/api/inventario/${idProducto}/eliminar`, { cookie: cookieDe(usuario.idUsuario), metodo: 'POST' });

before(async () => {
    await prepararBaseDePrueba();
    quien = await crearEmpleadoConUsuario();
    await darPermiso(quien.idUsuario, RECURSO, 'administrativo', 'DELETE');
    await permisoEnCatalogo(RECURSO, 'administrativo', 'READ');
    sinPermiso = await crearEmpleadoConUsuario();
    app = await levantarApp(a => a.use('/admin', rutaProtegida, verificarRol('ADMIN'), permisosAdmin, adminRoutes));
});
after(async () => {
    if (entornoOriginal === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = entornoOriginal;
    await app.cerrar();
    await cerrarBase();
});

test('fuera de desarrollo la ruta no existe, tampoco sin NODE_ENV', async () => {
    const p = await nuevoProducto();
    for (const entorno of ['production', undefined]) {
        if (entorno) process.env.NODE_ENV = entorno; else delete process.env.NODE_ENV;
        assert.equal((await eliminar(p.idProducto)).status, 404);
    }
    assert.ok(await Productos.findByPk(p.idProducto));
});

test('en desarrollo exige el permiso DELETE', async () => {
    process.env.NODE_ENV = 'development';
    const p = await nuevoProducto();
    assert.equal((await eliminar(p.idProducto, sinPermiso)).status, 403);
    assert.ok(await Productos.findByPk(p.idProducto));
});

test('en desarrollo borra el producto con sus fotos, stock y variaciones', async () => {
    process.env.NODE_ENV = 'development';
    const p = await nuevoProducto();
    const { idProducto } = p;
    const color = await Atributos.create({ tipo: 'COLOR', valor: 'Negro' });
    await VariacionesProducto.create({ idProducto, idAtributos: `1|${color.idAtributo}`, valor: 0 });
    await Imagenes.create({ idProducto, nombreImagen: 'x.webp', tipo: 'principal' });
    await crearStock({ idProducto, idPuntoVenta: TIENDA_A, cantidadExistente: 3 });
    const r = await eliminar(idProducto);
    assert.equal(r.status, 200);
    for (const modelo of [Productos, Imagenes, Stock, VariacionesProducto]) {
        assert.equal(await modelo.count({ where: { idProducto } }), 0);
    }
});

test('un producto con historial no se borra', async () => {
    process.env.NODE_ENV = 'development';
    const { idProducto } = await nuevoProducto();
    await Imagenes.create({ idProducto, nombreImagen: 'y.webp', tipo: 'principal' });
    await DetallesPack.create({ idPack: randomUUID(), idProducto, cantidad: 1 });
    const r = await eliminar(idProducto);
    assert.equal(r.status, 409);
    assert.match((await r.json()).mensaje, /packs/);
    assert.ok(await Productos.findByPk(idProducto));
    assert.equal(await Imagenes.count({ where: { idProducto } }), 1);
});
