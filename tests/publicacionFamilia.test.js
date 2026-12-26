// Fotos por familia: publicar un color en la web y escribir los textos de toda la familia.
import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import { levantarApp, cookieDe, pedirCon, darPermiso, permisoEnCatalogo } from './httpPrueba.js';
import { Atributos, Categorias, Familia, Imagenes, Productos, VariacionesProducto } from '../models/index.js';
import { rutaProtegida, verificarRol } from '../middlewares/authMiddleware.js';
import adminRoutes from '../routes/adminRoutes.js';
import openaiClient from '../config/openai.js';
import { familiasConFotos, fotosDeFamilia } from '../helpers/fotosProducto.js';
import { cambiarWebDeColor } from '../helpers/publicacionWeb.js';
import { conColor, guardarTextosFamilia, resumenTextosFamilia } from '../helpers/textosFamilia.js';

let app, pedir, quien, sinPermiso, S, M, negro, blanco, bicolor, familia, n = 0;
const producto = async (talla, color, extra = {}, foto = true) => {
    const p = await Productos.create({ nombreProducto: `P ${++n}`, sku: `PF-${n}`, slug: `pf-${n}`, activo: true, idFamilia: familia.idFamilia, idCategoria: '1|2', precioVentaPublicoFinal: 50000, precioVentaMayorista: 30000, ...extra });
    await VariacionesProducto.create({ idProducto: p.idProducto, idAtributos: `${talla.idAtributo}|${color.idAtributo}`, valor: 0 });
    if (foto) await Imagenes.create({ idProducto: p.idProducto, nombreImagen: `${n}.webp`, tipo: 'principal' });
    return p.idProducto;
};
const leer = (id) => Productos.findByPk(id, { raw: true });
const web = (color, publicar) => cambiarWebDeColor({ idFamilia: familia.idFamilia, idColor: color.idAtributo, publicar });
const textos = (t) => guardarTextosFamilia({ idFamilia: familia.idFamilia, ...t });

before(async () => {
    await prepararBaseDePrueba();
    [S, M, negro, blanco, bicolor] = await Promise.all([['TALLA', 'S'], ['TALLA', 'M'], ['COLOR', 'Negro'], ['COLOR', 'Blanco'], ['COLOR', 'Negro + Blanco']]
        .map(([tipo, valor]) => Atributos.create({ tipo, valor })));
    quien = await crearEmpleadoConUsuario();
    await darPermiso(quien.idUsuario, 'Inventario y Productos', 'administrativo', 'EDIT');
    await permisoEnCatalogo('Inventario y Productos', 'administrativo', 'READ');
    sinPermiso = await crearEmpleadoConUsuario();
    app = await levantarApp(a => a.use('/admin', rutaProtegida, verificarRol('ADMIN'), adminRoutes));
    pedir = pedirCon(app.base);
});
beforeEach(async () => { familia = await Familia.create({ nombreFamilia: `Body ${randomUUID().slice(0, 8)}` }); });
after(async () => { await app.cerrar(); await cerrarBase(); });

test('publicar un color publica todas sus tallas activas, y retirarlo las saca', async () => {
    const [s, m, inactivo, otro] = [await producto(S, negro, { web: true }), await producto(M, negro), await producto(M, negro, { activo: false }, false), await producto(S, blanco)];
    const fila = async () => (await familiasConFotos()).find(f => f.idFamilia === familia.idFamilia).porPublicar;
    assert.equal(await fila(), 2);
    const deNegro = async () => { const c = (await fotosDeFamilia(familia.idFamilia)).colores.find(x => x.nombre === 'Negro'); return [c.activos, c.enWeb, c.faltaWeb]; };
    assert.deepEqual(await deNegro(), [2, 1, []]);
    assert.deepEqual(await web(negro, true), { productos: 1 });
    assert.deepEqual(await deNegro(), [2, 2, []]);
    assert.equal(await fila(), 1);
    assert.deepEqual(await Promise.all([s, m, inactivo, otro].map(async id => Boolean((await leer(id)).web))), [true, true, false, false]);
    assert.deepEqual(await web(negro, false), { productos: 2 });
    assert.equal(Boolean((await leer(s)).web), false);
});

test('un color incompleto no se publica y dice qué le falta, pero sí se puede retirar', async () => {
    const s = await producto(S, negro, { web: true });
    const m = await producto(M, negro, { precioVentaMayorista: 0, idCategoria: '0' }, false);
    await assert.rejects(web(negro, true), { status: 409, message: 'Para publicarlo falta: foto, precio público y mayorista, categoría.' });
    assert.equal(Boolean((await leer(m)).web), false);
    await web(negro, false);
    assert.equal(Boolean((await leer(s)).web), false);
    await assert.rejects(web(negro, 'true'), { status: 400 });
    await assert.rejects(web(blanco, true), { status: 404 });
});

