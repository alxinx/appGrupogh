// Abonos a crédito de un cliente (a una factura o global) y su comprobante.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { uuidV7 } from '../../helpers/uuidV7.js';
import db from '../../config/bd.js';
import { RegimenFacturacion, Documentacion, FacturaClientes, Clientes, CajasYBancos, AbonoClienteCreditos } from '../../models/index.js';
import { montoPositivo } from '../../helpers/helpers.js';
import { Op } from 'sequelize';
import { aplicarAbonoFIFO, bloquearFacturasCreditoCliente, METODO_POR_TIPO_CUENTA } from '../../helpers/abonosCredito.js';
import { round2, pesos } from '../../helpers/formatMoney.js';
import { subirComprobantes, borrarComprobantes, urlComprobante } from '../../helpers/comprobantesMovimiento.js';
import { crearTirilla, fmtCOP } from '../../helpers/tirilla.js';
import { tienePermisoCredito } from '../../helpers/clientesPanel.js';

// ─── ABONAR A UNA FACTURA PUNTUAL ─────────────────────────────────────────────
// Parámetros de un abono desde el panel. Son los MISMOS que pide un ingreso manual a una
// caja o banco (`crearMovimientoCuenta`): cuenta que recibe, valor, descripción, fecha y
// referencia — porque un abono es exactamente eso, plata que entra a una cuenta. El
// método de pago ya no se pregunta: sale del tipo de la cuenta elegida.
//
// Devuelve { error } con el mensaje listo para responder, o { datos } con todo validado.
const _validarDatosAbono = async (req) => {
    // `montoPositivo` rechaza los negativos, que `limpiarPrecio` por sí solo convertiría
    // en positivos al borrar el signo (ver helpers/helpers.js).
    const valorAbono = montoPositivo(req.body?.valorAbono);
    if (valorAbono === null)
        return { error: { code: 400, mensaje: 'El valor del abono debe ser mayor a 0.' } };

    const idCajaBanco = String(req.body?.idCajaBanco || '').trim();
    if (!idCajaBanco)
        return { error: { code: 400, mensaje: 'Seleccioná la caja o el banco que recibe el abono.' } };

    const cuenta = await CajasYBancos.findByPk(idCajaBanco, {
        attributes: ['idCajaBanco', 'nombreCajaBanco', 'tipo', 'estado'],
        raw: true
    });
    if (!cuenta)      return { error: { code: 400, mensaje: 'La cuenta seleccionada no existe.' } };
    if (!cuenta.estado) return { error: { code: 422, mensaje: `"${cuenta.nombreCajaBanco}" está inactiva: no admite movimientos.` } };

    const metodoPago = METODO_POR_TIPO_CUENTA[cuenta.tipo];
    if (!metodoPago)
        return { error: { code: 422, mensaje: 'El tipo de cuenta no admite recibir abonos.' } };

    // La referencia es obligatoria: es el número de recibo/voucher con el que después se
    // concilia este ingreso contra el extracto o el talonario. Sin ella, la fila del libro
    // de la cuenta no se puede rastrear hasta el documento que la respalda.
    const nroReferencia = String(req.body?.nroReferencia || '').trim().slice(0, 50);
    if (!nroReferencia)
        return { error: { code: 422, mensaje: 'La referencia es obligatoria.' } };

    // La descripción NO se lee del body: la arma el servidor con `_descripcionAbono`. En el
    // modal se muestra de solo lectura, y confiar en lo que llegue por la petición dejaría
    // que cualquiera escribiera lo que quisiera en un libro append-only.

    // Misma regla que el movimiento manual: llega de un <input type="datetime-local"> en
    // hora local de quien registra, y una fecha futura descuadraría el saldo corrido de
    // la cuenta (ver CLAUDE.md §10 sobre la zona horaria del servidor).
    const fecha = req.body?.fecha ? new Date(req.body.fecha) : new Date();
    if (isNaN(fecha.getTime()))
        return { error: { code: 422, mensaje: 'La fecha del abono no es válida.' } };
    if (fecha.getTime() > Date.now() + 60_000)
        return { error: { code: 422, mensaje: 'La fecha del abono no puede ser futura.' } };

    return { datos: { valorAbono, idCajaBanco, cuenta, metodoPago, nroReferencia, fecha } };
};

