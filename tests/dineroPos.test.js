import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario, TIENDA_A, TIENDA_B } from './bdPrueba.js';
import { levantarApp, cookieDe, pedirCon, darPermiso, permisoEnCatalogo } from './httpPrueba.js';
import db from '../config/bd.js';
import { rutaProtegida, verificarRol } from '../middlewares/authMiddleware.js';
import storeRoutes from '../routes/storeRoutes.js';

// Facturar en el POS por HTTP (POST /store/facturas/procesar), con el montaje de index.js
// (rutaProtegida → verificarRol('STORE', 'EMPLOYER') → storeRoutes con cargarPuntoDeVenta).
// Lo que se prueba es lo que decide el SERVIDOR (CLAUDE.md §6): caja abierta de hoy, precio
// del catálogo y no el del navegador, regla de mayorista, pagos que cuadran peso a peso,
// stock FIFO, número de resolución, cupo de "Crédito en Tienda" y el candado del cuadre.

const PRECIO_PUBLICO = 50000;
const PRECIO_MAYORISTA = 40000;
let app, pedir, vendedor, otraTienda, admin, idCliente, idRegimen, idCaja, producto, otroProducto;

/** Inserta con las llaves foráneas apagadas: el clon no trae departamentos ni municipios. */
const sinLlaves = (fn) => db.transaction(async (transaction) => {
    await db.query('SET FOREIGN_KEY_CHECKS = 0', { transaction });
    await fn((sql, replacements = {}) => db.query(sql, { replacements, transaction }));
    await db.query('SET FOREIGN_KEY_CHECKS = 1', { transaction });
});

const tienda = (q, id, nombre) => q(`INSERT INTO PUNTO_DE_VENTA (idPuntoDeVenta, tipo, razonSocial, nombreComercial, direccionPrincipal, departamento, ciudad, createdAt, updatedAt)
                                     VALUES (:id, 'Punto de venta', 'Grupo GH', :nombre, 'Calle 1', '05', '05001', NOW(), NOW())`, { id, nombre });

/** Un vendedor (rol STORE) de esa tienda, con el permiso del POS si se pide. */
async function vendedorDe(idPuntoDeVenta, { conPermiso = true } = {}) {
    const v = await crearEmpleadoConUsuario();
    await db.query("UPDATE USUARIOS SET permisos = 'STORE' WHERE idUsuario = :u", { replacements: { u: v.idUsuario } });
    await db.query('UPDATE EMPLEADOS SET idPuntoDeVenta = :p WHERE idEmpleado = :e', { replacements: { p: idPuntoDeVenta, e: v.idEmpleado } });
    if (conPermiso) await darPermiso(v.idUsuario, 'Pos de venta', 'vendedor', 'CREATE', '/');
    return v;
}

async function nuevoProducto(nombre) {
    const idProducto = randomUUID();
    await sinLlaves(q => q(`INSERT INTO PRODUCTOS (idProducto, nombreProducto, sku, precioVentaPublicoFinal, precioVentaMayorista, createdAt, updatedAt)
                            VALUES (:idProducto, :nombre, :sku, :publico, :mayorista, NOW(), NOW())`,
        { idProducto, nombre, sku: `SKU-${idProducto.slice(0, 8)}`, publico: PRECIO_PUBLICO, mayorista: PRECIO_MAYORISTA }));
    return idProducto;
}

/** Una fila de stock en la tienda; `hace` (minutos) ordena el FIFO. */
const stock = (idProducto, cantidad, hace) => sinLlaves(q => q(`INSERT INTO STOCKS (idStock, idPuntoVenta, idProducto, cantidadExistente, cantidadOriginal, valorUnidad, createdAt, updatedAt)
    VALUES (:idStock, :tienda, :idProducto, :cantidad, :cantidad, 0, NOW() - INTERVAL :hace MINUTE, NOW())`,
    { idStock: randomUUID(), tienda: TIENDA_A, idProducto, cantidad, hace }));

const stockDe = async (idProducto) =>
    (await db.query('SELECT cantidadExistente c FROM STOCKS WHERE idProducto = :idProducto ORDER BY createdAt', { replacements: { idProducto } }))[0].map(f => f.c);
