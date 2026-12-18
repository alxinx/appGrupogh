import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararBaseDePrueba, cerrarBase } from './bdPrueba.js';
import db from '../config/bd.js';
import { Material, MesaCorte, InsumoRollo, InsumoCapa, InsumoRolloEstado } from '../models/index.js';
import { crearRollosSinMedir, validarMedirYTender, medirYTenderLote, validarFinalizarExtendido, finalizarExtendidoLote, estadoVisible } from '../helpers/rollosTela.js';
import { migrarRollosTela } from '../seed/migracionRollosTela.js';
import { dec } from '../helpers/unidadesInsumo.js';
import { tableroCorte, agruparPendientes, agruparExtendidos, diaIso, inicioCortadas } from '../helpers/tableroCorte.js';
import { motivoNoSeparable } from '../helpers/ordenesCorte.js';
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
    // "capas" (las del trazo en una orden de corte) sí va; una capa de inventario (idCapa…) no.
    const prohibidas = [...claves].filter(k => /^id|key|token|costo|hash|usuario|objeto|capa(?!s$)/i.test(k));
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

test('finalizar extendido: valida y deja listos para cortar solo los rollos elegidos, con su motivo', async () => {
    assert.match(validarFinalizarExtendido({ rollos: [], motivo: 'Corte urgente' }).error, /al menos un rollo/);
    assert.match(validarFinalizarExtendido({ rollos: ['R-1', 'R-1'], motivo: 'Corte urgente' }).error, /no es válido/);
    assert.match(validarFinalizarExtendido({ rollos: ['R-1'], motivo: 'ya' }).error, /por qué/);
    assert.deepEqual(validarFinalizarExtendido({ rollos: ['R-1'], motivo: '  Corte urgente ' }).datos, { codigos: ['R-1'], motivo: 'Corte urgente' });

    const [r1, r2] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: null, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }, { codigo: null, pesoKg: '21' }], costoRollo: dec(1000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    const datos = validarMedirYTender({ rollos: [r1, r2].map(r => ({ codigo: r.codigoRollo, anchoM: '1,50' })) }).datos;
    await db.transaction(t => medirYTenderLote({ lote: r1.lote, ...datos, actor: ACTOR, transaction: t }));

    const finalizar = (codigos, lote = r1.lote) => db.transaction(t => finalizarExtendidoLote({ lote, codigos, motivo: 'Corte urgente', actor: ACTOR, transaction: t }));
    await assert.rejects(() => finalizar([r1.codigoRollo], 'LOT-2099-999'), /no es de este lote/);
    assert.equal(await finalizar([r1.codigoRollo]), 1);
    assert.equal(estadoVisible(await InsumoRollo.findByPk(r1.idRollo)), 'listo');
    assert.equal(estadoVisible(await InsumoRollo.findByPk(r2.idRollo)), 'en_reposo');
    const c = await InsumoRolloEstado.findOne({ where: { idRollo: r1.idRollo, accion: 'listo_adelantado' } });
    assert.match(c.motivo, /^Finalizado manualmente 12 h antes de lo recomendado · Corte urgente$/);
    // Ya listo, no se finaliza otra vez (otra tablet lo hizo primero).
    await assert.rejects(() => finalizar([r1.codigoRollo]), /no está en reposo/);
});

test('finalizar extendido exige el código del empleado de la sesión (antes de tocar nada)', async () => {
    const { default: rutas } = await import('../routes/operadorRoutes.js');
    const { default: verificarCodigo } = await import('../middlewares/verificarCodigoEmpleadoAdmin.js');
    // La acción y la verificación en vivo de las cajitas: las dos con el mismo verificador.
    for (const ruta of ['/api/lotes/:lote/finalizar', '/api/lotes/:lote/devolver', '/api/codigo/verificar']) {
        const capa = rutas.stack.find(c => c.route?.path === ruta && c.route.methods.post);
        const cadena = capa.route.stack.map(c => c.handle);
        assert.ok(cadena.includes(verificarCodigo), `${ruta} pasa por verificarCodigoEmpleadoAdmin`);
        assert.ok(cadena.indexOf(verificarCodigo) < cadena.length - 1, 'y va antes del controlador');
    }
});

