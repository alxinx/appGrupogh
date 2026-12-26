// Fotos por familia: una foto por color queda en todas sus tallas, con un solo archivo.
import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import { levantarApp, cookieDe, pedirCon, darPermiso, permisoEnCatalogo } from './httpPrueba.js';
import s3Client from '../config/r2.js';
import { Atributos, Familia, Productos, VariacionesProducto, Imagenes } from '../models/index.js';
import { rutaProtegida, verificarRol } from '../middlewares/authMiddleware.js';
import adminRoutes from '../routes/adminRoutes.js';
import { familiasConFotos, fotosDeFamilia, agregarFotoAColor, quitarFotoDeColor, elegirPrincipalDeColor, moverFotoDeColor, contarCompletables, completarFotosPorTalla, nombreArchivoFoto } from '../helpers/fotosProducto.js';
import { colorDeArchivo } from '../frontend/src/apps/fotosFamilia/colorDeArchivo.ts';

const entornoOriginal = process.env.NODE_ENV;
let app, quien, sinPermiso, jpg, S, M, negro, blanco, familia, n = 0;
// R2 simulado: ningún test toca el bucket.
const enviados = [];
const deTipo = (tipo) => enviados.filter(c => c.constructor.name === tipo).map(c => c.input.Key);

const producto = async (talla, color) => {
    const p = await Productos.create({ nombreProducto: `F ${++n}`, sku: `F-${n}`, slug: `f-${n}`, activo: true, idFamilia: familia.idFamilia });
    await VariacionesProducto.create({ idProducto: p.idProducto, idAtributos: `${talla.idAtributo}|${color.idAtributo}`, valor: 0 });
    return p.idProducto;
};
const fotosDe = (idProducto) => Imagenes.findAll({ where: { idProducto }, order: ['idMultimedia'], raw: true });
const agregar = (color, extra = {}) => agregarFotoAColor({ idFamilia: familia.idFamilia, idColor: color.idAtributo, buffer: jpg, ...extra });