const facturasDeHoy = async () => Number((await db.query('SELECT COUNT(*) n FROM FACTURA_CLIENTES WHERE idPuntoDeVenta = :t', { replacements: { t: TIENDA_A } }))[0][0].n);
const nroActual = async () => Number((await db.query('SELECT nroActual FROM REGIMEN_FACTURACION WHERE idRegimenFacturacion = :id', { replacements: { id: idRegimen } }))[0][0].nroActual);

before(async () => {
    await prepararBaseDePrueba();
    idCliente = randomUUID();
    idRegimen = randomUUID();
    await sinLlaves(async (q) => {
        await tienda(q, TIENDA_A, 'Tienda Centro');
        await tienda(q, TIENDA_B, 'Tienda Norte');
        await q(`INSERT INTO CLIENTES (idCliente, tipo_persona, numero_doc, primer_nombre, primer_apellido, credito, createdAt, updatedAt)
                 VALUES (:idCliente, 'N', '1037000111', 'Sara', 'Restrepo', 0, NOW(), NOW())`, { idCliente });
        await q(`INSERT INTO REGIMEN_FACTURACION (idRegimenFacturacion, idPuntoDeVenta, razonSocial, prefijo, fechaEmision, fechaVencimiento, nroInicio, nroFin, nroActual, activa, createdAt, updatedAt)
                 VALUES (:idRegimen, :tienda, 'Grupo GH', 'PR', NOW(), NOW() + INTERVAL 1 YEAR, 1, 1000, 41, 1, NOW(), NOW())`, { idRegimen, tienda: TIENDA_A });
    });
    vendedor = await vendedorDe(TIENDA_A);
    otraTienda = await vendedorDe(TIENDA_B);
    admin = await crearEmpleadoConUsuario();
    await sinLlaves(q => q(`INSERT INTO CAJA_TIENDA (codigo, idEmpleadoApertura, idPuntoDeVenta, fechaApertura, estado, createdAt, updatedAt)
                            VALUES ('CJ-1', :e, :t, NOW(), 'abierto', NOW(), NOW())`, { e: vendedor.idEmpleado, t: TIENDA_A }));
    idCaja = (await db.query('SELECT idCajaTienda FROM CAJA_TIENDA WHERE idPuntoDeVenta = :t', { replacements: { t: TIENDA_A } }))[0][0].idCajaTienda;
    producto = await nuevoProducto('Body Roma Negro M');
    otroProducto = await nuevoProducto('Body Seul Blanco S');
    await stock(producto, 3, 60);   // la fila más vieja: sale primero
    await stock(producto, 10, 10);
    await stock(otroProducto, 1, 5);

    app = await levantarApp(a => a.use('/store', rutaProtegida, verificarRol('STORE', 'EMPLOYER'), storeRoutes));
    pedir = (cuerpo, opciones = {}) => pedirCon(app.base)('/store/facturas/procesar', { cookie: cookieDe(vendedor.idUsuario), metodo: 'POST', cuerpo, ...opciones });
});

after(async () => {
    await app?.cerrar();
    await cerrarBase();
});

const venta = (extra = {}) => ({
    idCliente, idEmpleado: vendedor.idEmpleado,
    items: [{ idProducto: producto, cantidad: 2 }],
    pagos: [{ valor: 2 * PRECIO_PUBLICO }],
    ...extra
});
const mensaje = async (r) => (await r.json()).mensaje;

test('un usuario del panel (ADMIN) no entra al POS: verificarRol lo rebota', async () => {
    const r = await pedir(venta(), { cookie: cookieDe(admin.idUsuario) });
    assert.equal(r.status, 302);
});

test('un vendedor sin el permiso "Pos de venta" CREATE recibe 403', async () => {
    const sinPermiso = await vendedorDe(TIENDA_A, { conPermiso: false });
    assert.equal((await pedir(venta(), { cookie: cookieDe(sinPermiso.idUsuario) })).status, 403);
});

test('sin Origin propio es 403 (CSRF)', async () => {
    assert.equal((await pedir(venta(), { origenPropio: false })).status, 403);
});

