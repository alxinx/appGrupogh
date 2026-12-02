import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararBaseDePrueba, cerrarBase } from './bdPrueba.js';
import db from '../config/bd.js';
import { Material, MesaCorte, InsumoRollo, InsumoCapa, InsumoRolloEstado } from '../models/index.js';
import { crearRollosSinMedir, validarMedirYTender, medirYTenderLote } from '../helpers/rollosTela.js';
import { migrarRollosTela } from '../seed/migracionRollosTela.js';
import { dec } from '../helpers/unidadesInsumo.js';
import { tableroCorte } from '../helpers/tableroCorte.js';
import { soloDesdeLaApp } from '../middlewares/soloDesdeLaApp.js';

// Panel de corte y tendido (decidido con el dueño el 2026-12-01): lotes por medir y tender,
// lotes extendidos en mesa. Regla del dueño: ningún dato ni token que no sea estrictamente
// necesario en el frontend, y las rutas JSON cerradas a la navegación directa.

const ACTOR = { origen: 'portal', idUsuario: null, nombreUsuario: 'Carlos Mendoza' };
let tela, mesaA, mesaB, lote;

before(async () => {
    await prepararBaseDePrueba();
    await migrarRollosTela();
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('lote_tela', 0)");
    const sufijo = Date.now() % 100000;
    tela = await Material.create({ codigoMaterial: String(880000 + (sufijo % 9999)), nombre: `Tela panel ${sufijo}`, tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm', reposoHoras: 12 });
    [mesaA, mesaB] = await Promise.all([MesaCorte.create({ nombre: `Mesa A${sufijo}` }), MesaCorte.create({ nombre: `Mesa B${sufijo}` })]);
    const rollos = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: null, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '22.5' }, { codigo: null, pesoKg: '21' }], costoRollo: dec(124000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    lote = rollos[0].lote;
});
after(cerrarBase);

const delLote = async () => (await tableroCorte()).pendientes.find(l => l.lote === lote);

test('cada recepción de una línea es un lote LOT-AAAA-NNN y sale pendiente con sus rollos y kilos', async () => {
    assert.match(lote, /^LOT-\d{4}-\d{3,}$/);
    const l = await delLote();
    assert.equal(l.rollos.length, 2);
    assert.equal(l.kg, 43.5);
    assert.equal(l.sinMedir, 2);
});

test('validar Medir y Tender: mesa, ancho en metros y metros de cada rollo', () => {
    // Cada rollo trae su ancho (cada rollo mide distinto).
    // Sin mesa (2026-12-02: el modal ya no la pide) se tiende igual, sin mesa.
    assert.equal(validarMedirYTender({ rollos: [{ codigo: 'R-1', anchoM: '1.5' }] }).datos.idMesa, null);
    assert.match(validarMedirYTender({ idMesa: 'x', rollos: [{ codigo: 'R-1', anchoM: '1.5' }] }).error, /mesa/);
    assert.match(validarMedirYTender({ idMesa: 1, rollos: [{ codigo: 'R-1', anchoM: '9' }] }).error, /ancho de R-1/);
    assert.match(validarMedirYTender({ idMesa: 1, rollos: [{ codigo: 'R-1' }] }).error, /ancho de R-1/);
    assert.match(validarMedirYTender({ idMesa: 1, rollos: [] }).error, /al menos un rollo/);
    assert.match(validarMedirYTender({ idMesa: 1, rollos: [{ codigo: 'R-1', anchoM: '1,5', metros: '-3' }] }).error, /no son válidos/);
    const { datos } = validarMedirYTender({ idMesa: 1, rollos: [{ codigo: 'R-1', anchoM: '1,5', metros: '212.5' }, { codigo: 'R-2', anchoM: '1.48' }] });
    assert.deepEqual(datos.rollos.map(r => r.anchoCm.toString()), ['150', '148']);
    assert.deepEqual(datos.rollos.map(r => r.metrajeCm && r.metrajeCm.toString()), ['21250', null]);
});

test('medir y tender: mide los rollos, los deja en la mesa y la mesa queda ocupada', async () => {
    const pend = await delLote();
    const [r1, r2] = pend.rollos.map(r => r.codigo);
    const tender = (idMesa, rollos) => db.transaction(t => medirYTenderLote({ lote, idMesa, rollos: rollos.map(r => ({ anchoCm: dec(150), ...r })), actor: ACTOR, transaction: t }));

    await tender(mesaA.idMesa, [{ codigo: r1, metrajeCm: dec(20000) }]);
    const medido = await InsumoRollo.findOne({ where: { codigoRollo: r1 } });
    assert.equal(medido.estado, 'tendido');
    assert.equal(medido.idMesa, mesaA.idMesa);
    assert.equal(Number(medido.anchoCm), 150);
    assert.equal(Number((await InsumoCapa.findByPk(medido.idCapa)).costoUnitario), 6.2, '$124.000 ÷ 20.000 cm');

    await assert.rejects(() => tender(mesaA.idMesa, [{ codigo: r2, metrajeCm: dec(10000) }]), /ya tiene tela tendida/);
    await assert.rejects(() => tender(mesaB.idMesa, [{ codigo: r1, metrajeCm: null }]), /ya se tendió/);

    const tablero = await tableroCorte();
    const ext = tablero.extendidos.find(l => l.lote === lote);
    assert.equal(ext.mesa, mesaA.nombre);
    assert.equal(ext.metros, 200);
    assert.deepEqual([ext.anchoMinM, ext.anchoMaxM], [1.5, 1.5]);
    // Cada rollo del lote tendido, con su código, ancho, kilos y cuándo queda listo (2026-12-02:
    // el panel muestra cuánto le falta a cada uno).
    assert.equal(ext.rollos.length, 1);
    assert.equal(ext.rollos[0].codigo, r1);
    assert.equal(ext.rollos[0].anchoM, 1.5);
    assert.equal(ext.rollos[0].kg, 22.5);
    assert.equal(ext.rollos[0].metros, 200);
    assert.ok(ext.rollos[0].listoDesde, 'con la hora en que queda listo');
    assert.equal(ext.responsable, 'Carlos M.', 'solo nombre e inicial');
    assert.equal((await delLote()).rollos.length, 1, 'el otro rollo sigue pendiente');
});

test('el tablero no manda ids internos, rutas, costos ni nada parecido a un token', async () => {
    const claves = new Set();
    const recorrer = (v) => {
        if (Array.isArray(v)) return v.forEach(recorrer);
        if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { claves.add(k); recorrer(x); }
    };
    recorrer(await tableroCorte());
    const prohibidas = [...claves].filter(k => /^id|key|token|costo|hash|usuario|objeto|capa/i.test(k));
    assert.deepEqual(prohibidas, []);
});

test('las rutas JSON no responden a la URL escrita en el navegador', () => {
    const correr = (cabeceras) => {
        let estado = 200, siguio = false;
        const req = { get: (h) => cabeceras[h] };
        const res = { status: (s) => { estado = s; return res; }, json: () => res };
        soloDesdeLaApp(req, res, () => { siguio = true; });
        return siguio ? 'pasa' : estado;
    };
    assert.equal(correr({ 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' }), 404);
    assert.equal(correr({ Accept: 'text/html,application/xhtml+xml' }), 404);
    assert.equal(correr({ 'Sec-Fetch-Mode': 'cors', Accept: 'application/json' }), 'pasa');
    assert.equal(correr({ 'Sec-Fetch-Mode': 'cors', Accept: 'text/event-stream' }), 'pasa');
});

test('el canal en vivo avisa al panel cuando algo cambia (sin datos en el evento)', async () => {
    const { abrirCanalSse } = await import('../helpers/sseManager.js');
    const { avisarPanelCorte, CANAL_PANEL_CORTE } = await import('../helpers/tableroCorte.js');
    const escrito = [];
    let alCerrar;
    const req = { on: (ev, fn) => { if (ev === 'close') alCerrar = fn; } };
    const res = { setHeader() {}, flushHeaders() {}, write: (t) => escrito.push(t), end() {} };
    abrirCanalSse(req, res, CANAL_PANEL_CORTE);
    avisarPanelCorte();
    alCerrar();
    assert.match(escrito[0], /event: conectado/);
    assert.match(escrito[1], /^event: tablero_actualizado\ndata: \{"en":\d+\}/);
});

test('sin mesa y sin metros: el rollo se tiende con su ancho y sigue sin medir (se mide en el corte)', async () => {
    // Decidido con el dueño el 2026-12-02: el modal solo pide el ancho de cada rollo.
    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: null, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }], costoRollo: dec(1000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    const { datos } = validarMedirYTender({ rollos: [{ codigo: r.codigoRollo, anchoM: '1,48' }] });
    await db.transaction(t => medirYTenderLote({ lote: r.lote, ...datos, actor: ACTOR, transaction: t }));
    const despues = await InsumoRollo.findByPk(r.idRollo);
    assert.equal(despues.estado, 'tendido');
    assert.equal(despues.idMesa, null);
    assert.equal(Number(despues.anchoCm), 148);
    assert.equal(despues.metrajeInicialCm, null, 'sigue sin medir');
});

test('reposo: el pendiente trae las horas recomendadas de la tela y el cortador las puede cambiar', async () => {
    // Decidido con el dueño el 2026-12-02: el modal muestra el reposo de la tela y se cambia
    // solo para ese tendido; la ficha de la tela no cambia y la bitácora lo anota.
    assert.equal(validarMedirYTender({ rollos: [{ codigo: 'R-1', anchoM: '1.5' }] }).datos.reposoHoras, null);
    assert.equal(validarMedirYTender({ reposoHoras: '24', rollos: [{ codigo: 'R-1', anchoM: '1.5' }] }).datos.reposoHoras, 24);
    assert.equal(validarMedirYTender({ reposoHoras: '0', rollos: [{ codigo: 'R-1', anchoM: '1.5' }] }).datos.reposoHoras, 0);
    for (const malo of ['-1', '721', '2.5', 'abc']) {
        assert.match(validarMedirYTender({ reposoHoras: malo, rollos: [{ codigo: 'R-1', anchoM: '1.5' }] }).error, /reposo/, malo);
    }

    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: null, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }], costoRollo: dec(1000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    assert.equal((await tableroCorte()).pendientes.find(l => l.lote === r.lote).reposoHoras, 12, 'las de la tela');

    const ahora = new Date('2026-12-02T10:00:00Z');
    const { datos } = validarMedirYTender({ reposoHoras: '30', rollos: [{ codigo: r.codigoRollo, anchoM: '1.5' }] });
    await db.transaction(t => medirYTenderLote({ lote: r.lote, ...datos, actor: ACTOR, transaction: t, ahora }));
    const despues = await InsumoRollo.findByPk(r.idRollo);
    assert.equal(new Date(despues.listoDesde).getTime(), ahora.getTime() + 30 * 3600 * 1000);
    assert.equal((await Material.findByPk(tela.idMaterial)).reposoHoras, 12, 'la tela no cambia');
    const constancia = await InsumoRolloEstado.findOne({ where: { idRollo: r.idRollo, accion: 'tendido' } });
    assert.match(constancia.motivo, /30 h.*recomendadas 12 h/);
});
