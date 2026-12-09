import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import { levantarApp, cookieDe, pedirCon } from './httpPrueba.js';
import db from '../config/bd.js';
import { Material, MesaCorte } from '../models/index.js';
import { crearRollosSinMedir } from '../helpers/rollosTela.js';
import { migrarRollosTela } from '../seed/migracionRollosTela.js';
import { dec } from '../helpers/unidadesInsumo.js';
import operadorRoutes from '../routes/operadorRoutes.js';

// Las rutas del portal del operador por HTTP de verdad (routes/operadorRoutes.js), con la
// misma cadena de index.js: express.json → cookieParser → verificarOrigen → /operador.
// Cubre lo que los tests de helpers no ven: sesión y rol (401/403), rutas JSON cerradas a la
// navegación directa (404), la protección de origen en los POST (403) y el canal SSE.

const ACTOR = { origen: 'portal', idUsuario: null, nombreUsuario: 'Prueba rutas' };
let app, base, cookieOperador, cookieAdmin, lote, codigos, mesa;

async function crearOperador() {
    const idUsuario = randomUUID();
    await db.query(
        "INSERT INTO USUARIOS (idUsuario, nombreUsuario, emailUsuario, password, permisos, createdAt, updatedAt) VALUES (:id, 'Operador', :email, 'x', 'OPERADOR', NOW(), NOW())",
        { replacements: { id: idUsuario, email: `${idUsuario}@prueba.test` } }
    );
    return idUsuario;
}

before(async () => {
    await prepararBaseDePrueba();
    await migrarRollosTela();
    await db.query("INSERT IGNORE INTO SECUENCIAS (nombre, valor) VALUES ('lote_tela', 0)");
    const sufijo = Date.now() % 100000;
    const tela = await Material.create({ codigoMaterial: String(870000 + (sufijo % 9999)), nombre: `Tela rutas ${sufijo}`, tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm', reposoHoras: 12 });
    mesa = await MesaCorte.create({ nombre: `Mesa R${sufijo}` });
    const rollos = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: null, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }, { codigo: null, pesoKg: '19' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    lote = rollos[0].lote;
    codigos = rollos.map(r => r.codigoRollo);

    cookieOperador = cookieDe(await crearOperador());
    cookieAdmin = cookieDe((await crearEmpleadoConUsuario({ conEmpleado: false })).idUsuario);

    app = await levantarApp(a => a.use('/operador', operadorRoutes));
    base = app.base;
});

after(async () => {
    await app?.cerrar();
    await cerrarBase();
});

/** Una petición como la hace la app, con la sesión del operador salvo que se pida otra. */
const pedir = (ruta, opciones = {}) => pedirCon(base)(ruta, { cookie: cookieOperador, ...opciones });

const tender = (rollos, extra = {}) => pedir(`/operador/api/lotes/${lote}/tender`, { metodo: 'POST', cuerpo: { rollos, ...extra } });

test('sin sesión, la API responde 401 en JSON', async () => {
    const r = await pedir('/operador/api/tablero', { cookie: null });
    assert.equal(r.status, 401);
    assert.equal((await r.json()).ok, false);
});

test('una sesión de otro rol (ADMIN) recibe 403', async () => {
    const r = await pedir('/operador/api/tablero', { cookie: cookieAdmin });
    assert.equal(r.status, 403);
    assert.match((await r.json()).mensaje, /no tiene acceso/);
});

test('la URL escrita en el navegador (Sec-Fetch-Mode: navigate) es 404 aunque haya sesión', async () => {
    // Con http.request y no fetch: el fetch de Node reescribe Sec-Fetch-Mode a "cors".
    const status = await new Promise((ok, mal) => http.get(`${base}/operador/api/tablero`, {
        headers: { Cookie: cookieOperador, 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' }
    }, (r) => { r.resume(); ok(r.statusCode); }).on('error', mal));
    assert.equal(status, 404);
});

test('GET /api/tablero con sesión de operador: 200 con el lote pendiente', async () => {
    const r = await pedir('/operador/api/tablero');
    assert.equal(r.status, 200);
    const cuerpo = await r.json();
    assert.ok(cuerpo.pendientes.some(l => l.lote === lote));
});

test('tender: lote con formato inválido es 404', async () => {
    const r = await pedir('/operador/api/lotes/NO-ES-LOTE/tender', { metodo: 'POST', cuerpo: { rollos: [{ codigo: 'R-1', anchoM: '1.5' }] } });
    assert.equal(r.status, 404);
});

test('tender: cuerpo inválido es 400', async () => {
    const r = await tender([]);
    assert.equal(r.status, 400);
    assert.match((await r.json()).mensaje, /al menos un rollo/);
});

test('un POST sin origen propio es 403 (verificarOrigen)', async () => {
    const r = await pedir(`/operador/api/lotes/${lote}/tender`, { metodo: 'POST', cuerpo: { rollos: [{ codigo: codigos[0], anchoM: '1.5' }] }, origenPropio: false });
    assert.equal(r.status, 403);
});

test('tender con éxito es 200, y otro lote en la misma mesa ocupada es 409', async () => {
    const ok = await tender([{ codigo: codigos[0], anchoM: '1.5' }], { idMesa: mesa.idMesa });
    assert.equal(ok.status, 200);
    assert.match((await ok.json()).mensaje, /1 rollo en reposo/);

    const ocupada = await tender([{ codigo: codigos[1], anchoM: '1.5' }], { idMesa: mesa.idMesa });
    assert.equal(ocupada.status, 409);
    assert.match((await ocupada.json()).mensaje, /ya tiene tela tendida/);
});

test('GET /api/eventos abre el canal SSE con "event: conectado"', async () => {
    const control = new AbortController();
    const r = await fetch(`${base}/operador/api/eventos`, { headers: { Cookie: cookieOperador, Accept: 'text/event-stream' }, signal: control.signal });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const lector = r.body.getReader();
    const { value } = await lector.read();
    assert.match(new TextDecoder().decode(value), /event: conectado/);
    control.abort();
    await lector.cancel().catch(() => {});
});