/** Texto que queda en el libro de la cuenta. Lo arma el servidor, no el navegador. */
const _descripcionAbono = ({ nroFactura, cliente }) => {
    const nombre = (cliente?.razon_social?.trim())
        || [cliente?.primer_nombre, cliente?.primer_apellido].filter(Boolean).join(' ').trim()
        || 'Cliente';
    return (nroFactura
        ? `Abono factura ${nroFactura} — ${nombre}`
        : `Abono global — ${nombre}`).slice(0, 150);
};

const abonarFactura = async (req, res) => {
    const { idCliente, idFacturaCliente } = req.params;
    const subidos = [];

    const { error, datos } = await _validarDatosAbono(req);
    if (error) return res.status(error.code).json({ success: false, mensaje: error.mensaje });
    const { valorAbono, idCajaBanco, metodoPago, nroReferencia, fecha } = datos;

    try {
        if (!(await tienePermisoCredito(req.usuario)))
            return res.status(403).json({ success: false, mensaje: 'Sin autorización para registrar abonos.' });

        const empleado = req.empleadoVerificado;
        const idAbono = uuidV7();

        // Los comprobantes se suben ANTES de abrir la transacción, igual que en el
        // movimiento manual: mantenerla abierta mientras viajan bloquea la factura.
        const { docs, subidos: keysSubidas } = await subirComprobantes({
            archivos:      req.files?.comprobantes || [],
            idPropietario: idAbono,
            pertenece:     'transacciones_bancarias',
            prefijo:       'abono'
        });
        subidos.push(...keysSubidas);

        const cliente = await Clientes.findByPk(idCliente, { raw: true });
        const linea = { valor: valorAbono, metodoPago, idEntidad: null, idCajaBanco, fecha, nroReferencia };
        let idMovimientoCuenta = null;

        // El SELECT ... FOR UPDATE va DENTRO de la transacción: dos abonos casi simultáneos
        // sobre la misma factura serializan acá (el segundo espera a que el primero
        // confirme) en vez de que los dos lean el mismo saldo viejo y MySQL termine
        // matando una transacción con un interbloqueo — ver helpers/abonosCredito.js
        // `bloquearFacturasCreditoCliente`.
        const t = await db.transaction();
        try {
            const facturas = await bloquearFacturasCreditoCliente({ idCliente, idFacturaCliente, transaction: t });
            if (!facturas.length) {
                await t.rollback();
                return res.status(404).json({ success: false, mensaje: 'Factura de crédito no encontrada.' });
            }
            const facturaFIFO = facturas[0];
            if (facturaFIFO.deudaActual <= 0) {
                await t.rollback();
                return res.status(409).json({ success: false, mensaje: 'Esta factura ya está pagada.' });
            }
            // Con la factura ya bloqueada se conoce su número: recién acá la descripción
            // del movimiento puede nombrarla.
            linea.descripcion = _descripcionAbono({ nroFactura: facturaFIFO.nroFactura, cliente });

            if (valorAbono > facturaFIFO.deudaActual) {
                await t.rollback();
                return res.status(400).json({ success: false, mensaje: `El abono no puede superar la deuda actual (${pesos(facturaFIFO.deudaActual)}).` });
            }

            const { abonosCreados, movimientosCreados } = await aplicarAbonoFIFO({
                lineas: [linea], facturas: [facturaFIFO],
                empleado, idUsuario: req.usuario?.idUsuario || null, transaction: t
            });
            idMovimientoCuenta = movimientosCreados[0]?.idMovimiento || null;

            // Los comprobantes cuelgan del abono que quedó creado.
            if (docs.length) {
                const idPropietario = abonosCreados[0]?.idAbonoClienteCredito || idAbono;
                await Documentacion.bulkCreate(
                    docs.map(d => ({ ...d, idPropietario })),
                    { transaction: t }
                );
            }

            await t.commit();

            const nuevoSaldo = facturaFIFO.deudaActual;
            return res.json({
                success: true,
                mensaje: nuevoSaldo <= 0 ? 'Factura liquidada.' : 'Abono registrado.',
                liquidada: nuevoSaldo <= 0,
                saldoRestante: nuevoSaldo,
                idAbonoClienteCredito: abonosCreados[0]?.idAbonoClienteCredito,
                // El ingreso que quedó asentado en la caja/banco, para su propio comprobante.
                idMovimientoCuenta,
                adjuntos: docs.map(d => ({ nombreDocumento: d.nombreDocumento, formato: d.formato, url: urlComprobante(d.keyName) }))
            });
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }
    } catch (e) {
        // La escritura falló: lo que alcanzó a subir a R2 no debe quedar suelto.
        await borrarComprobantes(subidos);
        if (e.publico) return res.status(422).json({ success: false, mensaje: e.message });
        console.error('abonarFactura:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al registrar el abono.' });
    }
};