test('finalizar más de 90 min antes queda marcado como manual, con el empleado y cuánto antes', async () => {
    const [r1, r2] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: null, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }, { codigo: null, pesoKg: '21' }], costoRollo: dec(1000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    const t0 = new Date(Date.now() - 2 * 3600 * 1000);   // tendido hace 2 h, reposo de 12 h
    const { datos } = validarMedirYTender({ rollos: [r1, r2].map(r => ({ codigo: r.codigoRollo, anchoM: '1,50' })) });
    await db.transaction(t => medirYTenderLote({ lote: r1.lote, ...datos, actor: ACTOR, transaction: t, ahora: t0 }));
    const empleado = { ...ACTOR, empleado: { idEmpleado: null, nombre: 'Diego Pérez', codigoEmpleado: '00012' } };
    // R1: 10 h antes de lo programado → marcado. R2: 60 min antes → dentro del margen.
    await db.transaction(t => finalizarExtendidoLote({ lote: r1.lote, codigos: [r1.codigoRollo], motivo: 'Corte urgente', actor: empleado, transaction: t }));
    await db.transaction(t => finalizarExtendidoLote({ lote: r1.lote, codigos: [r2.codigoRollo], motivo: 'Corte urgente', actor: empleado, transaction: t, ahora: new Date(t0.getTime() + 11 * 3600 * 1000) }));

    const c = await InsumoRolloEstado.findOne({ where: { idRollo: r1.idRollo, accion: 'listo_adelantado' } });
    assert.match(c.motivo, /^Finalizado manualmente 10 h antes de lo recomendado · Corte urgente$/);
    assert.equal(c.nombreEmpleado, 'Diego Pérez');
    const c2 = await InsumoRolloEstado.findOne({ where: { idRollo: r2.idRollo, accion: 'listo_adelantado' } });
    assert.equal(c2.motivo, 'Corte urgente', 'dentro de 90 min no se marca');

    const rollos = (await tableroCorte()).extendidos.find(l => l.lote === r1.lote).rollos;
    const marca = rollos.find(r => r.codigo === r1.codigoRollo).finalizadoManual;
    assert.equal(marca.por, 'Diego P.');
    assert.ok(Math.abs(marca.antesMin - 600) <= 1);
    assert.equal(rollos.find(r => r.codigo === r2.codigoRollo).finalizadoManual, null);
});

// ── Agrupado puro (sin base): las filas de INSUMOS_ROLLOS tal como las da la consulta ──
const fila = (extra) => ({
    codigo: 'R-1', lote: 'LOT-2026-001', estado: 'sin_tender', idMesa: null, cm: null, pesoKg: null, anchoCm: null,
    createdAt: new Date('2026-12-01T10:00:00Z'), tendidoEn: null, listoDesde: null, listoProgramado: null,
    tela: 'Lycra', reposoHoras: '24', color: 'Negro', colorHex: '#000000', numeroOrden: 7, proveedor: 'Textiles',
    responsable: null, finalizadoPor: null, ...extra
});

test('agruparPendientes: un grupo por lote, kilos sumados, el más viejo confirma y cuenta los sin medir', () => {
    const [a, b] = agruparPendientes([
        // En el orden de la consulta (por createdAt): el primero de cada lote es el más viejo.
        fila({ codigo: 'R-2', pesoKg: '20.5', createdAt: new Date('2026-12-01T09:00:00Z') }),
        fila({ codigo: 'R-1', pesoKg: '19.25', cm: '5000', createdAt: new Date('2026-12-01T12:00:00Z') }),
        fila({ codigo: 'R-3', lote: 'LOT-2026-002', colorHex: 'rojo' }),
        fila({ codigo: 'R-9', estado: 'tendido' })
    ]);
    assert.deepEqual(a, {
        lote: 'LOT-2026-001', tela: 'Lycra', color: 'Negro', colorHex: '#000000', orden: 7, proveedor: 'Textiles',
        confirmado: '2026-12-01T09:00:00.000Z', kg: 39.75, reposoHoras: 24, sinMedir: 1,
        rollos: [{ codigo: 'R-2', kg: 20.5, metros: null }, { codigo: 'R-1', kg: 19.25, metros: 50 }]
    });
    assert.equal(b.lote, 'LOT-2026-002');
    assert.equal(b.colorHex, null, 'un hex inválido no llega al navegador');
    assert.equal(b.rollos[0].kg, null);
    assert.equal(b.kg, 0);
});