test('sin caja abierta en SU tienda no se factura', async () => {
    const r = await pedir(venta({ idEmpleado: otraTienda.idEmpleado }), { cookie: cookieDe(otraTienda.idUsuario) });
    assert.equal(r.status, 403);
    assert.match(await mensaje(r), /No hay caja abierta/);
});

test('el servidor valida la orden: cliente, artículos, cantidades y pagos', async () => {
    const casos = [
        [{ idCliente: '' }, /Cliente inválido/],
        [{ idEmpleado: '' }, /Empleado inválido/],
        [{ items: [] }, /Orden sin artículos/],
        [{ items: [{ idProducto: producto, cantidad: 0 }] }, /Cantidad inválida/],
        [{ items: [{ idProducto: producto, cantidad: 1.5 }] }, /Cantidad inválida/],
        [{ items: [{ idProducto: producto, cantidad: '2abc' }] }, /Cantidad inválida/],
        [{ pagos: [] }, /Sin métodos de pago/],
        [{ pagos: [{ valor: -100000 }] }, /Valor de pago inválido/],
        [{ pagos: [{ valor: 100000, idEntidad: 'banco' }] }, /idEntidad inválido/],
        [{ items: [{ idProducto: randomUUID(), cantidad: 1 }] }, /Producto no encontrado/],
        [{ idCliente: randomUUID() }, /Cliente no encontrado/]
    ];
    for (const [cambio, texto] of casos) {
        const r = await pedir(venta(cambio));
        assert.equal(r.status, 400, JSON.stringify(cambio));
        assert.match(await mensaje(r), texto);
    }
    assert.equal(await facturasDeHoy(), 0);
});

test('los pagos tienen que sumar el total peso a peso; el precio lo pone el catálogo, no el navegador', async () => {
    const corto = await pedir(venta({ pagos: [{ valor: 2 * PRECIO_PUBLICO - 1 }] }));
    assert.equal(corto.status, 400);
    assert.match(await mensaje(corto), /Suma de pagos/);
    // El carrito dice que vale $1: el servidor cobra lo del catálogo igual.
    const barato = await pedir(venta({ items: [{ idProducto: producto, cantidad: 2, valorUnidad: 1, precio: 1 }], pagos: [{ valor: 2 }] }));
    assert.equal(barato.status, 400);
    assert.equal(await facturasDeHoy(), 0);
});

test('stock insuficiente: no se factura ni se toca el inventario', async () => {
    const r = await pedir(venta({ items: [{ idProducto: otroProducto, cantidad: 2 }] }));
    assert.equal(r.status, 400);
    assert.match(await mensaje(r), /Stock insuficiente.*Disponible: 1/);
    assert.deepEqual(await stockDe(otroProducto), [1]);
});

test('una venta válida: factura con el siguiente número, pago en efectivo y stock FIFO desde la fila más vieja', async () => {
    const nro = await nroActual();
    const r = await pedir(venta({ items: [{ idProducto: producto, cantidad: 4 }], pagos: [{ valor: 4 * PRECIO_PUBLICO }] }));
    assert.equal(r.status, 200);
    const { idFacturaCliente } = await r.json();
    const [[f]] = await db.query('SELECT numeroFactura, prefijo, total, credito, idEmpleado FROM FACTURA_CLIENTES WHERE idFacturaCliente = :id', { replacements: { id: idFacturaCliente } });
    assert.deepEqual([f.numeroFactura, f.prefijo, Number(f.total), f.credito, f.idEmpleado], [String(nro + 1), 'PR', 4 * PRECIO_PUBLICO, 0, vendedor.idEmpleado]);
    assert.equal(await nroActual(), nro + 1);
    const [pagos] = await db.query('SELECT metodoPago, valor FROM DETALLES_PAGOS_FACTURA WHERE idFacturaCliente = :id', { replacements: { id: idFacturaCliente } });
    assert.deepEqual(pagos.map(p => [p.metodoPago, Number(p.valor)]), [['Efectivo', 4 * PRECIO_PUBLICO]]);
    const [[d]] = await db.query('SELECT cantidad, valorUnidad, total FROM DETALLES_FACTURA WHERE idFacturaCliente = :id', { replacements: { id: idFacturaCliente } });
    assert.deepEqual([Number(d.cantidad), Number(d.valorUnidad), Number(d.total)], [4, PRECIO_PUBLICO, 4 * PRECIO_PUBLICO]);
    // 3 de la fila vieja (queda en 0) y 1 de la nueva (queda en 9).
    assert.deepEqual(await stockDe(producto), [0, 9]);
});

