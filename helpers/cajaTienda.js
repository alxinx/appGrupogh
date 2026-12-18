// La caja de una tienda: cuál está abierta, sus transacciones del día, el efectivo disponible y el bloqueo del cuadre. Lo usan la caja, el POS, egresos, abonos y los tableros del panel.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Entidades, FacturaClientes, DetallesPagosFactura, Egresos, CajaTienda, CajasYBancos, TrasladoEfectivo } from '../models/index.js';
import { Op } from 'sequelize';
import { broadcast } from './sseManager.js';
import { buscarAbonosPeriodo, METODOS_ELECTRONICOS } from './abonosCredito.js';

// Dos iniciales (palabras compuestas) o las dos primeras letras (palabra única) del nombre de la tienda
const prefijoTienda = (nombreComercial) => {
    const limpio = (nombreComercial || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/[^A-Z\s]/g, '');
    const palabras = limpio.split(/\s+/).filter(Boolean);
    if (palabras.length >= 2) return palabras[0][0] + palabras[1][0];
    return (palabras[0] || 'XX').padEnd(2, 'X').slice(0, 2);
};

// Estados en los que la caja del turno sigue viva. 'auditoria' es la caja que el
// operador está cuadrando: ya no admite ventas, pero todo lo demás —leer sus totales,
// cerrarla, calcular el efectivo disponible— tiene que seguir funcionando. Tratarla como
// inexistente rompería la propia pantalla de cuadre.
const ESTADOS_CAJA_VIVA = ['abierto', 'auditoria'];

const buscarCajaAbierta = (idPuntoDeVenta, includes = [], transaction = undefined) =>
    CajaTienda.findOne({
        where: { idPuntoDeVenta, estado: { [Op.in]: ESTADOS_CAJA_VIVA }, fechaCierre: null },
        include: includes,
        transaction
    });

