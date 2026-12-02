import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario, llamar } from './bdPrueba.js';
import db from '../config/bd.js';
import { Provedores, Material, Atributos, OrdenesCompra, DetallesOrdenCompra, DespachoProveedorRollo, OrdenesCompraHistorial } from '../models/index.js';
import { crearEnlacePedido } from '../helpers/portalProveedor.js';
import { guardarBorradorDespacho } from '../helpers/despachosProveedor.js';
import { migrarTablaAppendOnly } from '../seed/tablaAppendOnly.js';
import { DespachoProveedorEstado } from '../models/index.js';
import { exigirPedidoPortal, eventosPedidoPortal } from '../controller/portalProveedorController.js';
import { guardarEdicionOrden } from '../controller/ordenesCompraController.js';
import { permiteEditarLineasOrden } from '../helpers/ordenesCompra.js';

// Editar una orden que el proveedor tiene abierta en el portal (2026-11-26): solo con el token
// se abre el canal, el cambio le llega por ahí sin datos, y los rollos que ya registró de una
// tela que sigue en la orden pasan a la línea nueva; los de una tela que se quitó se descartan.

let usuario, proveedor, tela, negro, rojo, n = 0;

before(async () => {
    await prepararBaseDePrueba();
    await migrarTablaAppendOnly({ modelo: DespachoProveedorEstado, tabla: 'DESPACHOS_PROVEEDOR_ESTADOS', mensaje: 'append-only', argv: [] });
    const { idUsuario } = await crearEmpleadoConUsuario();
    usuario = { idUsuario, nombreUsuario: 'Prueba', apellidoUsuario: 'Vivo' };
    proveedor = await Provedores.create({
        razonSocial: 'Textiles en vivo', tipoDocumento: 'NIT', taxIdSupplier: String(Date.now()).slice(-10),
        nombreContacto: 'Contacto', direccionProvedor: 'Calle 1', emailProvedor: `v${randomUUID().slice(0, 8)}@prueba.co`,
        ciudad: '05001', departamento: '05'
    });
    tela = await Material.create({ codigoMaterial: String(600000 + Math.floor(Math.random() * 99999)), nombre: 'Polilicra', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    negro = await Atributos.create({ tipo: 'COLOR', valor: `Negro ${randomUUID().slice(0, 4)}`, codigo1: '#000000' });
    rojo = await Atributos.create({ tipo: 'COLOR', valor: `Rojo ${randomUUID().slice(0, 4)}`, codigo1: '#FF0000' });
});
after(cerrarBase);

const linea = (color, cantidad = 4) => ({
    idMaterial: tela.idMaterial, nombreMaterial: tela.nombre, codigoMaterialDxf: tela.codigoMaterial,
    cantidad, unidadCompra: 'rollo', valorUnitario: 480000, valorTotal: 480000 * cantidad, idAtributoColor: color.idAtributo
});

async function ordenEnPortal() {
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-VIVO${++n}`, tipo: 'orden_compra', estado: 'enviada', idProveedor: proveedor.idProveedor, origen: 'operador',
        fechaOrden: '2026-11-26', subtotal: 0, porcentajeIva: 19, valorIva: 0, total: 0, idUsuarioCrea: usuario.idUsuario
    });
    const [lNegro, lRojo] = await DetallesOrdenCompra.bulkCreate([linea(negro), linea(rojo)].map(l => ({ ...l, idOrdenCompra: orden.idOrdenCompra })));
    const { token } = await db.transaction((transaction) => crearEnlacePedido({ idOrdenCompra: orden.idOrdenCompra, usuario, transaction }));
    // El proveedor ya guardó rollos de las dos telas en su borrador.
    await db.transaction((transaction) => guardarBorradorDespacho({
        idOrdenCompra: orden.idOrdenCompra, transaction,
        rollos: [{ idLinea: lNegro.idDetalleOrdenCompra, pesoKg: '25' }, { idLinea: lNegro.idDetalleOrdenCompra, pesoKg: '24,5' }, { idLinea: lRojo.idDetalleOrdenCompra, pesoKg: '26' }]
    }));
    return { orden, token, lNegro, lRojo };
}

// Una conexión al canal, sin servidor de por medio: lo que el endpoint escribe queda en `texto`.
function abrirCanal(token) {
    const req = Object.assign(new EventEmitter(), {
        method: 'GET', path: '/proveedores/pedido/eventos', query: {}, ip: '10.0.0.9', socket: {},
        get: (h) => (h.toLowerCase() === 'x-token-pedido' ? token : undefined)
    });
    const res = {
        statusCode: 200, texto: '', headers: {},
        set(k, v) { this.headers[k] = v; return this; }, setHeader(k, v) { this.headers[k] = v; },
        flushHeaders() {}, write(t) { this.texto += t; }, end() { this.cerrado = true; },
        status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }
    };
    return new Promise((resolve) => {
        exigirPedidoPortal(req, res, () => { eventosPedidoPortal(req, res); resolve({ req, res }); })
            .then(() => { if (res.statusCode !== 200) resolve({ req, res }); });
    });
}

const editar = (orden, body) => llamar(guardarEdicionOrden, {
    params: { idOrdenCompra: orden.idOrdenCompra },
    body: { estado: orden.estado, notas: null, fechaEntregaEstimada: null, ...body },
    usuario, empleadoVerificado: null
});

test('el canal solo se abre con el token del enlace', async () => {
    const { req, res } = await abrirCanal('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    assert.equal(res.statusCode, 404);
    assert.equal(res.texto, '');
    req.emit('close');
});

test('una orden de compra enviada se edita; una que avanzó, no', () => {
    assert.equal(permiteEditarLineasOrden({ tipo: 'orden_compra', estado: 'borrador' }), true);
    assert.equal(permiteEditarLineasOrden({ tipo: 'orden_compra', estado: 'enviada' }), true);
    assert.equal(permiteEditarLineasOrden({ tipo: 'orden_compra', estado: 'confirmada' }), false);
    assert.equal(permiteEditarLineasOrden({ tipo: 'orden_compra', estado: 'enviada', entroAlInventario: true }), false);
});

test('editar avisa al portal sin datos, mueve los rollos de la tela que sigue y descarta los de la que se quitó', async () => {
    const { orden, token, lNegro, lRojo } = await ordenEnPortal();
    const canal = await abrirCanal(token);
    assert.equal(canal.res.statusCode, 200);
    assert.match(canal.res.texto, /event: conectado/);

    // Negro pasa de 4 a 6 rollos (editar = quitar y agregar) y rojo se quita.
    const res = await editar(orden, {
        idsLineasEliminar: [lNegro.idDetalleOrdenCompra, lRojo.idDetalleOrdenCompra],
        lineasNuevas: [{ idMaterial: tela.idMaterial, cantidad: 6, unidadCompra: 'rollo', valorUnitario: 480000, idAtributoColor: negro.idAtributo }]
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.rollosProveedor.movidos, 2);
    assert.equal(res.body.rollosProveedor.descartados[0].rollos, 1);

    const [nueva] = await DetallesOrdenCompra.findAll({ where: { idOrdenCompra: orden.idOrdenCompra }, raw: true });
    assert.equal(Number(nueva.cantidad), 6);
    assert.equal(await DespachoProveedorRollo.count({ where: { idDetalleOrdenCompra: nueva.idDetalleOrdenCompra } }), 2);

    assert.match(canal.res.texto, /event: pedido_actualizado\ndata: \{"en":\d+\}/);
    assert.ok(!canal.res.texto.includes('Polilicra') && !canal.res.texto.includes(orden.idOrdenCompra), 'el canal no lleva datos del pedido');
    const h = await OrdenesCompraHistorial.findOne({ where: { idOrdenCompra: orden.idOrdenCompra, accion: 'edicion' }, raw: true });
    assert.match(h.resumen, /Se descartaron 1 rollo que el proveedor había registrado/);
    canal.req.emit('close');
});

test('si el proveedor ya envió su despacho mientras tanto, la edición no pisa nada', async () => {
    const { orden, lRojo } = await ordenEnPortal();
    // El operador abrió la pantalla con la orden "enviada"; el proveedor envía y queda confirmada.
    await OrdenesCompra.update({ estado: 'confirmada' }, { where: { idOrdenCompra: orden.idOrdenCompra } });
    const res = await editar(orden, { estadoLeido: 'enviada', idsLineasEliminar: [lRojo.idDetalleOrdenCompra], lineasNuevas: [] });
    assert.equal(res.statusCode, 409);
    assert.match(res.body.mensaje, /cambió mientras la tenías abierta/);
    assert.equal(await DetallesOrdenCompra.count({ where: { idOrdenCompra: orden.idOrdenCompra } }), 2);
    assert.equal((await OrdenesCompra.findByPk(orden.idOrdenCompra, { raw: true })).estado, 'confirmada', 'no vuelve a enviada');

    // Aun sin el estado leído (otra pantalla), cambiar insumos de una orden que avanzó no pasa.
    const sinEstado = await editar({ ...orden.get(), estado: 'confirmada' }, { idsLineasEliminar: [lRojo.idDetalleOrdenCompra], lineasNuevas: [] });
    assert.equal(sinEstado.statusCode, 409);
});
