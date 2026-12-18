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
    validarRollosDeclarados, guardarBorradorDespacho, enviarDespacho, despachosDeOrden, lineasDeclarables, LIMITES_DESPACHO, seDeclaraEnPortal,
    datosEtiquetasDespacho, lineasEtiquetaDeclarado, rollosEnviadosPorLinea, devolverRollosDeclarados, devolucionesSinReemplazo, devolverRollosDeBodega, decidirDevolucion
} from '../helpers/despachosProveedor.js';
import { validarRecepcionOrden } from '../helpers/ordenesCompra.js';
import { construirHtmlDevolucion } from '../helpers/mailPedidoProveedor.js';
import { migrarDevolucionRollos } from '../seed/migracionDevolucionRollos.js';
import { plantillaDespacho, leerExcelDespacho } from '../helpers/excelDespacho.js';
import { crearRollosSinMedir, medirRollo, tenderRollos } from '../helpers/rollosTela.js';
import { tableroCorte } from '../helpers/tableroCorte.js';
import { migrarTablaAppendOnly } from '../seed/tablaAppendOnly.js';

// Portal de proveedores, entrega 2 (2026-11-25): el proveedor declara rollo por rollo lo que
// despacha. Todo pasa por la validación del servidor; lo enviado ya no cambia.

let proveedor, tela, insumo, camel, negro, codigo = 0;