test('agruparExtendidos: por lote y mesa, rango de ancho, tendido desde el primero y listo con el último', () => {
    const t = (h) => new Date(`2026-12-01T${h}:00:00Z`);
    const mesas = new Map([[1, 'Mesa 01']]);
    const [primero, segundo] = agruparExtendidos([
        fila({ codigo: 'R-1', estado: 'tendido', idMesa: 1, anchoCm: '152', pesoKg: '10', cm: '1000', tendidoEn: t('08'), listoDesde: t('20'), responsable: 'Carlos Mendoza' }),
        fila({ codigo: 'R-2', estado: 'tendido', idMesa: 1, anchoCm: '148', pesoKg: '11.5', cm: '2050', tendidoEn: t('07'), listoDesde: t('22') }),
        fila({ codigo: 'R-3', estado: 'tendido', idMesa: 1, anchoCm: null, tendidoEn: t('09'), listoDesde: t('21') }),
        fila({ codigo: 'R-4', estado: 'tendido', idMesa: null, tendidoEn: t('05'), listoDesde: t('06') }),
        fila({ codigo: 'R-5', estado: 'sin_tender' })
    ], mesas);

    // El que queda listo primero, arriba: el de sin mesa (listo a las 06).
    assert.equal(primero.mesa, null);
    assert.deepEqual(primero.rollos.map(r => r.codigo), ['R-4']);

    assert.equal(segundo.mesa, 'Mesa 01');
    assert.equal(segundo.responsable, 'Carlos M.');
    assert.deepEqual([segundo.anchoMinM, segundo.anchoMaxM], [1.48, 1.52]);
    assert.equal(segundo.tendidoEn, t('07').toISOString());
    assert.equal(segundo.listoDesde, t('22').toISOString());
    assert.equal(segundo.kg, 21.5);
    assert.equal(segundo.metros, 30.5);
    assert.equal(segundo.reposoHoras, 24);
    // Cada rollo, del que queda listo primero al último.
    assert.deepEqual(segundo.rollos.map(r => r.codigo), ['R-1', 'R-3', 'R-2']);
    assert.deepEqual(segundo.rollos[0], {
        codigo: 'R-1', anchoM: 1.52, kg: 10, metros: 10, tendidoEn: t('08').toISOString(), listoDesde: t('20').toISOString(), finalizadoManual: null,
        enCorte: null, separadoPara: null, aptoPara: []
    });
    assert.deepEqual([segundo.rollos[1].anchoM, segundo.rollos[1].kg, segundo.rollos[1].metros], [null, null, null]);
});

test('separar para un corte sin tela: solo en reposo, de su tela, con color y ancho medido que alcance el trazo', () => {
    const ahora = new Date('2026-12-01T12:00:00Z');
    const corte = { idMaterial: 'tela-1', anchoCm: 150 };
    const rollo = (extra) => ({ codigo: 'R-1', estado: 'tendido', listoDesde: new Date('2026-12-02T12:00:00Z'), idMaterial: 'tela-1', idAtributoColor: 3, anchoCm: 152, ...extra });
    assert.equal(motivoNoSeparable(rollo(), corte, ahora), null);
    assert.equal(motivoNoSeparable(rollo({ anchoCm: 150 }), corte, ahora), null, 'igual al trazo sirve');
    assert.match(motivoNoSeparable(rollo({ anchoCm: 149.5 }), corte, ahora), /más angosto que el trazo/);
    assert.match(motivoNoSeparable(rollo({ anchoCm: null }), corte, ahora), /no tiene el ancho medido/);
    assert.match(motivoNoSeparable(rollo({ idMaterial: 'tela-2' }), corte, ahora), /otra tela/);
    assert.match(motivoNoSeparable(rollo({ idAtributoColor: null }), corte, ahora), /no tiene color/);
    assert.match(motivoNoSeparable(rollo({ listoDesde: new Date('2026-12-01T11:00:00Z') }), corte, ahora), /no está en reposo/, 'uno listo ya no se separa');
    assert.match(motivoNoSeparable(rollo({ estado: 'sin_tender', listoDesde: null }), corte, ahora), /no está en reposo/);
});

