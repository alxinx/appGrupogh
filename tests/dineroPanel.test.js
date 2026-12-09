import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import { levantarApp, cookieDe, pedirCon, darPermiso } from './httpPrueba.js';
import db from '../config/bd.js';
import { CajasYBancos } from '../models/index.js';
import { rutaProtegida, verificarRol } from '../middlewares/authMiddleware.js';
import permisosAdmin from '../middlewares/permisosAdmin.js';
import { cargarContadoresAdmin } from '../middlewares/adminMenuMiddleware.js';
import adminRoutes from '../routes/adminRoutes.js';

// Las rutas del panel que mueven plata, por HTTP y con el mismo montaje de index.js
// (rutaProtegida → verificarRol('ADMIN') → permisosAdmin → cargarContadoresAdmin):
//   - Movimiento manual de una caja o banco (POST /admin/bankentities/cajas/:id/movimientos).
//   - Abono a una factura de crédito y abono global de un cliente (CLAUDE.md §6): la deuda
//     es lo FINANCIADO, el abono entra a la cuenta elegida en la misma transacción y el
//     método de pago sale del tipo de la cuenta.
// Cada una con sus tres llaves: sesión con permiso, código de empleado de la sesión y
// validación en el servidor. Sin comprobantes: no se sube nada a R2.

let app, pedir, quien, sinPermisos, caja, cajaInactiva;

/** Un cliente con una factura a crédito: total $300.000, de los que financió $200.000. */
async function clienteConFactura({ total = 300000, financiado = 200000, fechaEmision = '2026-11-01' } = {}) {
    const idCliente = randomUUID();
    const idFacturaCliente = randomUUID();
    await db.transaction(async (transaction) => {
        await db.query('SET FOREIGN_KEY_CHECKS = 0', { transaction });
        await db.query(`INSERT INTO CLIENTES (idCliente, tipo_persona, numero_doc, primer_nombre, primer_apellido, createdAt, updatedAt)
                        VALUES (:idCliente, 'N', :doc, 'Laura', 'Gómez', NOW(), NOW())`,
            { replacements: { idCliente, doc: String(Date.now()).slice(-10) }, transaction });
        await db.query(`INSERT INTO FACTURA_CLIENTES (idFacturaCliente, idCliente, idRegimenFacturacion, tipoDocumento, prefijo, numeroFactura,
                            fechaEmision, estado, credito, subtotal, total, createdAt, updatedAt)
                        VALUES (:idFacturaCliente, :idCliente, UUID(), 'FV', 'PR', :nro, :fechaEmision, 'pendiente', 1, :total, :total, NOW(), NOW())`,
            { replacements: { idFacturaCliente, idCliente, nro: String(Math.floor(Math.random() * 1e6)), fechaEmision, total }, transaction });
        await db.query(`INSERT INTO DETALLES_PAGOS_FACTURA (idFacturaCliente, metodoPago, valor) VALUES
                            (:idFacturaCliente, 'Efectivo', :contado), (:idFacturaCliente, 'Credito En Tienda', :financiado)`,
            { replacements: { idFacturaCliente, contado: total - financiado, financiado }, transaction });
        await db.query('SET FOREIGN_KEY_CHECKS = 1', { transaction });
    });
    return { idCliente, idFacturaCliente };
}

const movimientosDe = async (idCajaBanco) =>
    (await db.query('SELECT tipo, valor, idEmpleado, referencia, descripcion FROM MOVIMIENTOS_CAJAS_BANCOS WHERE idCajaBanco = :idCajaBanco ORDER BY createdAt, idMovimiento',
        { replacements: { idCajaBanco } }))[0];

before(async () => {
    await prepararBaseDePrueba();
    quien = await crearEmpleadoConUsuario();
    for (const [recurso, accion] of [['Bancos', 'CREATE'], ['Clientes', 'EDIT'], ['Autorizacion de creditos', 'EDIT']]) {
        await darPermiso(quien.idUsuario, recurso, 'administrativo', accion);
    }
    sinPermisos = await crearEmpleadoConUsuario();
    caja = await CajasYBancos.create({ nombreCajaBanco: 'Caja principal', tipo: 'caja', estado: true });
    cajaInactiva = await CajasYBancos.create({ nombreCajaBanco: 'Caja cerrada', tipo: 'caja', estado: false });

    app = await levantarApp(a => a.use('/admin', rutaProtegida, verificarRol('ADMIN'), permisosAdmin, cargarContadoresAdmin, adminRoutes));
    pedir = (ruta, opciones = {}) => pedirCon(app.base)(ruta, { cookie: cookieDe(quien.idUsuario), metodo: 'POST', ...opciones });
});