before(async () => {
    await prepararBaseDePrueba();
    await migrarTablaAppendOnly({ modelo: DespachoProveedorEstado, tabla: 'DESPACHOS_PROVEEDOR_ESTADOS', mensaje: 'DESPACHOS_PROVEEDOR_ESTADOS es append-only: no se edita ni se borra.', argv: [] });
    // El clon de prueba no trae las secuencias: los rollos enviados toman su código R-N de aquí.
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('rollo_tela', 0), ('lote_tela', 0)");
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

test('la etiqueta del despacho muestra el código de bodega y el color sin el prefijo de orden', () => {
    const [codigo] = lineasEtiquetaDeclarado({
        codigoRollo: 'R-45', numeroOrden: 'OC-12', color: 'Camel', material: 'Poli lycra',
        pesoKg: 25.1, lote: 'L-1', numeroDespacho: 1, consecutivo: 1
    });
    assert.equal(codigo.texto, 'R-45 - Camel');
});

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

test('la plantilla viene llena (una fila por rollo, con tela y color) y se vuelve a leer igual', async () => {
    const { orden, lineaCamel, lineaNegro } = await nuevaOrden();
    // Camel se pide por rollos (3) y ya tiene uno guardado; Negro sigue por kilo (sin tope).
    await lineaCamel.update({ cantidad: 3, unidadCompra: 'rollo', valorTotal: 3 * 20000 });
    await guardar(orden, [{ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '25,1', valorKg: '18.500' }]);
    const declarables = await declarablesDe(orden);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await plantillaDespacho({
        numeroOrden: orden.numeroOrden, declarables,
        borrador: (await despachosDeOrden(orden.idOrdenCompra)).borrador.rollos
    }));
    const hoja = wb.getWorksheet('ROLLOS');
    const fila = (n) => hoja.getRow(n).values.slice(1, 6);
    assert.deepEqual(hoja.getRow(1).values.slice(1, 6), ['NUM', 'TELA', 'COLOR', 'KG', 'VALOR KG']);
    assert.deepEqual(fila(2), [1, 'Poli lycra', 'Camel', 25.1, 18500]);       // lo guardado
    assert.deepEqual(fila(3).slice(0, 3), [2, 'Poli lycra', 'Camel']);         // los otros 2 rollos pedidos
    assert.deepEqual(fila(4).slice(0, 3), [3, 'Poli lycra', 'Camel']);
    assert.deepEqual(fila(5).slice(0, 3), [4, 'Poli lycra', 'Negro']);         // por kilo: una fila

    // Hoja protegida: NUM, TELA y COLOR bloqueados en las filas llenas; KG y VALOR KG libres;
    // en las filas libres también se eligen TELA y COLOR. Las filas alternan su color.
    assert.ok(hoja.sheetProtection?.sheet, 'la hoja va protegida');
    assert.notEqual(hoja.getCell('B2').protection?.locked, false, 'en Excel una celda está bloqueada salvo que diga lo contrario');
    assert.equal(hoja.getCell('D2').protection?.locked, false);
    assert.equal(hoja.getCell('E2').protection?.locked, false);
    assert.equal(hoja.getCell('B6').protection?.locked, false, 'fila libre: se elige la tela');
    assert.notEqual(hoja.getCell('B2').fill?.fgColor?.argb, hoja.getCell('B3').fill?.fgColor?.argb, 'franjas alternas');

    // El proveedor llena dos rollos de Camel (el tercero lo deja vacío) y uno de Negro con un peso imposible.
    hoja.getCell('D3').value = 24.6;
    hoja.getCell('E3').value = '$ 18.500';
    hoja.getCell('D5').value = 999;
    const vista = await leerExcelDespacho(Buffer.from(await wb.xlsx.writeBuffer()), declarables);
    assert.equal(vista.filas.length, 3, 'la fila de Camel vacía no cuenta');
    assert.deepEqual(vista.rollos.map(r => [r.idLinea, r.pesoKg]), [[lineaCamel.idDetalleOrdenCompra, '25.1'], [lineaCamel.idDetalleOrdenCompra, '24.6']]);
    assert.match(vista.filas[2].error, /no puede pasar/);

    // El valor por kilo se guarda tal como lo escribió ("$ 18.500" son dieciocho mil quinientos).
    await guardar(orden, vista.rollos);
    const { borrador } = await despachosDeOrden(orden.idOrdenCompra);
    assert.deepEqual(borrador.rollos.map(r => r.valorKg), [18500, 18500]);
});

test('lee el Excel propio del proveedor (NUM, TELA, COLOR, KG, VALOR KILOGRAMO) y marca los rollos de más', async () => {
    const { orden, lineaCamel, lineaNegro } = await nuevaOrden();
    await lineaCamel.update({ cantidad: 1, unidadCompra: 'rollo', valorTotal: 20000 });
    const declarables = await declarablesDe(orden);
    const wb = new ExcelJS.Workbook();
    const hoja = wb.addWorksheet('POLI LYCRA');
    hoja.addRow(['Remisión 123']);
    hoja.addRow(['Num', 'Tela', 'Color', 'KG', 'Valor Kilogramo']);
    hoja.addRow([1, 'Poli lycra', 'NEGRO', 23.7, 21000]);
    hoja.addRow([2, 'Poli lycra', 'Camel', 22.1, 21000]);
    hoja.addRow([3, 'Poli lycra', 'Camel', 22.4, 21000]);   // la orden pide 1 rollo de Camel
    hoja.addRow([4, 'Poli lycra', 'VINO', 23.0, 20000]);
    const vista = await leerExcelDespacho(Buffer.from(await wb.xlsx.writeBuffer()), declarables);
    assert.deepEqual(vista.rollos.map(r => r.idLinea), [lineaNegro.idDetalleOrdenCompra, lineaCamel.idDetalleOrdenCompra]);
    assert.match(vista.filas[2].error, /pide 1 rollo de esta tela: este sobra/);
    assert.match(vista.filas[3].error, /VINO/);
    assert.equal(vista.avisos.length, 0, 'el valor por kilo ya no se descarta: es un dato del rollo');

    await assert.rejects(leerExcelDespacho(Buffer.from('no soy un excel'), declarables), (e) => e.status === 422);
});

test('en el portal se declara toda materia prima (en cm, por kilo o por unidad); un insumo no', () => {
    assert.equal(seDeclaraEnPortal({ tipo: 'materia_prima', unidadConsumo: 'cm' }), true);    // Mallatex
    assert.equal(seDeclaraEnPortal({ tipo: 'materia_prima', unidadConsumo: 'g' }), true);     // Rib, por kilo
    assert.equal(seDeclaraEnPortal({ tipo: 'materia_prima', unidadConsumo: 'unidad' }), true); // Blonda
    assert.equal(seDeclaraEnPortal({ tipo: 'insumo', unidadConsumo: 'unidad' }), false);       // argolla
    assert.equal(seDeclaraEnPortal(null), false);
});

test('pedida por rollos: el proveedor no declara más rollos de los pedidos, ni sumando lo ya enviado', async () => {
    const { orden, lineaCamel } = await nuevaOrden();
    await lineaCamel.update({ cantidad: 3, unidadCompra: 'rollo', valorTotal: 3 * 20000 });
    const rollo = (peso) => ({ idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: peso });

    await assert.rejects(guardar(orden, [rollo('20'), rollo('21'), rollo('22'), rollo('23')]), (e) =>
        e.status === 422 && e.errores.length === 1 && e.errores[0].indice === 3 && /pide 3 rollos de esta tela: este sobra/.test(e.errores[0].mensaje));

    await guardar(orden, [rollo('20'), rollo('21')]);
    await enviar(orden, { firmadoPor: 'Carlos Gómez', confirmo: true });
    // Despacho 2: quedaba 1 rollo por enviar.
    await assert.rejects(guardar(orden, [rollo('20'), rollo('21')]), (e) => e.status === 422 && /ya enviaste 2/.test(e.errores[0].mensaje));
    await guardar(orden, [rollo('19')]);

    // El operador baja la cantidad a 2 después de que el proveedor guardó: no se puede enviar.
    await lineaCamel.update({ cantidad: 2 });
    await assert.rejects(enviar(orden, { firmadoPor: 'Carlos Gómez', confirmo: true }), (e) => e.status === 409 && /Revisa tus rollos/.test(e.message));
});

test('el correo de constancia lleva la lista rollo por rollo solo si el proveedor la pidió', async () => {
    const { construirHtmlDespachoRecibido } = await import('../helpers/mailPedidoProveedor.js');
    const pedido = {
        numeroOrden: 'OC-9', proveedor: { razonSocial: 'Telas', contacto: 'Ana' },
        lineas: [{ idLinea: 1, material: 'Blonda <b>', color: { nombre: 'Lila' } }]
    };
    const despacho = {
        numero: 1, firmadoPor: 'Carlos',
        rollos: [{ idLinea: 1, pesoKg: 22.8, metros: null, valorKg: 18500 }, { idLinea: 1, pesoKg: 22.4, metros: null, valorKg: null }]
    };
    const sin = construirHtmlDespachoRecibido({ pedido, despacho });
    const con = construirHtmlDespachoRecibido({ pedido, despacho, conLista: true });
    assert.doesNotMatch(sin, /Lista de despacho/);
    assert.match(con, /Lista de despacho/);
    assert.match(con, /Rollo 2/);
    assert.match(con, /\$18\.500\/kg/);
    assert.ok(!con.includes('<b>'), 'lo que escribió una persona va escapado');
});

test('al enviar, cada rollo toma su código de bodega: el panel lo ve e imprime, el portal no', async () => {
    const { orden, lineaCamel, lineaNegro } = await nuevaOrden();
    await guardar(orden, [
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '20' },
        { idLinea: lineaCamel.idDetalleOrdenCompra, pesoKg: '21' },
        { idLinea: lineaNegro.idDetalleOrdenCompra, pesoKg: '22' }
    ], 'portal');
    const { borrador } = await despachosDeOrden(orden.idOrdenCompra, { paraPanel: true });
    assert.ok(borrador.rollos.every(r => r.codigoRollo === null), 'el borrador no reserva códigos');

    await enviar(orden, { firmadoPor: 'Diego Perez', confirmo: true });
    const panel = await despachosDeOrden(orden.idOrdenCompra, { paraPanel: true });
    const codigos = panel.enviados[0].rollos.map(r => r.codigoRollo);
    assert.ok(codigos.every(c => /^R-\d+$/.test(c)), 'todos con código R-N');
    // El lote se reserva al enviar: uno por línea (tela + color) del despacho.
    const lotes = panel.enviados[0].rollos.map(r => r.lote);
    assert.ok(lotes.every(l => /^LOT-\d{4}-\d{3,}$/.test(l)), 'todos con lote');
    assert.equal(lotes[0], lotes[1], 'los dos rollos camel comparten lote');
    assert.notEqual(lotes[0], lotes[2], 'el negro va en otro lote');
    assert.equal(new Set(codigos).size, 3, 'códigos distintos');

    const portal = await despachosDeOrden(orden.idOrdenCompra);
    assert.ok(portal.enviados[0].rollos.every(r => !('codigoRollo' in r) && !('idRolloDeclarado' in r)), 'el portal no recibe código ni id');

    // "Por llegar" del panel de corte (2026-12-02): los dos lotes, con sus rollos y kilos
    // declarados, sin ids ni costos.
    const enCamino = (await tableroCorte()).porLlegar.filter(l => l.orden === orden.numeroOrden);
    assert.deepEqual(enCamino.map(l => [l.lote, l.color, l.rollos.length, l.kg]), [[lotes[0], 'Camel', 2, 41], [lotes[2], 'Negro', 1, 22]]);
    assert.equal(enCamino[0].proveedor, 'Telas del Valle');
    assert.equal(enCamino[0].despacho, 1);
    assert.doesNotMatch(JSON.stringify(enCamino), /idOrdenCompra|idDespacho|idRolloDeclarado|valorKg|costo/);

    // La etiqueta sale desde que el proveedor envía (2026-12-17), para adelantar trabajo: ya trae
    // su código y su lote, y la fecha del envío mientras no llegue.
    const antes = await datosEtiquetasDespacho(orden.idOrdenCompra);
    assert.equal(antes.length, 3, 'antes de recibir ya se imprimen');
    assert.deepEqual(antes.map(f => f.codigoRollo).sort(), [...codigos].sort());
    assert.ok(antes.every(f => f.lote && f.createdAt), 'con lote y fecha');
    const actor = { origen: 'panel', idUsuario: null, nombreUsuario: 'test', empleado: null };
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('lote_tela', 0)");
    await db.transaction(async (transaction) => {
        for (const [linea, codigo] of [[lineaCamel, codigos[0]], [lineaCamel, codigos[1]], [lineaNegro, codigos[2]]]) {
            const lote = panel.enviados[0].rollos.find(r => r.codigoRollo === codigo).lote;
            await crearRollosSinMedir({ detalle: linea, rollos: [{ codigo, pesoKg: '20', lote }], costoRollo: 1000, ivaRollo: 0, actor, transaction });
        }
    });
    const todas = await datosEtiquetasDespacho(orden.idOrdenCompra);
    assert.equal(todas.length, 3);
    // Recibidos, ya no están por llegar.
    assert.equal((await tableroCorte()).porLlegar.filter(l => l.orden === orden.numeroOrden).length, 0, 'recibido sale de por llegar');
    assert.equal(todas[0].lote, lotes[0], 'la etiqueta lleva el lote');
    const { InsumoRollo } = await import('../models/index.js');
    assert.equal((await InsumoRollo.findOne({ where: { codigoRollo: codigos[0] } })).lote, lotes[0], 'el rollo nace en bodega con el lote reservado');
    const una = await datosEtiquetasDespacho(orden.idOrdenCompra, [String(panel.enviados[0].rollos[2].idRolloDeclarado)]);
    assert.deepEqual(una.map(f => f.codigoRollo), [codigos[2]], 'solo la pedida');
    const ajena = await datosEtiquetasDespacho(randomUUID(), [String(panel.enviados[0].rollos[0].idRolloDeclarado)]);
    assert.equal(ajena.length, 0, 'un rollo de otra orden no se imprime');
});