test('desde el umbral de unidades la venta va a precio mayorista', async () => {
    const r = await pedir(venta({ items: [{ idProducto: producto, cantidad: 6 }], pagos: [{ valor: 6 * PRECIO_MAYORISTA }] }));
    assert.equal(r.status, 200);
    const { idFacturaCliente } = await r.json();
    const [[f]] = await db.query('SELECT total FROM FACTURA_CLIENTES WHERE idFacturaCliente = :id', { replacements: { id: idFacturaCliente } });
    assert.equal(Number(f.total), 6 * PRECIO_MAYORISTA);
});

test('Crédito en Tienda: sin crédito habilitado 403; por encima del cupo 400; dentro del cupo queda la factura a crédito', async () => {
    await stock(producto, 10, 1);
    const aCredito = (valor) => venta({ items: [{ idProducto: producto, cantidad: 1 }], pagos: [{ valor, esCreditoTienda: true }] });

    const sinCredito = await pedir(aCredito(PRECIO_PUBLICO));
    assert.equal(sinCredito.status, 403);
    assert.match(await mensaje(sinCredito), /no tiene crédito habilitado/);

    await sinLlaves(async (q) => {
        await q('UPDATE CLIENTES SET credito = 1 WHERE idCliente = :idCliente', { idCliente });
        await q(`INSERT INTO CREDITO_DISPONIBLE_CLIENTE (idCreditoDisponible, idCliente, tipo, valorCreditoCliente, createdAt, updatedAt)
                 VALUES (UUID(), :idCliente, 'Credito', 30000, NOW(), NOW())`, { idCliente });
    });
    const encima = await pedir(aCredito(PRECIO_PUBLICO));
    assert.equal(encima.status, 400);
    assert.match(await mensaje(encima), /supera el cupo disponible/);

    // $20.000 de contado y $30.000 a crédito: justo el cupo.
    const ok = await pedir(venta({ items: [{ idProducto: producto, cantidad: 1 }], pagos: [{ valor: 20000 }, { valor: 30000, esCreditoTienda: true }] }));
    assert.equal(ok.status, 200);
    const { idFacturaCliente } = await ok.json();
    const [[f]] = await db.query('SELECT credito FROM FACTURA_CLIENTES WHERE idFacturaCliente = :id', { replacements: { id: idFacturaCliente } });
    assert.equal(f.credito, 1);
    const [pagos] = await db.query('SELECT metodoPago, valor FROM DETALLES_PAGOS_FACTURA WHERE idFacturaCliente = :id ORDER BY valor', { replacements: { id: idFacturaCliente } });
    assert.deepEqual(pagos.map(p => [p.metodoPago, Number(p.valor)]), [['Efectivo', 20000], ['Credito En Tienda', 30000]]);

    // El cupo ya se consumió: otra venta a crédito no pasa.
    assert.equal((await pedir(aCredito(PRECIO_PUBLICO))).status, 400);
});

test('resolución agotada: no se factura', async () => {
    await db.query('UPDATE REGIMEN_FACTURACION SET nroActual = nroFin WHERE idRegimenFacturacion = :id', { replacements: { id: idRegimen } });
    const antes = await facturasDeHoy();
    const r = await pedir(venta({ items: [{ idProducto: producto, cantidad: 1 }], pagos: [{ valor: PRECIO_PUBLICO }] }));
    assert.equal(r.status, 400);
    assert.match(await mensaje(r), /agotada/);
    assert.equal(await facturasDeHoy(), antes);
    await db.query('UPDATE REGIMEN_FACTURACION SET nroActual = 100 WHERE idRegimenFacturacion = :id', { replacements: { id: idRegimen } });
});

