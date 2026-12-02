import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario, llamar } from './bdPrueba.js';
import db from '../config/bd.js';
import { Provedores, Material, OrdenesCompra, DetallesOrdenCompra, OrdenCompraAcceso, OrdenesCompraHistorial } from '../models/index.js';
import { crearEnlacePedido, revocarEnlacePedido, copiarEnlacePedido, pedidoPorToken, motivoSinPortal, urlPedidoProveedor, DIAS_VIGENCIA_ENLACE } from '../helpers/portalProveedor.js';
import { CIFRADO_DISPONIBLE, cifrar, descifrar } from '../helpers/cifrado.js';
import { hashToken } from '../helpers/contrasena.js';
import { construirHtmlPedidoProveedor } from '../helpers/mailPedidoProveedor.js';
import { exigirPedidoPortal, verPedidoPortal } from '../controller/portalProveedorController.js';

// Portal de pedidos de tela, entrega 1 (2026-11-25): el enlace de una orden. Solo el hash se
// guarda, reenviar mata el anterior, y el enlace muere solo con la orden o el proveedor.

let usuario, proveedor, material, codigo = 0;

before(async () => {
    await prepararBaseDePrueba();
    const { idUsuario } = await crearEmpleadoConUsuario();
    usuario = { idUsuario, nombreUsuario: 'Prueba', apellidoUsuario: 'Portal' };
    proveedor = await Provedores.create({
        razonSocial: 'Textiles <b>Prueba</b>', tipoDocumento: 'NIT', taxIdSupplier: String(Date.now()).slice(-10),
        nombreContacto: 'Contacto', direccionProvedor: 'Calle 1', emailProvedor: `p${randomUUID().slice(0, 8)}@prueba.co`,
        ciudad: '05001', departamento: '05'
    });
    material = await Material.create({ codigoMaterial: String(800000 + (Date.now() % 99999)), nombre: 'Poli lycra', tipo: 'materia_prima', unidadCompra: 'kg', unidadConsumo: 'cm' });
});
after(cerrarBase);