// ─── COMPROBANTE DE ABONO EN PDF ─────────────────────────────────────────────
// GET /admin/api/clientes/abonos/:id/tirilla
//
// `:id` es el idAbonoClienteCredito de un abono puntual O el loteAbonoGlobal de un abono
// global — un solo endpoint para los dos, porque el comprobante es el mismo documento:
// el papel que se le entrega al cliente por la plata que acaba de entregar. Un abono
// global se reparte entre varias facturas, así que ahí la tirilla las lista todas.
//
// Mismo formato de tirilla de 80mm que el comprobante de abono a proveedor
// (`getTirillaAbonoProveedor`), pero en streaming con doc.pipe(res) (CLAUDE.md §11).
const getTirillaAbonoCliente = async (req, res) => {
    const { id } = req.params;
    try {
        // Se busca primero como abono puntual y después como lote: son dos columnas
        // distintas de la misma tabla, así que una sola consulta con OR alcanza.
        const abonos = await AbonoClienteCreditos.findAll({
            where: { [Op.or]: [{ idAbonoClienteCredito: id }, { loteAbonoGlobal: id }] },
            include: [
                { model: Clientes, as: 'cliente', attributes: ['razon_social', 'primer_nombre', 'primer_apellido', 'numero_doc'] },
                { model: CajasYBancos, as: 'cuenta', attributes: ['nombreCajaBanco', 'tipo'] }
            ],
            order: [['createdAt', 'ASC']]
        });
        if (!abonos.length) return res.status(404).json({ success: false, mensaje: 'Abono no encontrado.' });

        // Los números de factura no están en ABONO_CLIENTE_CREDITOS: se resuelven en una
        // sola consulta por todos los ids, no una por fila (CLAUDE.md §7).
        const facturas = await FacturaClientes.findAll({
            where: { idFacturaCliente: { [Op.in]: abonos.map(a => a.idFacturaCliente) } },
            attributes: ['idFacturaCliente', 'prefijo', 'numeroFactura'],
            raw: true
        });
        const nroPorFactura = Object.fromEntries(
            facturas.map(f => [f.idFacturaCliente, `${f.prefijo || ''}${f.numeroFactura}`])
        );

        const primero  = abonos[0];
        const cliente  = primero.cliente;
        const regimen  = await RegimenFacturacion.findOne();
        const esGlobal = !!primero.loteAbonoGlobal;
        const total    = abonos.reduce((acc, a) => acc + parseFloat(a.valorAbono), 0);

        const nombreCliente = (cliente?.razon_social?.trim())
            || [cliente?.primer_nombre, cliente?.primer_apellido].filter(Boolean).join(' ').trim()
            || 'Cliente';

        // Alto ajustado al contenido: el rollo es continuo y cada punto de más es papel.
        const alto = 300 + abonos.length * 12 + (cliente?.numero_doc ? 11 : 0) + (primero.nombreEmpleado ? 11 : 0);
        const { doc, CW, MARGEN, hr, hrDot, rowKV, centrado, cabecera, pieFirma } = crearTirilla({ alto });

        // Cabeceras antes del pipe: una vez que empieza a fluir el PDF ya no se pueden
        // mandar, y un error posterior no podría convertirse en un 500 con JSON.
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="abono-${esGlobal ? 'global' : (nroPorFactura[primero.idFacturaCliente] || id)}.pdf"`);
        doc.pipe(res);

        cabecera({
            regimen,
            titulo: esGlobal ? 'COMPROBANTE DE ABONO GLOBAL' : 'COMPROBANTE DE ABONO',
            fecha: primero.createdAt
        });

        rowKV('Cliente:', nombreCliente);
        if (cliente?.numero_doc) rowKV('Documento:', cliente.numero_doc);
        rowKV('Referencia:', primero.nroReferencia || '—');
        rowKV('Recibido en:', primero.cuenta?.nombreCajaBanco || primero.metodoPago);
        rowKV('Forma de pago:', primero.metodoPago);
        if (primero.nombreEmpleado) rowKV('Atendió:', primero.nombreEmpleado);
        doc.moveDown(0.2); hr();

        centrado(esGlobal ? 'FACTURAS ABONADAS' : 'DETALLE', { size: 7, negrita: true });
        doc.moveDown(0.3);

        const cFac = CW * 0.34, cAbo = CW * 0.33, cSal = CW * 0.33;
        const yTh = doc.y;
        doc.font('Helvetica-Bold').fontSize(6)
           .text('Factura', MARGEN, yTh, { width: cFac })
           .text('Abono',   MARGEN + cFac, yTh, { width: cAbo, align: 'right' })
           .text('Saldo',   MARGEN + cFac + cAbo, yTh, { width: cSal, align: 'right' });
        doc.y = yTh + 9;
        hrDot();

        abonos.forEach(a => {
            const y = doc.y;
            doc.font('Helvetica').fontSize(6)
               .text(nroPorFactura[a.idFacturaCliente] || '—', MARGEN, y, { width: cFac })
               .text(fmtCOP(parseFloat(a.valorAbono)),    MARGEN + cFac, y, { width: cAbo, align: 'right' })
               .text(fmtCOP(parseFloat(a.valorPorPagar)), MARGEN + cFac + cAbo, y, { width: cSal, align: 'right' });
            doc.y = y + 11;
        });

        doc.moveDown(0.2); hrDot();
        rowKV('TOTAL ABONADO:', fmtCOP(total), true);
        doc.moveDown(0.4); hr();
        pieFirma();

        doc.end();
    } catch (error) {
        console.error('getTirillaAbonoCliente:', error);
        // Si el pipe ya arrancó, la respuesta va a medio camino: no se puede mandar JSON.
        if (res.headersSent) return res.end();
        return res.status(500).json({ success: false, mensaje: 'Error al generar el comprobante.' });
    }
};

// ─── ABONO GLOBAL (repartido entre varias facturas) ──────────────────────────
// Reparte un solo pago entre las facturas de crédito abiertas del cliente, de más antigua
// a más nueva (FIFO por fechaEmision) — la más vieja se completa primero; si el abono no
// alcanza para todas, la siguiente factura en la fila queda con abono parcial. No admite
// sobregiro: el valor no puede superar la deuda total del cliente (sin saldo a favor en
// esta primera versión).
const abonoGlobalCliente = async (req, res) => {
    const { idCliente } = req.params;
    const subidos = [];

    // Mismos parámetros que el abono a una factura puntual y que el ingreso manual a una
    // cuenta: los tres pasan por el mismo validador.
    const { error, datos } = await _validarDatosAbono(req);
    if (error) return res.status(error.code).json({ success: false, mensaje: error.mensaje });
    const { valorAbono: valorTotal, idCajaBanco, metodoPago, nroReferencia, fecha } = datos;

    try {
        if (!(await tienePermisoCredito(req.usuario)))
            return res.status(403).json({ success: false, mensaje: 'Sin autorización para registrar abonos.' });

        const empleado = req.empleadoVerificado;
        const loteAbonoGlobal = uuidV7();

        const { docs, subidos: keysSubidas } = await subirComprobantes({
            archivos:      req.files?.comprobantes || [],
            idPropietario: loteAbonoGlobal,
            pertenece:     'transacciones_bancarias',
            prefijo:       'abono'
        });
        subidos.push(...keysSubidas);

        const cliente = await Clientes.findByPk(idCliente, { raw: true });
        const linea = {
            valor: valorTotal, metodoPago, idEntidad: null, idCajaBanco, fecha, nroReferencia,
            descripcion: _descripcionAbono({ nroFactura: null, cliente })
        };

        // El SELECT ... FOR UPDATE va DENTRO de la transacción: dos abonos globales casi
        // simultáneos sobre el mismo cliente serializan acá (el segundo espera a que el
        // primero confirme) en vez de que los dos lean el mismo saldo viejo y MySQL termine
        // matando una transacción con un interbloqueo — ver helpers/abonosCredito.js
        // `bloquearFacturasCreditoCliente`. Reemplaza a `_facturasCreditoCliente` acá
        // porque esa lee sin lock (sigue siendo la correcta para las pantallas de solo
        // lectura, dashboardClienteCredito/generarInformeCreditoPDF).
        const t = await db.transaction();
        let resumen, deudaTotal, idMovimientoCuenta = null;
        try {
            const facturas = (await bloquearFacturasCreditoCliente({ idCliente, transaction: t }))
                .filter(f => f.deudaActual > 0);
            deudaTotal = round2(facturas.reduce((s, f) => s + f.deudaActual, 0));

            if (!facturas.length) {
                await t.rollback();
                return res.status(409).json({ success: false, mensaje: 'Este cliente no tiene facturas de crédito pendientes.' });
            }
            if (valorTotal > deudaTotal) {
                await t.rollback();
                return res.status(400).json({ success: false, mensaje: `El abono no puede superar la deuda total del cliente (${pesos(deudaTotal)}).` });
            }

            let movimientosCreados;
            ({ resumen, movimientosCreados } = await aplicarAbonoFIFO({
                lineas: [linea], facturas, loteAbonoGlobal,
                empleado, idUsuario: req.usuario?.idUsuario || null, transaction: t
            }));
            idMovimientoCuenta = movimientosCreados[0]?.idMovimiento || null;

            // El comprobante es del pago, no de una factura puntual: cuelga del lote, que
            // es lo que agrupa las filas que ese pago creó en varias facturas.
            if (docs.length) await Documentacion.bulkCreate(docs, { transaction: t });

            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        return res.json({
            success: true,
            mensaje: `Abono repartido entre ${resumen.length} factura${resumen.length !== 1 ? 's' : ''}.`,
            loteAbonoGlobal,
            idMovimientoCuenta,
            facturas: resumen,
            adjuntos: docs.map(d => ({ nombreDocumento: d.nombreDocumento, formato: d.formato, url: urlComprobante(d.keyName) }))
        });
    } catch (e) {
        await borrarComprobantes(subidos);
        if (e.publico) return res.status(422).json({ success: false, mensaje: e.message });
        console.error('abonoGlobalCliente:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al registrar el abono global.' });
    }
};

export {
    abonarFactura,
    getTirillaAbonoCliente,
    abonoGlobalCliente
};