test('los textos llenan solo lo vacío, con el color y la frase de cada uno', async () => {
    const [s, m, dos] = [await producto(S, negro, { descripcion: '<p>Propia</p>' }), await producto(M, negro), await producto(S, bicolor)];
    const datos = { descripcion: 'Body en color {color}.\n\nCierre <atrás>.', metaDescripcion: '{color}: body de tiras.', etiquetas: 'body, body de tiras', frases: { [bicolor.idAtributo]: 'Va con todo.' } };
    assert.deepEqual(await textos(datos), { productos: 3 });
    const [deS, deM, deDos] = await Promise.all([s, m, dos].map(leer));
    assert.equal(deS.descripcion, '<p>Propia</p>');
    assert.equal(deS.metaDescripcion, 'Negro: body de tiras.');
    assert.equal(deM.descripcion, '<p>Body en color negro.</p><p>Cierre &lt;atrás&gt;.</p>');
    assert.equal(deDos.descripcion, '<p>Body en color negro y blanco.</p><p>Cierre &lt;atrás&gt;.</p><p>Va con todo.</p>');
    assert.equal(deM.tags, `${familia.nombreFamilia.toLowerCase()} negro, body, body de tiras`);
    assert.deepEqual(await resumenTextosFamilia(familia.idFamilia), { productos: 3, sinDescripcion: 0, sinMeta: 0, sinEtiquetas: 0 });
    assert.deepEqual(await textos(datos), { productos: 0 });
    // Reemplazar toca solo los campos que se escribieron.
    await textos({ descripcion: 'Nueva', reemplazar: true });
    assert.deepEqual([(await leer(s)).descripcion, (await leer(s)).metaDescripcion], ['<p>Nueva</p>', 'Negro: body de tiras.']);
});

test('un texto que no cabe se rechaza entero, y las etiquetas se recortan sin partir palabras', async () => {
    const s = await producto(S, negro);
    await producto(S, bicolor);
    // Cabe con "negro" y no con "negro y blanco": no se guarda ninguno.
    await assert.rejects(textos({ metaDescripcion: `${'a'.repeat(150)} {color}` }), { status: 400 });
    assert.equal((await leer(s)).metaDescripcion, null);
    await assert.rejects(textos({ descripcion: '  ' }), { status: 400 });
    await textos({ etiquetas: Array.from({ length: 40 }, (_, i) => `etiqueta larga ${i}`).join(', ') });
    const { tags } = await leer(s);
    assert.ok(tags.length <= 255 && /etiqueta larga \d+$/.test(tags));
    assert.equal(conColor('Top {COLOR} y {color}', 'Azul Rey'), 'Top azul rey y azul rey');
});

test('por HTTP: exige permiso, y redactar devuelve un borrador sin guardar nada', { skip: !openaiClient && 'sin OPENAI_API_KEY' }, async () => {
    const s = await producto(S, negro);
    const ruta = (r) => `/admin/inventario/fotos/api/${familia.idFamilia}/${r}`;
    const post = (r, cuerpo, u = quien) => pedir(ruta(r), { cookie: cookieDe(u.idUsuario), metodo: 'POST', cuerpo });
    for (const r of ['web', 'redactar', 'textos']) assert.equal((await post(r, {}, sinPermiso)).status, 403);
    // OpenAI simulado: ninguna prueba consulta la API real.
    const crear = mock.method(openaiClient.responses, 'create', async () => ({ output_text: JSON.stringify({ descripcion: 'D', metaDescripcion: 'M', etiquetas: ['a', 'b'], colores: [{ color: 'negro ', frase: 'F' }, { color: 'Inventado', frase: 'X' }] }) }));
    try {
        assert.equal((await post('redactar', { base: 'corto' })).status, 400);
        assert.equal(crear.mock.callCount(), 0);
        const r = await post('redactar', { base: 'body en polilicra con tiras' });
        assert.equal(r.status, 200);
        assert.deepEqual((await r.json()).borrador, { descripcion: 'D', metaDescripcion: 'M', etiquetas: 'a, b', frases: { [negro.idAtributo]: 'F' } });
        assert.equal((await leer(s)).descripcion, null);
        crear.mock.mockImplementation(async () => { throw new Error('caída'); });
        assert.equal((await post('redactar', { base: 'body en polilicra con tiras' })).status, 502);
    } finally { crear.mock.restore(); }
    assert.equal((await post('web', { idColor: negro.idAtributo, publicar: true })).status, 200);
});

test('una ficha publicada conserva su dirección al cambiarle el nombre; una sin publicar la actualiza', async () => {
    const [cat, sub] = [await Categorias.create({ nombreCategoria: 'Bodies', tipo: 'CATEGORIA' }), await Categorias.create({ nombreCategoria: 'Tiras', tipo: 'SUBCATEGORIA' })];
    const editar = async (id, nombre) => {
        const { sku } = await leer(id);
        const f = new FormData();
        for (const [k, v] of Object.entries({ idProducto: id, nombreProducto: nombre, slug: `nuevo-${id.slice(0, 8)}`, sku, activo: 'on', web: 'on', precioVentaPublicoFinal: '50000', precioVentaMayorista: '30000', precioVentaMayoristaSurtido: '0', costo: '0', descripcion: '', metaDescripcion: 'Para Google', tags: '', familia: familia.nombreFamilia, variantes_finales: JSON.stringify({ [S.idAtributo]: [negro.idAtributo] }) })) f.append(k, v);
        f.append('categorias', String(cat.idCategoria)); f.append('categorias', String(sub.idCategoria));
        const r = await fetch(`${app.base}/admin/inventario/editar/${id}`, { method: 'POST', body: f, headers: { Accept: 'application/json', Origin: app.base, Cookie: cookieDe(quien.idUsuario) } });
        assert.ok(r.ok, `${r.status} ${await r.clone().text()}`);
        return leer(id);
    };
    const [publicado, nuevo] = [await producto(S, negro, { web: true }), await producto(S, negro)];
    const antes = (await leer(publicado)).slug;
    const p = await editar(publicado, 'Otro Nombre');
    assert.deepEqual([p.slug, p.nombreProducto, p.metaDescripcion], [antes, 'Otro Nombre', 'Para Google']);
    assert.equal((await editar(nuevo, 'Distinto')).slug, `nuevo-${nuevo.slice(0, 8)}`);
});