// estadoTx: 'pendiente' para caja activa, 'liquidada' para PDF de caja ya cerrada
// `transaction` es opcional y por defecto no va: el cuadre y los reportes leen fuera de
// toda transacción, como siempre. Lo usa el traslado de efectivo, que recalcula el tope
// con la caja bloqueada y necesita leer dentro de la misma transacción para no evaluar
// un estado anterior al lock.
const calcularTransaccionesCaja = async (idPdv, inicio, fin, estadoTx = 'pendiente', transaction = undefined) => {
    const [egresosRows, facturas, abonosRows] = await Promise.all([
        Egresos.findAll({
            where: { idPuntoDeVenta: idPdv, estado: estadoTx, createdAt: { [Op.between]: [inicio, fin] } },
            attributes: ['idEgreso', 'referencia', 'descripcion', 'valorEgreso', 'metodoPago', 'idEntidad', 'idCajaBanco', 'tipo'],
            include: [
                { model: Entidades, as: 'entidad', attributes: ['nombreEntidad'], required: false },
                // Los traslados apuntan a una cuenta propia, no a una entidad de cobro.
                // Sin este include el cuadre los mostraría sin destino.
                { model: CajasYBancos, as: 'cajaBancoDestino', attributes: ['nombreCajaBanco'], required: false },
                // El estado del traslado. Un traslado 'En Transito' es plata que ya salió
                // del cajón pero que nadie aceptó todavía: el operador cierra su turno
                // respondiendo por un efectivo que el otro lado aún puede rechazar, y
                // tiene derecho a verlo marcado antes de firmar el cuadre.
                { model: TrasladoEfectivo, as: 'trasladoEfectivo', attributes: ['estado'], required: false }
            ],
            transaction
        }),
        FacturaClientes.findAll({
            where: { idPuntoDeVenta: idPdv, estado: estadoTx, createdAt: { [Op.between]: [inicio, fin] } },
            attributes: ['idFacturaCliente', 'prefijo', 'numeroFactura'],
            include: [{ model: DetallesPagosFactura, as: 'pagos',
                        include: [{ model: Entidades, as: 'entidad', attributes: ['nombreEntidad'] }] }],
            transaction
        }),
        // Abonos a crédito de cliente (views/tienda/clientes/detalle.pug "Abono Global"):
        // el dinero que un cliente paga hoy para bajar una factura de crédito VIEJA tiene
        // que entrar al cuadre de HOY igual que una venta — el `createdAt` que manda acá es
        // el del abono, no el de la factura (que puede ser de hace semanas). Sin `estado`
        // propio (es un ledger append-only): el filtro por fecha ya basta, y el mismo abono
        // no puede "cambiar de estado" para dejar de contar según se abra o cierre la caja.
        buscarAbonosPeriodo({ idPuntoDeVenta: idPdv, desde: inicio, hasta: fin, transaction })
    ]);

    let sEfectivo = 0, sMedios = 0, sCredito = 0, sCreditoTienda = 0;
    const txEfectivo = [], txElectronicos = [], txCredito = [], txCreditoTienda = [];
    const facturasEfectivo = new Set(), facturasElectronicos = new Set(), facturasCredito = new Set(), facturasCreditoTienda = new Set();

    for (const f of facturas) {
        const nroFactura = `${f.prefijo || ''}${f.numeroFactura}`;
        for (const p of f.pagos) {
            const val = Math.round(parseFloat(p.valor) || 0);
            if (p.metodoPago === 'Efectivo') {
                sEfectivo += val;
                txEfectivo.push({ idFacturaCliente: f.idFacturaCliente, nroFactura, entidad: 'Efectivo', referencia: p.nroReferencia || '—', valor: val });
                facturasEfectivo.add(f.idFacturaCliente);
            } else if (METODOS_ELECTRONICOS.includes(p.metodoPago)) {
                sMedios += val;
                txElectronicos.push({ idFacturaCliente: f.idFacturaCliente, nroFactura, entidad: p.entidad?.nombreEntidad || p.metodoPago, referencia: p.nroReferencia || '—', valor: val });
                facturasElectronicos.add(f.idFacturaCliente);
            } else if (p.metodoPago === 'Entidad Crediticia') {
                sCredito += val;
                txCredito.push({ idFacturaCliente: f.idFacturaCliente, nroFactura, entidad: p.entidad?.nombreEntidad || '—', referencia: p.nroReferencia || '—', valor: val });
                facturasCredito.add(f.idFacturaCliente);
            } else if (p.metodoPago === 'Credito En Tienda') {
                // Aparte de sCredito a propósito: acá no entró plata de nadie, es la tienda
                // financiando al cliente — no se mezcla con Entidad Crediticia (eso sí ya
                // se cobró vía un tercero).
                sCreditoTienda += val;
                txCreditoTienda.push({ idFacturaCliente: f.idFacturaCliente, nroFactura, entidad: 'Crédito en Tienda', referencia: p.nroReferencia || '—', valor: val });
                facturasCreditoTienda.add(f.idFacturaCliente);
            }
        }
    }

    // Abonos a crédito de cliente — mismo criterio de clasificación que arriba, marcados
    // "(Abono)" para que el operador no los confunda con el pago de una venta nueva al ver
    // el número de una factura de hace días en el cuadre de hoy. El enlace de la fila no
    // apunta a la tirilla sino al voucher del abono (idCliente + loteAbonoGlobal) cuando lo
    // hay: ésa es la prueba real de ESTE ingreso — un "abono global" pudo repartirse entre
    // varias facturas, y la tirilla de una sola no cuenta la historia completa. Si no vino
    // de un abono global (loteAbonoGlobal null — el abono a una sola factura desde admin no
    // arma lote), no hay voucher que mostrar y sí cae de vuelta a la tirilla de esa factura,
    // que igual ya trae su propia tabla de abonos.
    for (const a of abonosRows) {
        const val = Math.round(parseFloat(a.valorAbono) || 0);
        const nroFactura = `${a.factura?.prefijo || ''}${a.factura?.numeroFactura || ''}`;
        const base = {
            idFacturaCliente: a.idFacturaCliente, nroFactura,
            idCliente: a.idCliente, loteAbonoGlobal: a.loteAbonoGlobal || null
        };
        if (a.metodoPago === 'Efectivo') {
            sEfectivo += val;
            txEfectivo.push({ ...base, entidad: 'Efectivo (Abono)', referencia: a.nroReferencia || '—', valor: val });
            facturasEfectivo.add(a.idFacturaCliente);
        } else if (METODOS_ELECTRONICOS.includes(a.metodoPago)) {
            sMedios += val;
            txElectronicos.push({ ...base, entidad: `${a.entidad?.nombreEntidad || a.metodoPago} (Abono)`, referencia: a.nroReferencia || '—', valor: val });
            facturasElectronicos.add(a.idFacturaCliente);
        } else if (a.metodoPago === 'Entidad Crediticia') {
            sCredito += val;
            txCredito.push({ ...base, entidad: `${a.entidad?.nombreEntidad || '—'} (Abono)`, referencia: a.nroReferencia || '—', valor: val });
            facturasCredito.add(a.idFacturaCliente);
        }
    }

    // Un egreso pagado por transferencia NO sale del cajón. Antes todos se descontaban
    // del efectivo, así que pagarle a un proveedor por Nequi dejaba el efectivo esperado
    // corto por ese monto.
    const txEgresos = egresosRows.map(e => ({
        idEgreso:    e.idEgreso,
        referencia:  e.referencia || '—',
        descripcion: e.descripcion || '—',
        valor:       Math.round(parseFloat(e.valorEgreso) || 0),
        metodoPago:  e.metodoPago || 'Efectivo',
        // Un gasto y un traslado son las dos cosas que salen del cajón, pero significan
        // distinto: uno es plata que el negocio gastó, el otro es plata que solo cambió
        // de lugar. Sin este campo el cuadre los suma en un solo número y esa diferencia
        // se pierde.
        tipo:        e.tipo || 'Egreso',
        // Nulo en un egreso común: no hay traslado del que hablar.
        estadoTraslado: e.trasladoEfectivo?.estado || null,
        entidad:     e.cajaBancoDestino?.nombreCajaBanco || e.entidad?.nombreEntidad || null
    }));
    const sEgresos            = txEgresos.reduce((s, e) => s + e.valor, 0);
    const sEgresosEfectivo    = txEgresos.filter(e => e.metodoPago === 'Efectivo').reduce((s, e) => s + e.valor, 0);
    const sEgresosElectronicos = sEgresos - sEgresosEfectivo;
    const idFacturas = facturas.map(f => f.idFacturaCliente);
    // Aparte, para que cerrarCajaAPI las excluya de "liquidar todo lo del turno": una
    // venta a Crédito en Tienda no cobró nada hoy, la deuda del cliente sigue viva hasta
    // que haya un abono real (ver ABONO_CLIENTE_CREDITOS) — cerrar la caja del día no
    // puede ser lo que la da por pagada.
    const idFacturasCreditoTienda = [...facturasCreditoTienda];

    return {
        sEfectivo, sMedios, sCredito, sCreditoTienda, sEgresos,
        sVentas: sEfectivo + sMedios + sCredito + sCreditoTienda,
        sEgresosEfectivo, sEgresosElectronicos,
        // Lo que debería haber físicamente en el cajón: base + ventas en efectivo −
        // egresos pagados en efectivo. Antes esta cuenta la hacía el vendedor de cabeza.
        txEfectivo, txElectronicos, txCredito, txCreditoTienda, txEgresos, idFacturas, idFacturasCreditoTienda,
        nFacturasEfectivo:     facturasEfectivo.size,
        nFacturasElectronicos: facturasElectronicos.size,
        nFacturasCredito:      facturasCredito.size,
        nFacturasCreditoTienda: facturasCreditoTienda.size,
        nFacturasTotal:        facturas.length
    };
};