test('con la caja en cuadre no se vende (409), y el candado vencido se libera solo', async () => {
    const vendeUno = () => pedir(venta({ items: [{ idProducto: producto, cantidad: 1 }], pagos: [{ valor: PRECIO_PUBLICO }] }));
    await db.query("UPDATE CAJA_TIENDA SET estado = 'auditoria', cuadreDesde = NOW() WHERE idCajaTienda = :id", { replacements: { id: idCaja } });
    const r = await vendeUno();
    assert.equal(r.status, 409);
    assert.equal((await r.json()).cajaEnCuadre, true);

    await db.query("UPDATE CAJA_TIENDA SET cuadreDesde = NOW() - INTERVAL 1 DAY WHERE idCajaTienda = :id", { replacements: { id: idCaja } });
    assert.equal((await vendeUno()).status, 200);
    const [[caja]] = await db.query('SELECT estado FROM CAJA_TIENDA WHERE idCajaTienda = :id', { replacements: { id: idCaja } });
    assert.equal(caja.estado, 'abierto');
});

// ── Abono global desde la tienda (POST /store/clientes/:idCliente/abono-global) ──────────
// Código de empleado de la tienda (verificarCodigoEmpleado) + permiso "Caja y ventas" CREATE
// de ESE empleado. Solo cuenta la deuda de esta tienda.
const abonarEnTienda = (cuerpo, opciones = {}) => pedirCon(app.base)(`/store/clientes/${idCliente}/abono-global`, {
    cookie: cookieDe(vendedor.idUsuario), metodo: 'POST', cuerpo: { codigoEmpleado: vendedor.codigoEmpleado, ...cuerpo }, ...opciones
});
const deudaEnTienda = async () => (await db.query(`
    SELECT COALESCE(SUM(sub.v), 0) d FROM (
        SELECT (SELECT a.valorPorPagar FROM ABONO_CLIENTE_CREDITOS a WHERE a.idFacturaCliente = f.idFacturaCliente ORDER BY a.createdAt DESC LIMIT 1) v
        FROM FACTURA_CLIENTES f WHERE f.idCliente = :idCliente AND f.idPuntoDeVenta = :t AND f.credito = 1) sub`,
    { replacements: { idCliente, t: TIENDA_A } }))[0][0].d;

test('abono en tienda: el código de un empleado de otra tienda no sirve, y sin permiso de caja es 403', async () => {
    const ajeno = await abonarEnTienda({ codigoEmpleado: otraTienda.codigoEmpleado, pagos: [{ valor: 1000, metodoPago: 'Efectivo' }] });
    assert.equal(ajeno.status, 400);
    assert.match(await mensaje(ajeno), /no pertenece a esta tienda/);
    await permisoEnCatalogo('Caja y ventas', 'vendedor', 'CREATE', '/storebehivors');
    const sinPermiso = await abonarEnTienda({ pagos: [{ valor: 1000, metodoPago: 'Efectivo' }] });
    assert.equal(sinPermiso.status, 403);
    await darPermiso(vendedor.idUsuario, 'Caja y ventas', 'vendedor', 'CREATE', '/storebehivors');
});

test('abono en tienda: el servidor valida cada línea de pago', async () => {
    const casos = [
        [[], /al menos un método/],
        [[{ valor: 0, metodoPago: 'Efectivo' }], /mayor a 0/],
        [[{ valor: 1000, metodoPago: 'Trueque' }], /Método de pago inválido/],
        [[{ valor: 1000, metodoPago: 'Banco' }], /entidad/],
        [[{ valor: 1000, metodoPago: 'Banco', idEntidad: 1 }], /referencia/]
    ];
    for (const [pagos, texto] of casos) {
        const r = await abonarEnTienda({ pagos });
        assert.equal(r.status, 400, JSON.stringify(pagos));
        assert.match(await mensaje(r), texto);
    }
});