const nuevaOrden = async ({ estado = 'enviada', tipo = 'orden_compra' } = {}) => {
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-PP${++codigo}`, tipo, estado, idProveedor: proveedor.idProveedor, origen: 'operador',
        fechaOrden: '2026-11-25', subtotal: 2000000, porcentajeIva: 19, valorIva: 380000, total: 2380000, idUsuarioCrea: usuario.idUsuario
    });
    await DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: material.idMaterial, nombreMaterial: material.nombre,
        codigoMaterialDxf: material.codigoMaterial, cantidad: 100, unidadCompra: 'kg', valorUnitario: 20000, valorTotal: 2000000
    });
    return orden;
};
const enviar = (orden) => db.transaction((transaction) => crearEnlacePedido({ idOrdenCompra: orden.idOrdenCompra, usuario, transaction }));

test('enviar guarda solo el hash del token y deja constancia en el historial', async () => {
    const orden = await nuevaOrden();
    const { token, acceso } = await enviar(orden);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    const fila = await OrdenCompraAcceso.findByPk(acceso.idAcceso, { raw: true });
    assert.equal(fila.tokenHash, hashToken(token));
    assert.ok(!Object.values(fila).includes(token), 'el token en claro no se guarda');
    assert.equal(fila.enviadoA, proveedor.emailProvedor.toLowerCase());
    const [h] = await OrdenesCompraHistorial.findAll({ where: { idOrdenCompra: orden.idOrdenCompra }, raw: true });
    assert.equal(h.accion, 'enlace_proveedor');
});

test('el token abre el pedido, sin datos internos, y cuenta el uso', async () => {
    const orden = await nuevaOrden();
    await orden.update({ notas: 'nota interna de GH' });
    const { token, acceso } = await enviar(orden);
    const pedido = await pedidoPorToken(token);
    assert.equal(pedido.numeroOrden, orden.numeroOrden);
    assert.equal(pedido.lineas.length, 1);
    assert.equal(pedido.lineas[0].cantidad, 100);
    assert.equal(pedido.total, 2380000);
    assert.equal(JSON.stringify(pedido).includes('nota interna'), false);
    assert.equal(JSON.stringify(pedido).includes(usuario.idUsuario), false);
    assert.equal((await OrdenCompraAcceso.findByPk(acceso.idAcceso)).usos, 1);
});

test('reenviar mata el enlace anterior; revocar mata el vigente y pide motivo', async () => {
    const orden = await nuevaOrden();
    const primero = await enviar(orden);
    const segundo = await enviar(orden);
    assert.equal(segundo.reenvio, true);
    assert.equal(await pedidoPorToken(primero.token), null);
    assert.ok(await pedidoPorToken(segundo.token));
    assert.equal(await OrdenCompraAcceso.count({ where: { idOrdenCompra: orden.idOrdenCompra, estado: 'vigente' } }), 1);

    const revocar = (motivo) => db.transaction((transaction) => revocarEnlacePedido({ idOrdenCompra: orden.idOrdenCompra, motivo, usuario, transaction }));
    await assert.rejects(revocar(' '), (e) => e.status === 422);
    await revocar('El proveedor perdió el celular');
    assert.equal(await pedidoPorToken(segundo.token), null);
    await assert.rejects(revocar('Otra vez'), (e) => e.status === 409);
});

test('el enlace muere con la orden, con el proveedor suspendido y con el tiempo', async () => {
    const orden = await nuevaOrden();
    const { token, acceso } = await enviar(orden);

    await orden.update({ estado: 'recibida' });
    assert.equal(await pedidoPorToken(token), null);
    await orden.update({ estado: 'enviada' });
    assert.ok(await pedidoPorToken(token));

    await proveedor.update({ estado: false });
    assert.equal(await pedidoPorToken(token), null);
    await proveedor.update({ estado: true });

    const despues = new Date(acceso.createdAt).getTime() + (DIAS_VIGENCIA_ENLACE + 1) * 24 * 60 * 60 * 1000;
    assert.equal(await pedidoPorToken(token, despues), null);
});

test('no se envía una cotización ni un borrador; el correo se revisa al enviar, no en el portal', async () => {
    await assert.rejects(enviar(await nuevaOrden({ tipo: 'cotizacion' })), (e) => e.status === 409);
    await assert.rejects(enviar(await nuevaOrden({ estado: 'borrador' })), (e) => e.status === 409);
    // El correo no impide que la orden esté en el portal: se revisa al enviar (crearEnlacePedido).
    assert.equal(motivoSinPortal({ tipo: 'orden_compra', estado: 'enviada', proveedor: { estado: true, emailProvedor: 'no-es-correo' } }), null);
});

test('la API pública responde igual a cualquier token que no sirve', async () => {
    const orden = await nuevaOrden();
    const { token } = await enviar(orden);
    // Como en la ruta: primero el middleware del token, después el controlador.
    const pedir = (t) => llamar(async (req, res) => {
        let siguio = false;
        await exigirPedidoPortal(req, res, () => { siguio = true; });
        if (siguio) await verPedidoPortal(req, res);
    }, { ip: `10.9.${codigo}.1`, method: 'GET', path: '/proveedores/pedido', get: (h) => (h === 'X-Token-Pedido' ? t : undefined), socket: {} });

    const ok = await pedir(token);
    assert.equal(ok.statusCode ?? 200, 200);
    assert.equal(ok.body.pedido.numeroOrden, orden.numeroOrden);

    const malos = await Promise.all(['', 'corto', 'x'.repeat(43), `${token}x`].map(pedir));
    for (const r of malos) {
        assert.equal(r.statusCode, 404);
        assert.equal(r.body.mensaje, malos[0].body.mensaje);
    }
});

test('el correo escapa lo que escribió una persona', () => {
    const html = construirHtmlPedidoProveedor({
        url: 'https://grupogh.co/proveedores/pedido#t',
        pedido: {
            numeroOrden: 'OC-1', comprador: 'Grupo GH', fechaOrden: '2026-11-25', fechaEntregaEstimada: null, total: 100,
            proveedor: { razonSocial: 'Textiles <script>x</script>', contacto: null },
            lineas: [{ material: 'Poli <img src=x>', color: { nombre: 'Camel"', hex: 'red;background:url(x)' }, cantidad: 1, unidad: 'kg', valorUnitario: 100, valorTotal: 100 }]
        }
    });
    assert.equal(html.includes('<script>x'), false);
    assert.equal(html.includes('<img src=x>'), false);
    assert.equal(html.includes('url(x)'), false, 'un color que no es hexadecimal no entra al estilo');
});

// ── Copiar enlace y enviar a otro correo (2026-11-26) ──

const copiar = (orden, ahora) => db.transaction((transaction) => copiarEnlacePedido({ idOrdenCompra: orden.idOrdenCompra, usuario, transaction, ahora }));

test('el cifrado devuelve lo mismo y rechaza un valor alterado', { skip: !CIFRADO_DISPONIBLE && 'sin LLAVE_CIFRADO' }, () => {
    const guardado = cifrar('hola');
    assert.notEqual(guardado, cifrar('hola'), 'cada cifrado usa su propio vector');
    assert.equal(descifrar(guardado), 'hola');
    const [v, iv, tag, cuerpo] = guardado.split('.');
    const alterado = [v, iv, tag, (cuerpo[0] === 'A' ? 'B' : 'A') + cuerpo.slice(1)].join('.');
    assert.throws(() => descifrar(alterado));
});

test('copiar devuelve el mismo enlace del correo, sin crear otro, y deja constancia', { skip: !CIFRADO_DISPONIBLE && 'sin LLAVE_CIFRADO' }, async () => {
    const orden = await nuevaOrden();
    const { token, acceso } = await enviar(orden);
    const fila = await OrdenCompraAcceso.findByPk(acceso.idAcceso, { raw: true });
    assert.ok(fila.tokenCifrado && !fila.tokenCifrado.includes(token), 'se guarda cifrado, no en claro');

    assert.equal(await copiar(orden), urlPedidoProveedor(token));
    assert.equal(await OrdenCompraAcceso.count({ where: { idOrdenCompra: orden.idOrdenCompra } }), 1);
    assert.ok(await pedidoPorToken(token), 'el enlace del correo sigue sirviendo');
    const ultima = await OrdenesCompraHistorial.findOne({ where: { idOrdenCompra: orden.idOrdenCompra }, order: [['idHistorial', 'DESC']], raw: true });
    assert.match(ultima.resumen, /Copió el enlace/);
});

test('no se copia un enlace sin cifrar, vencido o desactivado', { skip: !CIFRADO_DISPONIBLE && 'sin LLAVE_CIFRADO' }, async () => {
    const vieja = await nuevaOrden();
    const { acceso } = await enviar(vieja);
    await OrdenCompraAcceso.update({ tokenCifrado: null }, { where: { idAcceso: acceso.idAcceso } });
    await assert.rejects(copiar(vieja), (e) => e.status === 409 && /Reenviar/.test(e.message));

    const otra = await nuevaOrden();
    const { acceso: a2 } = await enviar(otra);
    const despues = new Date(a2.createdAt).getTime() + (DIAS_VIGENCIA_ENLACE + 1) * 24 * 60 * 60 * 1000;
    await assert.rejects(copiar(otra, despues), (e) => e.status === 409 && /venció/.test(e.message));

    await db.transaction((transaction) => revocarEnlacePedido({ idOrdenCompra: otra.idOrdenCompra, motivo: 'prueba', usuario, transaction }));
    await assert.rejects(copiar(otra), (e) => e.status === 409);
});

test('enviar a otro correo: solo esta orden, queda anotado, y uno inválido no pasa', async () => {
    const orden = await nuevaOrden();
    const { acceso } = await db.transaction((transaction) => crearEnlacePedido({ idOrdenCompra: orden.idOrdenCompra, usuario, transaction, correo: ' Compras@Otro.CO ' }));
    assert.equal(acceso.enviadoA, 'compras@otro.co');
    const ficha = await Provedores.findByPk(proveedor.idProveedor, { raw: true });
    assert.equal(ficha.emailProvedor, proveedor.emailProvedor, 'la ficha del proveedor no cambia');
    const ultima = await OrdenesCompraHistorial.findOne({ where: { idOrdenCompra: orden.idOrdenCompra }, order: [['idHistorial', 'DESC']], raw: true });
    assert.match(ultima.resumen, /No es el correo de la ficha/);

    await assert.rejects(
        db.transaction((transaction) => crearEnlacePedido({ idOrdenCompra: orden.idOrdenCompra, usuario, transaction, correo: 'no-es-correo' })),
        (e) => e.status === 422);
});

test('los correos al proveedor invitan a conocer Billware; los demás llevan solo el pie pequeño', async () => {
    const { plantillaMarca } = await import('../helpers/plantillaCorreo.js');
    const html = construirHtmlPedidoProveedor({
        url: 'https://grupogh.co/proveedores/pedido#t',
        pedido: {
            numeroOrden: 'OC-1', comprador: 'Grupo GH', fechaOrden: '2026-11-25', fechaEntregaEstimada: null, total: 100,
            subtotal: 100, porcentajeIva: 0, valorIva: 0, proveedor: { razonSocial: 'X', documento: 'NIT 1', contacto: 'Ana' }, lineas: []
        }
    });
    assert.match(html, /Conoce Billware/);
    assert.match(html, /codedream\.co/);
    const otro = plantillaMarca({ titulo: 'Hola', filasHtml: '' });
    assert.doesNotMatch(otro, /Conoce Billware/);
});