// Cuánto efectivo hay realmente disponible para transferir.
//
// Es lo recaudado en efectivo MENOS lo que ya salió del cajón en efectivo. La base de la
// caja no cuenta: es el sencillo para dar cambio, no plata de la venta. Sin restar los
// egresos, una tienda que recaudó 1.000.000 y pagó 800.000 en efectivo podría "consignar"
// 1.000.000 que físicamente no están.
const efectivoDisponibleParaTraslado = async (idPdv, transaction = undefined) => {
    const caja = await buscarCajaAbierta(idPdv, [], transaction);
    if (!caja) return { hayCaja: false, recaudado: 0, egresosEfectivo: 0, disponible: 0 };

    const { sEfectivo, sEgresosEfectivo } = await calcularTransaccionesCaja(
        idPdv, new Date(caja.fechaApertura), new Date(), 'pendiente', transaction
    );

    return {
        hayCaja: true,
        recaudado: sEfectivo,
        egresosEfectivo: sEgresosEfectivo,
        disponible: Math.max(0, sEfectivo - sEgresosEfectivo)
    };
};

// ─── ENTRAR Y SALIR DEL CUADRE ───────────────────────────────────────────────
//
// Mientras el operador cuenta el cajón, la caja pasa a 'auditoria' y el POS deja de
// facturar. Sin esto, una venta que entra a mitad del conteo queda en los totales del
// cierre pero no en lo que el operador contó, y el descuadre se le anota a él aunque la
// plata esté físicamente en el cajón.
//
// El cambio se avisa por SSE a las terminales DE ESTE PUNTO DE VENTA y solo a ellas
// —`broadcast` reparte por idPuntoDeVenta—. La caja es de la sede, no de la máquina: si
// una tienda tiene dos registradoras, las dos se frenan; las demás sedes ni se enteran y
// siguen vendiendo con su propia caja.