test('agruparExtendidos: cada rollo dice para qué cortes sirve (en reposo, los sin tela; ya listo, también los que llevan rollos) o para cuál está separado', () => {
    const ahora = new Date('2026-12-01T12:00:00Z');
    const manana = new Date('2026-12-02T12:00:00Z');
    const esperando = [{ numero: 'CT-7', idMaterial: 'tela-1', anchoCm: 150, sinTela: true }, { numero: 'CT-8', idMaterial: 'tela-1', anchoCm: 160, sinTela: true },
        { numero: 'CT-9', idMaterial: 'tela-1', anchoCm: 150, sinTela: false }];
    const base = { estado: 'tendido', tendidoEn: ahora, listoDesde: manana, idMaterial: 'tela-1', idAtributoColor: 3 };
    const [g] = agruparExtendidos([
        fila({ ...base, codigo: 'R-1', anchoCm: '155' }),
        fila({ ...base, codigo: 'R-2', anchoCm: '162' }),
        fila({ ...base, codigo: 'R-3', anchoCm: '162', separadoPara: 'CT-8' }),
        fila({ ...base, codigo: 'R-4', anchoCm: null }),
        fila({ ...base, codigo: 'R-5', anchoCm: '155', listoDesde: new Date('2026-11-30T12:00:00Z') })
    ], new Map(), esperando, ahora);
    const por = Object.fromEntries(g.rollos.map(r => [r.codigo, r]));
    assert.deepEqual(por['R-1'].aptoPara, ['CT-7'], 'más angosto que CT-8');
    assert.deepEqual(por['R-2'].aptoPara, ['CT-7', 'CT-8']);
    assert.deepEqual([por['R-3'].separadoPara, por['R-3'].aptoPara], ['CT-8', []], 'separado: no se ofrece a otro');
    assert.deepEqual(por['R-4'].aptoPara, [], 'sin ancho medido no se ofrece');
    assert.deepEqual(por['R-5'].aptoPara, ['CT-7', 'CT-9'], 'listo: también el corte que ya lleva rollos (CT-9); no el más ancho (CT-8)');
    assert.equal(JSON.stringify(g).includes('tela-1'), false, 'la tela (id interno) no llega al navegador');
});

test('agruparExtendidos: rollos que quedan listos a la misma hora se ordenan por código numérico', () => {
    const listo = new Date('2026-12-01T20:00:00Z');
    const [g] = agruparExtendidos(['R-10', 'R-9', 'R-100'].map(codigo => fila({ codigo, estado: 'tendido', tendidoEn: listo, listoDesde: listo })), new Map());
    assert.deepEqual(g.rollos.map(r => r.codigo), ['R-9', 'R-10', 'R-100']);
});

test('diaIso: un DATEONLY como AAAA-MM-DD, venga como fecha o como texto', () => {
    assert.equal(diaIso(null), null);
    assert.equal(diaIso(new Date('2026-12-05T00:00:00Z')), '2026-12-05');
    assert.equal(diaIso('2026-12-05T10:20:00'), '2026-12-05');
});

test('inicioCortadas: las cortadas se muestran desde hace 7 días', () => {
    assert.equal(inicioCortadas(new Date('2026-12-09T10:00:00Z')).toISOString(), '2026-12-02T10:00:00.000Z');
});