test('devolver un rollo al recibir: no entra, el proveedor ve el motivo y le vuelve el cupo', async () => {
    await migrarDevolucionRollos();
    const proveedorRollos = proveedor;
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-DV${++codigo}`, tipo: 'orden_compra', estado: 'enviada', idProveedor: proveedorRollos.idProveedor, origen: 'operador',
        fechaOrden: '2026-12-02', subtotal: 0, porcentajeIva: 19, valorIva: 0, total: 0, idUsuarioCrea: global.__idUsuario
    });
    const telaRollo = await Material.create({ codigoMaterial: String(760000 + (Date.now() % 9999)), nombre: 'Polilicra', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    const linea = await DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: telaRollo.idMaterial, nombreMaterial: telaRollo.nombre, codigoMaterialDxf: telaRollo.codigoMaterial,
        idAtributoColor: camel.idAtributo, cantidad: 2, unidadCompra: 'rollo', valorUnitario: 450000, valorTotal: 900000
    });
    await guardar(orden, [{ idLinea: linea.idDetalleOrdenCompra, pesoKg: '23.4' }, { idLinea: linea.idDetalleOrdenCompra, pesoKg: '22.5' }], 'portal');
    await enviar(orden, { firmadoPor: 'Diego Perez', confirmo: true });
    const [r1, r2] = (await despachosDeOrden(orden.idOrdenCompra, { paraPanel: true })).enviados[0].rollos.map(r => r.codigoRollo);
    const declarados = new Map([[linea.idDetalleOrdenCompra, [{ codigo: r1, pesoKg: 23.4 }, { codigo: r2, pesoKg: 22.5 }]]]);
    const detalle = await DetallesOrdenCompra.findByPk(linea.idDetalleOrdenCompra, { include: ['material'] });
    const recibir = (l) => validarRecepcionOrden({ lineas: [{ idDetalleOrdenCompra: linea.idDetalleOrdenCompra, ...l }] }, [detalle], declarados);

    // Validación: motivo obligatorio, solo declarados, no llegar y devolverse a la vez.
    assert.match(recibir({ cantidadLlega: '0', devueltos: [{ codigo: r1, motivo: 'no' }] }).errores[0].mensaje, /por qué se devuelve/);
    assert.match(recibir({ cantidadLlega: '0', devueltos: [{ codigo: 'R-999999', motivo: 'Manchado' }] }).errores[0].mensaje, /no está en lo que declaró/);
    assert.match(recibir({ cantidadLlega: '1', rollos: [{ codigo: r1 }], devueltos: [{ codigo: r1, motivo: 'Manchado' }] }).errores[0].mensaje, /llegar y devolverse/);
    // Solo devoluciones también es una recepción válida.
    const { datos } = recibir({ cantidadLlega: '1', rollos: [{ codigo: r2 }], devueltos: [{ codigo: r1, motivo: '  Manchado en el borde ' }] });
    assert.deepEqual(datos.devueltos, [{ codigo: r1, motivo: 'Manchado en el borde', idDetalleOrdenCompra: linea.idDetalleOrdenCompra }]);

    assert.equal((await rollosEnviadosPorLinea(orden.idOrdenCompra)).get(linea.idDetalleOrdenCompra), 2);
    await db.transaction(t => devolverRollosDeclarados({ idOrdenCompra: orden.idOrdenCompra, devueltos: datos.devueltos, empleado: { nombre: 'Ana Ruiz' }, transaction: t }));
    // Dos veces no: ya está devuelto.
    await assert.rejects(() => db.transaction(t => devolverRollosDeclarados({ idOrdenCompra: orden.idOrdenCompra, devueltos: datos.devueltos, empleado: null, transaction: t })), /cambió mientras tanto/);

    // Le vuelve el cupo al proveedor y queda esperando el reemplazo.
    assert.equal((await rollosEnviadosPorLinea(orden.idOrdenCompra)).get(linea.idDetalleOrdenCompra), 1);
    assert.equal((await devolucionesSinReemplazo([detalle])).get(linea.idDetalleOrdenCompra), 1);
    // El portal ve cuándo y por qué, no quién; el panel también ve quién.
    const portal = (await despachosDeOrden(orden.idOrdenCompra)).enviados[0].rollos;
    assert.equal(portal[0].devuelto.motivo, 'Manchado en el borde');
    assert.equal(portal[0].devuelto.por, undefined);
    assert.equal(portal[1].devuelto, null);
    assert.equal((await despachosDeOrden(orden.idOrdenCompra, { paraPanel: true })).enviados[0].rollos[0].devuelto.por, 'Ana Ruiz');
    // No está "por llegar" en el panel de corte.
    const enCamino = (await tableroCorte()).porLlegar.filter(l => l.orden === orden.numeroOrden).flatMap(l => l.rollos.map(r => r.codigo));
    assert.deepEqual(enCamino, [r2]);
    // El correo al proveedor lleva el motivo (escapado).
    const html = construirHtmlDevolucion({
        pedido: { numeroOrden: orden.numeroOrden, proveedor: { contacto: 'Carlos' }, lineas: [{ idLinea: linea.idDetalleOrdenCompra, material: 'Polilicra', color: { nombre: 'Camel' } }] },
        devueltos: [{ idDetalleOrdenCompra: linea.idDetalleOrdenCompra, codigo: r1, motivo: 'Manchado <b>', pesoKg: 23.4 }]
    });
    assert.match(html, /Te devolvimos un rollo/);
    assert.match(html, /Manchado &lt;b&gt;/);
    assert.match(html, /reponerlo con otro rollo/);
    assert.match(html, /descontarlo de la factura/);

    // El proveedor manda el reemplazo: entra en el cupo y ya no queda nada esperando.
    await guardar(orden, [{ idLinea: linea.idDetalleOrdenCompra, pesoKg: '24' }], 'portal');
    await enviar(orden, { firmadoPor: 'Diego Perez', confirmo: true });
    assert.equal((await devolucionesSinReemplazo([detalle])).size, 0);
});

test('el cortador devuelve rollos de bodega: salen del inventario, el proveedor recupera el cupo y la orden se reabre', async () => {
    const { InsumoRollo, InsumoRolloEstado, InsumoCapa } = await import('../models/index.js');
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-DB${++codigo}`, tipo: 'orden_compra', estado: 'enviada', idProveedor: proveedor.idProveedor, origen: 'operador',
        fechaOrden: '2026-12-02', subtotal: 0, porcentajeIva: 19, valorIva: 0, total: 0, idUsuarioCrea: global.__idUsuario
    });
    const telaRollo = await Material.create({ codigoMaterial: String(770000 + (Date.now() % 9999)), nombre: 'Polilicra B', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm', reposoHoras: 24 });
    const linea = await DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: telaRollo.idMaterial, nombreMaterial: telaRollo.nombre, codigoMaterialDxf: telaRollo.codigoMaterial,
        idAtributoColor: negro.idAtributo, cantidad: 2, unidadCompra: 'rollo', valorUnitario: 450000, valorTotal: 900000, cantidadRecibida: 2
    });
    await guardar(orden, [{ idLinea: linea.idDetalleOrdenCompra, pesoKg: '23' }, { idLinea: linea.idDetalleOrdenCompra, pesoKg: '24' }], 'portal');
    await enviar(orden, { firmadoPor: 'Diego Perez', confirmo: true });
    const declarados = (await despachosDeOrden(orden.idOrdenCompra, { paraPanel: true })).enviados[0].rollos;
    const actor = { origen: 'portal', idUsuario: null, nombreUsuario: 'Cortador', empleado: { idEmpleado: null, nombre: 'Ana Ruiz', codigoEmpleado: '00007' } };
    // Llegan los dos; uno se mide (tiene capa) y los dos se tienden.
    const [a, b] = await db.transaction(t => crearRollosSinMedir({ detalle: linea, rollos: declarados.map(r => ({ codigo: r.codigoRollo, pesoKg: String(r.pesoKg), lote: r.lote })), costoRollo: 450000, ivaRollo: 0, actor, transaction: t }));
    await db.transaction(t => medirRollo({ idRollo: b.idRollo, idMaterial: telaRollo.idMaterial, metrajeCm: 6000, actor, transaction: t }));
    await db.transaction(t => tenderRollos({ idMaterial: telaRollo.idMaterial, idsRollo: [a.idRollo, b.idRollo], actor, transaction: t }));
    await orden.update({ estado: 'recibida' });

    const usuario = { idUsuario: global.__idUsuario, nombreUsuario: 'Cortador', apellidoUsuario: '' };
    const devolver = (codigos) => db.transaction(t => devolverRollosDeBodega({ lote: a.lote, codigos, motivo: 'Defecto en la tela', actor, usuario, empleado: actor.empleado, transaction: t }));
    await assert.rejects(() => devolver(['R-999999']), /no es de este lote/);
    const salida = await devolver([a.codigoRollo, b.codigoRollo]);

    assert.equal(salida.length, 1);
    assert.deepEqual(salida[0].devueltos.map(d => d.codigo), [a.codigoRollo, b.codigoRollo]);
    for (const r of [a, b]) {
        const ahora = await InsumoRollo.findByPk(r.idRollo);
        assert.equal(ahora.estado, 'devuelto');
        assert.equal(ahora.tendidoEn, null);
        const c = await InsumoRolloEstado.findOne({ where: { idRollo: r.idRollo, accion: 'devuelto' } });
        assert.equal(c.motivo, 'Defecto en la tela');
        assert.equal(c.nombreEmpleado, 'Ana Ruiz');
    }
    // El medido: sus 60 m salen de su capa como baja, y la línea ya no los cuenta.
    const capa = await InsumoCapa.findByPk((await InsumoRollo.findByPk(b.idRollo)).idCapa);
    assert.equal(Number(capa.cantidadDisponible), 0);
    assert.equal(Number(capa.cantidadBaja), 6000);
    const det = await DetallesOrdenCompra.findByPk(linea.idDetalleOrdenCompra);
    assert.equal(Number(det.cantidadRecibida), 0);
    assert.equal(Number(det.cantidadConsumoRecibida), 0);
    // El proveedor recupera los dos cupos y ve el motivo; la orden vuelve a confirmada para su portal.
    assert.equal((await rollosEnviadosPorLinea(orden.idOrdenCompra)).get(linea.idDetalleOrdenCompra) ?? 0, 0);
    assert.ok((await despachosDeOrden(orden.idOrdenCompra)).enviados[0].rollos.every(r => r.devuelto?.motivo === 'Defecto en la tela'));
    assert.equal((await OrdenesCompra.findByPk(orden.idOrdenCompra)).estado, 'confirmada');
    assert.equal(await OrdenesCompraHistorial.count({ where: { idOrdenCompra: orden.idOrdenCompra, accion: 'devolucion' } }), 1);
    // Ya no están en el panel de corte.
    const tablero = await tableroCorte();
    assert.ok(![...tablero.extendidos, ...tablero.pendientes].some(l => l.lote === a.lote));
    // Dos veces no.
    await assert.rejects(() => devolver([a.codigoRollo]), /ya no está en bodega/);
});