test('abono en tienda: solo cuenta la deuda de ESTA tienda, y el abono la descuenta', async () => {
    // Una factura a crédito del mismo cliente en la otra tienda: no se abona desde acá.
    await sinLlaves(q => q(`INSERT INTO FACTURA_CLIENTES (idFacturaCliente, idCliente, idRegimenFacturacion, idPuntoDeVenta, tipoDocumento, prefijo, numeroFactura, fechaEmision, estado, credito, total, createdAt, updatedAt)
                            VALUES (UUID(), :idCliente, UUID(), :t, '03', 'NT', '1', CURDATE(), 'pendiente', 1, 500000, NOW(), NOW())`, { idCliente, t: TIENDA_B }));
    const demasiado = await abonarEnTienda({ pagos: [{ valor: 30001, metodoPago: 'Efectivo' }] });
    assert.equal(demasiado.status, 400);
    assert.match(await mensaje(demasiado), /30\.000/);

    const r = await abonarEnTienda({ pagos: [{ valor: 10000, metodoPago: 'Efectivo' }] });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).valorTotal, 10000);
    assert.equal(Number(await deudaEnTienda()), 20000);
    // Gap conocido (CLAUDE.md §6): el abono de la tienda no elige cuenta, no asienta movimiento.
    const [[{ n }]] = await db.query('SELECT COUNT(*) n FROM MOVIMIENTOS_CAJAS_BANCOS');
    assert.equal(Number(n), 0);
});

test('abono en tienda: con la caja en cuadre no entra plata (409)', async () => {
    await db.query("UPDATE CAJA_TIENDA SET estado = 'auditoria', cuadreDesde = NOW() WHERE idCajaTienda = :id", { replacements: { id: idCaja } });
    const r = await abonarEnTienda({ pagos: [{ valor: 1000, metodoPago: 'Efectivo' }] });
    assert.equal(r.status, 409);
    await db.query("UPDATE CAJA_TIENDA SET estado = 'abierto', cuadreDesde = NULL WHERE idCajaTienda = :id", { replacements: { id: idCaja } });
});

// ── Quién autoriza y quién vende (2026-12-03) ─────────────────────────────────────────────
// Un empleado suspendido o despedido no autoriza con su código (igual que en el panel), y el
// vendedor de una factura es un empleado activo de ESTA tienda: no lo decide el navegador.
const despedir = (e) => db.query("UPDATE EMPLEADOS SET estado = 'despedido' WHERE idEmpleado = :e", { replacements: { e: e.idEmpleado } });

test('el vendedor de la factura tiene que ser de esta tienda y estar activo', async () => {
    const vendeUno = (idEmpleado) => pedir(venta({ idEmpleado, items: [{ idProducto: producto, cantidad: 1 }], pagos: [{ valor: PRECIO_PUBLICO }] }));
    for (const idEmpleado of [otraTienda.idEmpleado, randomUUID()]) {
        const r = await vendeUno(idEmpleado);
        assert.equal(r.status, 400);
        assert.match(await mensaje(r), /vendedor/i);
    }
    const despedido = await vendedorDe(TIENDA_A, { conPermiso: false });
    await despedir(despedido);
    assert.equal((await vendeUno(despedido.idEmpleado)).status, 400);
    assert.equal((await vendeUno(vendedor.idEmpleado)).status, 200);
});

test('la búsqueda del vendedor del POS solo encuentra empleados activos de esta tienda', async () => {
    const buscar = async (codigo) => (await pedirCon(app.base)(`/store/json/personal/validar/${codigo}`, { cookie: cookieDe(vendedor.idUsuario) })).json();
    assert.equal((await buscar(vendedor.codigoEmpleado)).idEmpleado, vendedor.idEmpleado);
    assert.equal((await buscar(otraTienda.codigoEmpleado)).success, false);
    const despedido = await vendedorDe(TIENDA_A, { conPermiso: false });
    await despedir(despedido);
    assert.equal((await buscar(despedido.codigoEmpleado)).success, false);
});

test('el código de un empleado despedido no autoriza un abono en la tienda', async () => {
    const despedido = await vendedorDe(TIENDA_A, { conPermiso: false });
    await darPermiso(despedido.idUsuario, 'Caja y ventas', 'vendedor', 'CREATE', '/storebehivors');
    await despedir(despedido);
    const r = await abonarEnTienda({ codigoEmpleado: despedido.codigoEmpleado, pagos: [{ valor: 1000, metodoPago: 'Efectivo' }] });
    assert.equal(r.status, 400);
});