before(async () => {
    process.env.NODE_ENV = 'test';
    await prepararBaseDePrueba();
    mock.method(s3Client, 'send', async (comando) => { enviados.push(comando); return {}; });
    jpg = await sharp({ create: { width: 400, height: 500, channels: 3, background: '#222' } }).jpeg().toBuffer();
    [S, M, negro, blanco] = await Promise.all([['TALLA', 'S'], ['TALLA', 'M'], ['COLOR', 'Negro'], ['COLOR', 'Blanco']]
        .map(([tipo, valor]) => Atributos.create({ tipo, valor, codigo1: tipo === 'COLOR' ? '#000000' : null })));
    quien = await crearEmpleadoConUsuario();
    await darPermiso(quien.idUsuario, 'Inventario y Productos', 'administrativo', 'EDIT');
    await permisoEnCatalogo('Inventario y Productos', 'administrativo', 'READ');
    sinPermiso = await crearEmpleadoConUsuario();
    app = await levantarApp(a => a.use('/admin', rutaProtegida, verificarRol('ADMIN'), adminRoutes));
});
beforeEach(async () => {
    enviados.length = 0;
    familia = await Familia.create({ nombreFamilia: `Body ${randomUUID().slice(0, 8)}` });
});
after(async () => {
    if (entornoOriginal === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = entornoOriginal;
    await app.cerrar();
    await cerrarBase();
});

test('una foto queda en todas las tallas del color, con un solo archivo y principal solo donde faltaba', async () => {
    const [s, m, otro] = [await producto(S, negro), await producto(M, negro), await producto(S, blanco)];
    await Imagenes.create({ idProducto: s, nombreImagen: 'vieja.webp', tipo: 'principal' });
    assert.deepEqual(await agregar(negro), { productos: 2 });
    assert.equal(deTipo('PutObjectCommand').length, 1);
    const [deS, deM] = [await fotosDe(s), await fotosDe(m)];
    assert.deepEqual(deS.map(f => f.tipo), ['principal', 'galeria']);
    assert.deepEqual(deM.map(f => f.tipo), ['principal']);
    assert.equal(deS[1].nombreImagen, deM[0].nombreImagen);
    assert.equal((await fotosDe(otro)).length, 0);
    // El archivo se llama como lo que muestra, y guarda sus medidas reales.
    assert.match(deM[0].nombreImagen, /^body-[0-9a-f]{8}-negro-[0-9a-f-]{36}\.webp$/);
    assert.deepEqual([deS[1], deM[0]].map(f => [f.ancho, f.alto]), [[400, 500], [400, 500]]);
    const f = (await familiasConFotos()).find(x => x.idFamilia === familia.idFamilia);
    assert.deepEqual([f.productos, f.colores, f.pendientes], [3, 2, 1]);
    const detalle = await fotosDeFamilia(familia.idFamilia);
    assert.deepEqual(detalle.colores.map(c => [c.nombre, c.sinFoto, c.fotos.length]), [['Blanco', 1, 0], ['Negro', 0, 2]]);
});

test('reintentar la misma foto no la duplica, y dos a la vez dejan una sola principal', async () => {
    const s = await producto(S, negro);
    const idFoto = randomUUID();
    await agregar(negro, { idFoto });
    await agregar(negro, { idFoto });
    assert.equal((await fotosDe(s)).length, 1);
    const b = await producto(S, blanco);
    await Promise.all([agregar(blanco), agregar(blanco), agregar(blanco)]);
    assert.equal((await fotosDe(b)).filter(f => f.tipo === 'principal').length, 1);
});

test('quitar promueve la siguiente, y el archivo se borra solo cuando nadie lo usa', async () => {
    const [s, m] = [await producto(S, negro), await producto(M, negro)];
    await producto(S, blanco);
    await agregar(negro);
    await agregar(negro);
    const [primera, segunda] = await fotosDe(s);
    // El mismo archivo en otro color de la familia: no se puede borrar de R2.
    const otra = await producto(M, blanco);
    await Imagenes.create({ idProducto: otra, nombreImagen: primera.nombreImagen, tipo: 'principal' });
    const quitar = (color, nombreImagen) => quitarFotoDeColor({ idFamilia: familia.idFamilia, idColor: color.idAtributo, nombreImagen });
    await quitar(negro, primera.nombreImagen);
    for (const id of [s, m]) assert.deepEqual((await fotosDe(id)).map(f => [f.nombreImagen, f.tipo]), [[segunda.nombreImagen, 'principal']]);
    assert.deepEqual(deTipo('DeleteObjectCommand'), []);
    await quitar(blanco, primera.nombreImagen);
    assert.deepEqual(deTipo('DeleteObjectCommand'), [`productos/${primera.nombreImagen}`]);
    await assert.rejects(quitar(negro, primera.nombreImagen), { status: 404 });
});

test('la principal elegida queda sola en todas las tallas, guardada o recién subida', async () => {
    const [s, m, otro] = [await producto(S, negro), await producto(M, negro), await producto(S, blanco)];
    await agregar(negro);
    await agregar(blanco);
    // Una foto que solo tiene la talla S: al elegirla, la M también la recibe.
    await Imagenes.create({ idProducto: s, nombreImagen: `solo-s-${n}.webp`, tipo: 'galeria' });
    const elegir = (nombreImagen) => elegirPrincipalDeColor({ idFamilia: familia.idFamilia, idColor: negro.idAtributo, nombreImagen });
    const principales = async (id) => (await fotosDe(id)).filter(f => f.tipo === 'principal').map(f => f.nombreImagen);
    await elegir(`solo-s-${n}.webp`);
    for (const id of [s, m]) assert.deepEqual(await principales(id), [`solo-s-${n}.webp`]);
    const deNegro = (await fotosDeFamilia(familia.idFamilia)).colores.find(c => c.nombre === 'Negro').fotos;
    assert.deepEqual(deNegro.map(f => [f.principal, f.tallas.length]), [[true, 2], [false, 2]]);

    const idFoto = randomUUID();
    await agregar(negro, { idFoto, principal: true });
    for (const id of [s, m]) assert.deepEqual(await principales(id), [(await fotosDe(id)).find(f => f.nombreImagen.endsWith(`-negro-${idFoto}.webp`)).nombreImagen]);

    // Una foto de otro color no se puede elegir, y el intento no deja nada escrito.
    const [ajena] = await fotosDe(otro);
    await assert.rejects(elegir(ajena.nombreImagen), { status: 404 });
    assert.equal((await fotosDe(s)).length, 3);
    assert.deepEqual(await principales(otro), [ajena.nombreImagen]);
});

test('mover una foto la pasa a todas las tallas del otro color, y cada color conserva una principal', async () => {
    const [s, m, otro] = [await producto(S, negro), await producto(M, negro), await producto(S, blanco)];
    await agregar(negro);
    await agregar(negro);
    const [primera, segunda] = await fotosDe(s);
    const mover = (de, a, nombreImagen) => moverFotoDeColor({ idFamilia: familia.idFamilia, idColor: de.idAtributo, idColorDestino: a.idAtributo, nombreImagen });
    const resumen = async (id) => (await fotosDe(id)).map(f => [f.nombreImagen, f.tipo, f.ancho]);
    await mover(negro, blanco, primera.nombreImagen);
    assert.deepEqual(await resumen(otro), [[primera.nombreImagen, 'principal', 400]]);
    for (const id of [s, m]) assert.deepEqual(await resumen(id), [[segunda.nombreImagen, 'principal', 400]]);
    // De vuelta: no le quita el puesto a la principal que ya hay. El archivo nunca se borra.
    await mover(blanco, negro, primera.nombreImagen);
    assert.equal((await fotosDe(otro)).length, 0);
    for (const id of [s, m]) assert.deepEqual(await resumen(id), [[segunda.nombreImagen, 'principal', 400], [primera.nombreImagen, 'galeria', 400]]);
    assert.equal(deTipo('DeleteObjectCommand').length + deTipo('DeleteObjectsCommand').length, 0);
    await assert.rejects(mover(blanco, negro, primera.nombreImagen), { status: 404 });
    await assert.rejects(mover(negro, negro, primera.nombreImagen), { status: 400 });
});

test('el nombre de archivo describe la foto y siempre cabe en la columna', () => {
    assert.equal(nombreArchivoFoto('Body Venecia Café + Blanco L/XL', 'x'), 'body-venecia-cafe-blanco-lxl-x.webp');
    assert.equal(nombreArchivoFoto('+++', 'x'), 'producto-x.webp');
    assert.ok(nombreArchivoFoto('Vestido largo manga sisa con herraje dorado '.repeat(4)).length <= 100);
});

test('en desarrollo nunca se borra un archivo del bucket', async () => {
    process.env.NODE_ENV = 'development';
    try {
        const s = await producto(S, negro);
        await agregar(negro);
        const [foto] = await fotosDe(s);
        await quitarFotoDeColor({ idFamilia: familia.idFamilia, idColor: negro.idAtributo, nombreImagen: foto.nombreImagen });
        assert.deepEqual(deTipo('DeleteObjectCommand'), []);
    } finally { process.env.NODE_ENV = 'test'; }
});

test('completar tallas copia la foto del mismo color y no toca los demás', async () => {
    const [s, m, otro] = [await producto(S, negro), await producto(M, negro), await producto(S, blanco)];
    await Imagenes.bulkCreate([{ idProducto: s, nombreImagen: `${n}-a.webp`, tipo: 'principal' }, { idProducto: s, nombreImagen: `${n}-b.webp`, tipo: 'galeria' }]);
    assert.equal(await contarCompletables(), 1);
    const hechos = await Promise.all([completarFotosPorTalla(), completarFotosPorTalla()]);
    assert.equal(hechos[0] + hechos[1], 1);
    assert.deepEqual((await fotosDe(m)).map(f => [f.nombreImagen, f.tipo]), (await fotosDe(s)).map(f => [f.nombreImagen, f.tipo]));
    assert.equal((await fotosDe(otro)).length, 0);
    assert.equal(await contarCompletables(), 0);
});

test('por HTTP: exige permiso, revisa el contenido real y el color', async () => {
    const s = await producto(S, negro);
    const subir = (usuario, { buffer = jpg, idColor = negro.idAtributo } = {}) => {
        const body = new FormData();
        body.append('idColor', String(idColor));
        body.append('foto', new Blob([buffer], { type: 'image/jpeg' }), 'negro.jpg');
        return fetch(`${app.base}/admin/inventario/fotos/api/${familia.idFamilia}`, {
            method: 'POST', body, headers: { Accept: 'application/json', Origin: app.base, Cookie: cookieDe(usuario.idUsuario) }
        });
    };
    assert.equal((await subir(sinPermiso)).status, 403);
    const falsa = await subir(quien, { buffer: Buffer.alloc(500, 'x') });
    assert.equal(falsa.status, 400);
    assert.match((await falsa.json()).mensaje, /JPG, PNG o WebP/);
    assert.equal((await subir(quien, { idColor: 999999 })).status, 404);
    assert.equal(enviados.length, 0);
    assert.equal((await subir(quien)).status, 200);
    assert.equal((await fotosDe(s)).length, 1);
    const pedir = pedirCon(app.base);
    const [guardada] = await fotosDe(s);
    const elegir = (u) => pedir(`/admin/inventario/fotos/api/${familia.idFamilia}/principal`, { cookie: cookieDe(u.idUsuario), metodo: 'POST', cuerpo: { idColor: negro.idAtributo, nombre: guardada.nombreImagen } });
    assert.equal((await elegir(sinPermiso)).status, 403);
    assert.equal((await elegir(quien)).status, 200);
    const mover = await pedir(`/admin/inventario/fotos/api/${familia.idFamilia}/mover`, { cookie: cookieDe(sinPermiso.idUsuario), metodo: 'POST', cuerpo: {} });
    assert.equal(mover.status, 403);
    const lista = await pedir('/admin/inventario/fotos/api', { cookie: cookieDe(quien.idUsuario) });
    assert.equal(lista.status, 200);
    assert.equal((await pedir('/admin/inventario/fotos/api', { cookie: cookieDe(sinPermiso.idUsuario) })).status, 403);
});

test('el color sale del nombre del archivo solo cuando no hay duda', () => {
    const colores = [[1, 'Negro'], [2, 'Azul'], [3, 'Blanco'], [4, 'Negro + Blanco'], [5, 'Café']].map(([idColor, nombre]) => ({ idColor, nombre }));
    const catalogo = [...colores.map(c => c.nombre), 'Azul Rey', 'Rojo'];
    const de = (archivo, familia = 'BODY VENECIA', lista = colores) => colorDeArchivo(archivo, familia, lista, catalogo);
    assert.equal(de('negro.jpg'), 1);
    assert.equal(de('Venecia_NEGRO-2.JPG'), 1);
    assert.equal(de('body venecia cafe (1).png'), 5);
    assert.equal(de('negro-y-blanco.webp'), 4);
    assert.equal(de('azul rey.jpg'), null);          // Azul Rey no está en la familia
    assert.equal(de('IMG_1234.jpg'), null);
    assert.equal(de('negrona.jpg'), null);
    assert.equal(de('negro-azul.jpg'), null);        // dos colores posibles
    assert.equal(de('top negro azul.jpg', 'TOP NEGRO'), 2);
});