after(async () => {
    await app?.cerrar();
    await cerrarBase();
});

// ── Movimiento manual de caja o banco ──────────────────────────────────────────────────
const rutaMovimiento = (id = caja.idCajaBanco) => `/admin/bankentities/cajas/${id}/movimientos`;
const movimiento = (datos = {}, opciones = {}) => pedir(rutaMovimiento(datos.idCaja), {
    formulario: { tipo: 'ingreso', valor: '120.000', descripcion: 'Venta de retazos', referencia: 'RC-1', codigoEmpleado: quien.codigoEmpleado, ...datos },
    ...opciones
});

test('movimiento: sin sesión el panel rebota al login, sin tocar la cuenta', async () => {
    const r = await movimiento({}, { cookie: null });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/');
    assert.equal((await movimientosDe(caja.idCajaBanco)).length, 0);
});

test('movimiento: una sesión sin el permiso de Bancos recibe 403', async () => {
    const r = await movimiento({ codigoEmpleado: sinPermisos.codigoEmpleado }, { cookie: cookieDe(sinPermisos.idUsuario) });
    assert.equal(r.status, 403);
});

test('movimiento: sin Origin propio es 403 (CSRF)', async () => {
    const r = await movimiento({}, { origenPropio: false });
    assert.equal(r.status, 403);
});

test('movimiento: sin código de empleado es 400, y el código de otro no autoriza', async () => {
    assert.equal((await movimiento({ codigoEmpleado: '' })).status, 400);
    const ajeno = await movimiento({ codigoEmpleado: sinPermisos.codigoEmpleado });
    assert.equal(ajeno.status, 400);
    assert.match((await ajeno.json()).mensaje, /Código de empleado inválido/);
});

test('movimiento: el servidor rechaza monto negativo o cero, sin descripción, fecha futura y egreso sin PUC', async () => {
    const casos = [
        [{ valor: '-500' }, /mayor que cero/],
        [{ valor: '0' }, /mayor que cero/],
        [{ descripcion: '   ' }, /descripción es obligatoria/],
        [{ fecha: '2099-01-01T10:00' }, /no puede ser futura/],
        [{ fecha: 'mañana' }, /no es válida/],
        [{ tipo: 'egreso' }, /subcuenta|PUC/i]
    ];
    for (const [datos, mensaje] of casos) {
        const r = await movimiento(datos);
        assert.equal(r.status, 422, JSON.stringify(datos));
        assert.match((await r.json()).mensaje, mensaje);
    }
    assert.equal((await movimientosDe(caja.idCajaBanco)).length, 0, 'nada de eso asentó un movimiento');
});

test('movimiento: cuenta inexistente 404, cuenta inactiva 422', async () => {
    assert.equal((await movimiento({ idCaja: randomUUID() })).status, 404);
    const inactiva = await movimiento({ idCaja: cajaInactiva.idCajaBanco });
    assert.equal(inactiva.status, 422);
    assert.match((await inactiva.json()).mensaje, /inactiva/);
});

test('movimiento: un ingreso válido queda en el libro a nombre del empleado de la sesión', async () => {
    const r = await movimiento();
    assert.equal(r.status, 200);
    assert.equal((await r.json()).success, true);
    const [m] = await movimientosDe(caja.idCajaBanco);
    assert.deepEqual([m.tipo, Number(m.valor), m.idEmpleado, m.referencia, m.descripcion], ['ingreso', 120000, quien.idEmpleado, 'RC-1', 'Venta de retazos']);
});

// ── Abonos a crédito ───────────────────────────────────────────────────────────────────
const abonar = ({ idCliente, idFacturaCliente }, datos = {}, opciones = {}) =>
    pedir(`/admin/api/clientes/${idCliente}/facturas/${idFacturaCliente}/abonar`, {
        formulario: { valorAbono: '50.000', idCajaBanco: caja.idCajaBanco, nroReferencia: 'REC-77', codigoEmpleado: quien.codigoEmpleado, ...datos },
        ...opciones
    });