test('el proveedor elige con un rollo devuelto: reponerlo o descontarlo de la factura', async () => {
    const orden = await OrdenesCompra.create({
        numeroOrden: `OC-DD${++codigo}`, tipo: 'orden_compra', estado: 'enviada', idProveedor: proveedor.idProveedor, origen: 'operador',
        fechaOrden: '2026-12-02', subtotal: 900000, porcentajeIva: 19, valorIva: 171000, total: 1071000, idUsuarioCrea: global.__idUsuario
    });
    const telaRollo = await Material.create({ codigoMaterial: String(780000 + (Date.now() % 9999)), nombre: 'Polilicra C', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    const linea = await DetallesOrdenCompra.create({
        idOrdenCompra: orden.idOrdenCompra, idMaterial: telaRollo.idMaterial, nombreMaterial: telaRollo.nombre, codigoMaterialDxf: telaRollo.codigoMaterial,
        idAtributoColor: camel.idAtributo, cantidad: 2, unidadCompra: 'rollo', valorUnitario: 450000, valorTotal: 900000
    });
    await guardar(orden, [{ idLinea: linea.idDetalleOrdenCompra, pesoKg: '23' }, { idLinea: linea.idDetalleOrdenCompra, pesoKg: '24' }], 'portal');
    await enviar(orden, { firmadoPor: 'Diego Perez', confirmo: true });
    const [r1, r2] = (await despachosDeOrden(orden.idOrdenCompra, { paraPanel: true })).enviados[0].rollos;
    await db.transaction(t => devolverRollosDeclarados({ idOrdenCompra: orden.idOrdenCompra, devueltos: [r1, r2].map(r => ({ codigo: r.codigoRollo, motivo: 'Manchado' })), empleado: null, transaction: t }));

    const decidir = (r, decision) => db.transaction(async (t) => decidirDevolucion({
        orden: await OrdenesCompra.findByPk(orden.idOrdenCompra, { transaction: t }), despacho: 1, idLinea: r.idLinea, consecutivo: r.consecutivo,
        decision, razonSocial: 'Telas del Valle', transaction: t
    }));
    await assert.rejects(() => decidir(r1, 'regalar'), /Elige si repones/);
    // R1: lo repone (sigue esperando); después cambia de idea y lo descuenta.
    await decidir(r1, 'reponer');
    assert.equal((await devolucionesSinReemplazo([linea])).get(linea.idDetalleOrdenCompra), 2);
    const descuento = await decidir(r1, 'descontar');
    assert.equal(descuento.descuento, 450000);
    assert.equal(Number((await DetallesOrdenCompra.findByPk(linea.idDetalleOrdenCompra)).cantidad), 1);
    assert.equal(Number((await OrdenesCompra.findByPk(orden.idOrdenCompra)).subtotal), 450000);
    // Descontado es final.
    await assert.rejects(() => decidir(r1, 'reponer'), /ya se descontó/);
    // R2 sigue esperando el reemplazo: el cupo es de 1 rollo.
    const detalle = await DetallesOrdenCompra.findByPk(linea.idDetalleOrdenCompra);
    assert.equal((await devolucionesSinReemplazo([detalle])).get(linea.idDetalleOrdenCompra), 1);
    // El portal ve cada elección.
    const portal = (await despachosDeOrden(orden.idOrdenCompra)).enviados[0].rollos;
    assert.equal(portal[0].devuelto.decision, 'descontar');
    assert.equal(portal[1].devuelto.decision, null);
    // Repone R2 y lo manda: ya no hay nada que descontar.
    await guardar(orden, [{ idLinea: linea.idDetalleOrdenCompra, pesoKg: '22' }], 'portal');
    await enviar(orden, { firmadoPor: 'Diego Perez', confirmo: true });
    await assert.rejects(() => decidir(r2, 'descontar'), /Ya enviaste el reemplazo/);
    assert.equal(await OrdenesCompraHistorial.count({ where: { idOrdenCompra: orden.idOrdenCompra, accion: 'devolucion' } }), 2);
});