const avisarEstadoCuadre = (idPdv, enCuadre) => {
    try {
        broadcast(idPdv, 'caja_en_cuadre', { enCuadre });
    } catch (e) {
        console.error('avisar estado de cuadre:', e);
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// Expiración del candado de cuadre.
//
// 'auditoria' frena la facturación de toda la sede. Se soltaba solo si el navegador
// alcanzaba a avisar al cerrarse; si el equipo se apaga o se cae la red, ese aviso no
// llega y la tienda queda sin poder facturar hasta que alguien lo note.
//
// Acá el candado caduca. La pantalla del cuadre lo refresca mientras está viva, así que
// un conteo largo de verdad nunca se corta; lo que caduca es el candado abandonado.
//
// La liberación es perezosa a propósito: no hay proceso de fondo ni cron que mantener,
// la suelta la primera petición que se topa con ella. Y va con el estado en el WHERE, así
// que si dos peticiones llegan juntas solo una libera y solo una avisa.
// ─────────────────────────────────────────────────────────────────────────────
const CUADRE_TIMEOUT_MS = (parseInt(process.env.CUADRE_TIMEOUT_MIN, 10) || 30) * 60 * 1000;

const _cuadreVencido = (caja) => {
    if (!caja || caja.estado !== 'auditoria') return false;
    // Sin marca no se puede saber cuándo empezó: son las cajas que ya estaban trabadas
    // antes de que existiera la columna. Se dan por vencidas para que no queden colgadas
    // eternamente, que es justamente el problema que esto viene a resolver.
    if (!caja.cuadreDesde) return true;
    return Date.now() - new Date(caja.cuadreDesde).getTime() > CUADRE_TIMEOUT_MS;
};

/**
 * Libera la caja si su cuadre caducó. Devuelve true si la liberó.
 */
const liberarCuadreSiVencio = async (idPdv, caja) => {
    if (!_cuadreVencido(caja)) return false;
    const [filas] = await CajaTienda.update(
        { estado: 'abierto', cuadreDesde: null },
        { where: { idCajaTienda: caja.idCajaTienda, estado: 'auditoria' } }
    );
    if (!filas) return false;
    console.warn(`[cuadre] caja ${caja.codigo || caja.idCajaTienda} liberada por vencimiento`);
    avisarEstadoCuadre(idPdv, false);
    return true;
};

export {
    prefijoTienda,
    ESTADOS_CAJA_VIVA,
    buscarCajaAbierta,
    calcularTransaccionesCaja,
    efectivoDisponibleParaTraslado,
    avisarEstadoCuadre,
    liberarCuadreSiVencio
};