const abonoGlobal = (idCliente, datos = {}) =>
    pedir(`/admin/api/clientes/${idCliente}/credito/abono-global`, {
        formulario: { valorAbono: '50.000', idCajaBanco: caja.idCajaBanco, nroReferencia: 'REC-90', codigoEmpleado: quien.codigoEmpleado, ...datos }
    });

test('abono: sin el permiso "Autorizacion de creditos" es 403', async () => {
    await darPermiso(sinPermisos.idUsuario, 'Clientes', 'administrativo', 'EDIT');
    const f = await clienteConFactura();
    const r = await abonar(f, { codigoEmpleado: sinPermisos.codigoEmpleado }, { cookie: cookieDe(sinPermisos.idUsuario) });
    assert.equal(r.status, 403);
});

test('abono: valida valor, cuenta y referencia en el servidor', async () => {
    const f = await clienteConFactura();
    const casos = [
        [{ valorAbono: '-1000' }, 400, /mayor a 0/],
        [{ idCajaBanco: '' }, 400, /caja o el banco/],
        [{ idCajaBanco: randomUUID() }, 400, /no existe/],
        [{ idCajaBanco: cajaInactiva.idCajaBanco }, 422, /inactiva/],
        [{ nroReferencia: '' }, 422, /referencia es obligatoria/],
        [{ fecha: '2099-01-01T10:00' }, 422, /no puede ser futura/]
    ];
    for (const [datos, status, mensaje] of casos) {
        const r = await abonar(f, datos);
        assert.equal(r.status, status, JSON.stringify(datos));
        assert.match((await r.json()).mensaje, mensaje);
    }
});

test('abono: la deuda es lo financiado ($200.000), no el total de la factura ($300.000)', async () => {
    const f = await clienteConFactura();
    const r = await abonar(f, { valorAbono: '250.000' });
    assert.equal(r.status, 400);
    assert.match((await r.json()).mensaje, /200\.000/);
});

test('abono: entra a la caja como ingreso y descuenta la deuda; el último liquida la factura', async () => {
    const f = await clienteConFactura();
    const antes = (await movimientosDe(caja.idCajaBanco)).length;

    const r1 = await abonar(f, { valorAbono: '50.000' });
    assert.equal(r1.status, 200);
    const c1 = await r1.json();
    assert.deepEqual([c1.saldoRestante, c1.liquidada], [150000, false]);
    assert.ok(c1.idMovimientoCuenta);
    const [abono] = (await db.query('SELECT valorAbono, valorPorPagar, metodoPago, idCajaBanco FROM ABONO_CLIENTE_CREDITOS WHERE idFacturaCliente = :id',
        { replacements: { id: f.idFacturaCliente } }))[0];
    assert.deepEqual([Number(abono.valorAbono), Number(abono.valorPorPagar), abono.metodoPago, abono.idCajaBanco], [50000, 150000, 'Efectivo', caja.idCajaBanco]);
    const libro = await movimientosDe(caja.idCajaBanco);
    assert.equal(libro.length, antes + 1);
    assert.deepEqual([libro.at(-1).tipo, Number(libro.at(-1).valor), libro.at(-1).referencia], ['ingreso', 50000, 'REC-77']);
    assert.match(libro.at(-1).descripcion, /^Abono factura PR\d+ — Laura Gómez$/, 'la descripción la arma el servidor');

    const r2 = await abonar(f, { valorAbono: '150.000', descripcion: 'texto inyectado' });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).liquidada, true);
    const [[factura]] = await db.query('SELECT estado FROM FACTURA_CLIENTES WHERE idFacturaCliente = :id', { replacements: { id: f.idFacturaCliente } });
    assert.equal(factura.estado, 'liquidada');
    assert.doesNotMatch((await movimientosDe(caja.idCajaBanco)).at(-1).descripcion, /inyectado/);

    const r3 = await abonar(f, { valorAbono: '1.000' });
    assert.equal(r3.status, 409);
});

test('abono: una factura que no es del cliente es 404', async () => {
    const f = await clienteConFactura();
    const otro = await clienteConFactura();
    assert.equal((await abonar({ idCliente: otro.idCliente, idFacturaCliente: f.idFacturaCliente })).status, 404);
});

test('abono global: se reparte de la factura más vieja a la más nueva, con un solo ingreso en la caja', async () => {
    const vieja = await clienteConFactura({ fechaEmision: '2026-10-01', total: 100000, financiado: 100000 });
    const idCliente = vieja.idCliente;
    const nueva = randomUUID();
    await db.transaction(async (transaction) => {
        await db.query('SET FOREIGN_KEY_CHECKS = 0', { transaction });
        await db.query(`INSERT INTO FACTURA_CLIENTES (idFacturaCliente, idCliente, idRegimenFacturacion, tipoDocumento, prefijo, numeroFactura, fechaEmision, estado, credito, total, createdAt, updatedAt)
                        VALUES (:nueva, :idCliente, UUID(), 'FV', 'PR', '999001', '2026-11-15', 'pendiente', 1, 80000, NOW(), NOW())`,
            { replacements: { nueva, idCliente }, transaction });
        await db.query('SET FOREIGN_KEY_CHECKS = 1', { transaction });
    });
    const antes = (await movimientosDe(caja.idCajaBanco)).length;

    const demasiado = await abonoGlobal(idCliente, { valorAbono: '180.001' });
    assert.equal(demasiado.status, 400);
    assert.match((await demasiado.json()).mensaje, /180\.000/);

    const r = await abonoGlobal(idCliente, { valorAbono: '130.000' });
    assert.equal(r.status, 200);
    const cuerpo = await r.json();
    assert.equal(cuerpo.facturas.length, 2);
    const estados = Object.fromEntries((await db.query('SELECT idFacturaCliente, estado FROM FACTURA_CLIENTES WHERE idCliente = :idCliente', { replacements: { idCliente } }))[0]
        .map(f => [f.idFacturaCliente, f.estado]));
    assert.equal(estados[vieja.idFacturaCliente], 'liquidada', 'la más vieja se paga primero');
    assert.equal(estados[nueva], 'pendiente');
    const libro = await movimientosDe(caja.idCajaBanco);
    assert.equal(libro.length, antes + 1, 'un pago repartido en dos facturas entra una sola vez a la caja');
    assert.equal(Number(libro.at(-1).valor), 130000);

    const sinDeuda = await clienteConFactura({ total: 50000, financiado: 0 });
    await db.query("UPDATE FACTURA_CLIENTES SET estado = 'liquidada' WHERE idFacturaCliente = :id", { replacements: { id: sinDeuda.idFacturaCliente } });
    assert.equal((await abonoGlobal(sinDeuda.idCliente)).status, 409);
});

// ── Dos abonos a la misma factura en el mismo segundo (2026-12-03) ──────────────────────
// createdAt guarda segundos: "el último abono" por fecha empataba. El saldo vigente es el
// menor valorPorPagar (solo baja), así que el empate ya no importa.
test('dos abonos en el mismo segundo: la factura liquidada no acepta otro abono ni sale repetida', async () => {
    const f = await clienteConFactura({ total: 100000, financiado: 100000 });
    // El abono viejo (queda $60.000) con el id que MySQL lee primero; el nuevo lo liquida.
    for (const [id, abono, queda] of [['00000000-0000-0000-0000-000000000001', 40000, 60000], ['ffffffff-ffff-ffff-ffff-ffffffffffff', 60000, 0]]) {
        await db.query(`INSERT INTO ABONO_CLIENTE_CREDITOS (idAbonoClienteCredito, idFacturaCliente, idCliente, totalFactura, valorAbono, valorPorPagar, metodoPago, createdAt)
                        VALUES (:id, :fac, :cli, 100000, :abono, :queda, 'Efectivo', '2026-12-01 10:00:00')`,
            { replacements: { id, fac: f.idFacturaCliente, cli: f.idCliente, abono, queda } });
    }
    const r = await abonar(f, { valorAbono: '1.000' });
    assert.equal(r.status, 409, 'la factura ya está pagada');

    const { facturasCreditoCliente } = await import('../helpers/abonosCredito.js');
    const facturas = await facturasCreditoCliente(f.idCliente);
    assert.equal(facturas.length, 1, 'una fila por factura, no una por abono empatado');
    assert.equal(facturas[0].deudaActual, 0);
});
