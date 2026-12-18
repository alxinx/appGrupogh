// Abonos a crédito recibidos en la tienda y su comprobante.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Clientes, Entidades } from '../../models/index.js';
import PDFDocument from 'pdfkit';
import db from '../../config/bd.js';
import { LOGO_ARCHIVO as LOGO_PATH } from '../../config/marca.js';
import { randomUUID } from 'crypto';
import { aplicarAbonoFIFO, bloquearFacturasCreditoCliente, METODOS_ABONO, METODOS_ABONO_CON_ENTIDAD } from '../../helpers/abonosCredito.js';
import { round2 as _round2, miles } from '../../helpers/formatMoney.js';
import { filaColumnas } from '../../helpers/tirilla.js';
import { buscarCajaAbierta, liberarCuadreSiVencio } from '../../helpers/cajaTienda.js';

// ─── ABONO GLOBAL DE CRÉDITO (TIENDA) ─────────────────────────────────────────
// Reparte VARIAS líneas de pago (una factura de crédito puede pagarse con más de una
// transferencia, y el operador no debería tener que repetir "Abono Global" una vez por
// cada una) entre las facturas de crédito pendientes de este cliente EN ESTA TIENDA
// únicamente — mismo criterio FIFO (más antigua primero, y dentro de una misma factura,
// las líneas de pago se aplican en el orden en que las mandó el operador) que el "abono
// global" de administración (controller/admin/abonosClientesController.js `abonoGlobalCliente`, que solo
// admite una línea), pero acotado por idPuntoDeVenta: un vendedor no debe poder mover el
// saldo de una factura de otra sede que ni siquiera puede ver en esta página.
//
// Mismo set de métodos que pagar una factura en el POS, menos 'Credito En Tienda'
// (financiar con el propio cupo no aplica a pagar una deuda ya existente) — 'Entidad
// Crediticia' sí aplica: el cliente puede cancelar su deuda financiándose con un tercero
// (Addi, Sistecrédito) que le paga a la tienda directamente. Salvo Efectivo, cada línea
// trae su propia entidad (banco/billetera/tarjeta/financiera), igual que en el POS —así
// dos transferencias del mismo cliente a bancos distintos quedan cada una con su banco real
// en la bitácora, no agrupadas bajo un "Banco" genérico.
const abonoGlobalClienteStore = async (req, res) => {
    const { idCliente } = req.params;
    const idPuntoDeVenta = req.idPuntoDeVenta;
    const pagosBody = Array.isArray(req.body?.pagos) ? req.body.pagos : [];

    if (!idPuntoDeVenta)
        return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });
    if (!pagosBody.length)
        return res.status(400).json({ success: false, mensaje: 'Agrega al menos un método de pago.' });

    // Mismo candado que procesarFactura: mientras se cuadra la caja del turno, esta tienda
    // no registra dinero nuevo por ningún canal — un abono que entrara a mitad del conteo
    // se le anotaría al operador como descuadre aunque la plata sí esté en el cajón.
    const cajaAbierta = await buscarCajaAbierta(idPuntoDeVenta);
    if (cajaAbierta?.estado === 'auditoria' && !(await liberarCuadreSiVencio(idPuntoDeVenta, cajaAbierta)))
        return res.status(409).json({
            success: false,
            cajaEnCuadre: true,
            mensaje: 'La caja está en proceso de cierre. No se pueden registrar abonos hasta que termine el cuadre.'
        });

    // Whitelist explícita por línea (CLAUDE.md §12) — nunca se pasa el body tal cual.
    const lineas = [];
    for (const p of pagosBody) {
        const valor = parseFloat(p?.valor);
        const metodoPago = p?.metodoPago;
        const idEntidad = p?.idEntidad ? parseInt(p.idEntidad) : null;
        const nroReferencia = typeof p?.nroReferencia === 'string' ? p.nroReferencia.trim() || null : null;

        if (!Number.isFinite(valor) || valor <= 0)
            return res.status(400).json({ success: false, mensaje: 'Cada línea de pago debe tener un valor mayor a 0.' });
        if (!METODOS_ABONO.includes(metodoPago))
            return res.status(400).json({ success: false, mensaje: 'Método de pago inválido.' });
        if (METODOS_ABONO_CON_ENTIDAD.includes(metodoPago) && !idEntidad)
            return res.status(400).json({ success: false, mensaje: `Selecciona la entidad para el método ${metodoPago}.` });
        // La referencia es lo único que permite conciliar una consignación/transferencia
        // contra el extracto bancario después — Efectivo no tiene con qué conciliar, así
        // que es el único método exento. Validado también en el modal, pero un dato
        // financiero no se confía solo a la validación del cliente.
        if (metodoPago !== 'Efectivo' && !nroReferencia)
            return res.status(400).json({ success: false, mensaje: `Falta la referencia del pago por ${metodoPago}.` });

        lineas.push({ valor, metodoPago, idEntidad, nroReferencia });
    }

    try {
        const idsEntidad = [...new Set(lineas.filter(l => l.idEntidad).map(l => l.idEntidad))];
        if (idsEntidad.length) {
            const entidades = await Entidades.findAll({ where: { idEntidad: idsEntidad }, raw: true });
            const porId = new Map(entidades.map(e => [e.idEntidad, e]));
            for (const l of lineas) {
                if (!l.idEntidad) continue;
                const ent = porId.get(l.idEntidad);
                if (!ent || ent.tipoEntidad !== l.metodoPago)
                    return res.status(400).json({ success: false, mensaje: 'Entidad inválida para el método seleccionado.' });
            }
        }

        const valorTotal = _round2(lineas.reduce((s, l) => s + l.valor, 0));
        const empleado = req.empleadoVerificado;
        const loteAbonoGlobal = randomUUID();

        // El SELECT ... FOR UPDATE va DENTRO de la transacción, antes de calcular nada: dos
        // abonos casi simultáneos sobre el mismo cliente serializan acá — el segundo espera
        // a que el primero confirme y recién ahí lee el saldo real, en vez de que los dos
        // lean la misma foto vieja y terminen en un interbloqueo de MySQL (comprobado en
        // simulación: sin este lock, uno de los dos abonos fallaba con un 500 genérico).
        const t = await db.transaction();
        let resumen, deudaTotal;
        try {
            const facturas = (await bloquearFacturasCreditoCliente({ idCliente, idPuntoDeVenta, transaction: t }))
                .filter(f => f.deudaActual > 0);
            deudaTotal = _round2(facturas.reduce((s, f) => s + f.deudaActual, 0));

            if (!facturas.length) {
                await t.rollback();
                return res.status(409).json({ success: false, mensaje: 'Este cliente no tiene facturas de crédito pendientes en esta tienda.' });
            }
            if (valorTotal > deudaTotal) {
                await t.rollback();
                return res.status(400).json({ success: false, mensaje: `El total de las líneas de pago no puede superar la deuda total en esta tienda (${miles(deudaTotal)}).` });
            }

            ({ resumen } = await aplicarAbonoFIFO({
                lineas, facturas, loteAbonoGlobal,
                empleado, idUsuario: req.usuario?.idUsuario || null, transaction: t
            }));
            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        return res.json({
            success: true,
            mensaje: `Abono de ${miles(valorTotal)} repartido entre ${resumen.length} factura${resumen.length !== 1 ? 's' : ''}.`,
            loteAbonoGlobal, deudaTotal, valorTotal, facturas: resumen
        });
    } catch (e) {
        console.error('abonoGlobalClienteStore:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al registrar el abono.' });
    }
};

// ─── VOUCHER DE ABONO GLOBAL (PDF) ────────────────────────────────────────────
// Comprobante del abono en sí (no de una factura puntual): total abonado, deuda antes/
// después, cómo se pagó, y qué facturas quedaron tocadas — es el "recibo" que certifica la
// operación completa cuando repartió un solo pago entre varias facturas. Acotado a
// idPuntoDeVenta igual que el abono que lo generó: no expone lotes de otra tienda.
const getVoucherAbonoPDF = async (req, res) => {
    const { idCliente, loteAbonoGlobal } = req.params;
    const idPuntoDeVenta = req.idPuntoDeVenta;
    try {
        if (!idPuntoDeVenta) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });

        const cliente = await Clientes.findByPk(idCliente, { raw: true });
        if (!cliente) return res.status(404).json({ success: false, mensaje: 'Cliente no encontrado.' });

        // MAX(valorPorPagar + valorAbono) / MIN(valorPorPagar) da el saldo antes/después de
        // la factura dentro de este lote sin depender del orden exacto de inserción: el
        // saldo por pagar de una factura solo baja mientras se le aplican abonos, así que su
        // punto más alto es el "antes" y el más bajo el "después", venga en el orden que
        // venga (útil cuando una misma factura recibe más de una línea del mismo lote).
        const facturasRows = await db.query(`
            SELECT a.idFacturaCliente, fc.prefijo, fc.numeroFactura,
                   SUM(a.valorAbono) AS abonado,
                   MAX(a.valorPorPagar + a.valorAbono) AS deudaAnterior,
                   MIN(a.valorPorPagar) AS deudaActual
            FROM ABONO_CLIENTE_CREDITOS a
            INNER JOIN FACTURA_CLIENTES fc ON fc.idFacturaCliente = a.idFacturaCliente
            WHERE a.loteAbonoGlobal = :loteAbonoGlobal AND a.idCliente = :idCliente AND fc.idPuntoDeVenta = :idPuntoDeVenta
            GROUP BY a.idFacturaCliente
            ORDER BY fc.fechaEmision ASC
        `, { replacements: { loteAbonoGlobal, idCliente, idPuntoDeVenta }, type: db.QueryTypes.SELECT });

        if (!facturasRows.length) return res.status(404).json({ success: false, mensaje: 'Abono no encontrado.' });

        // Reagrupa por (método, entidad, referencia): una misma transferencia puede haber
        // quedado partida en dos filas del ledger si alcanzó para más de una factura — acá
        // se reconstruye como la única línea de pago que el operador realmente ingresó.
        const lineasPago = await db.query(`
            SELECT a.metodoPago, e.nombreEntidad, a.nroReferencia, SUM(a.valorAbono) AS valor
            FROM ABONO_CLIENTE_CREDITOS a
            INNER JOIN FACTURA_CLIENTES fc ON fc.idFacturaCliente = a.idFacturaCliente
            LEFT JOIN ENTIDADES e ON e.idEntidad = a.idEntidad
            WHERE a.loteAbonoGlobal = :loteAbonoGlobal AND a.idCliente = :idCliente AND fc.idPuntoDeVenta = :idPuntoDeVenta
            GROUP BY a.metodoPago, a.idEntidad, a.nroReferencia
        `, { replacements: { loteAbonoGlobal, idCliente, idPuntoDeVenta }, type: db.QueryTypes.SELECT });

        const [metaRows] = [await db.query(`
            SELECT nombreEmpleado, createdAt
            FROM ABONO_CLIENTE_CREDITOS
            WHERE loteAbonoGlobal = :loteAbonoGlobal
            ORDER BY createdAt ASC LIMIT 1
        `, { replacements: { loteAbonoGlobal }, type: db.QueryTypes.SELECT })];
        const nombreEmpleado = metaRows[0]?.nombreEmpleado || 'N/A';
        const fechaAbono = metaRows[0]?.createdAt ? new Date(metaRows[0].createdAt) : new Date();

        const puntoDeVenta = await PuntosDeVenta.findByPk(idPuntoDeVenta, { raw: true });

        const nombreCliente = cliente.tipo_persona === 'J'
            ? (cliente.razon_social || '')
            : [cliente.primer_nombre, cliente.segundo_nombre, cliente.primer_apellido, cliente.segundo_apellido].filter(Boolean).join(' ');
        const docCliente = `${cliente.tipoDocumento || 'CC'} ${cliente.numero_doc || ''}`.trim();

        const totalAbonado      = _round2(facturasRows.reduce((s, f) => s + parseFloat(f.abonado), 0));
        const deudaAnteriorTotal = _round2(facturasRows.reduce((s, f) => s + parseFloat(f.deudaAnterior), 0));
        const deudaActualTotal   = _round2(facturasRows.reduce((s, f) => s + parseFloat(f.deudaActual), 0));

        // ── PDF (mismo formato angosto que la tirilla) ──────────────────────────────
        const W = 227, MARGIN = 8, CW = W - MARGIN * 2, LOGO_SIZE = 60;
        const estH = 230 + LOGO_SIZE + facturasRows.length * 20 + lineasPago.length * 16;
        const doc = new PDFDocument({ size: [W, estH], margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN }, autoFirstPage: true });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        const pdfEnd = new Promise(r => doc.on('end', r));

        const row = (cols, startY) => filaColumnas(doc, cols, startY);
        const hr = () => { doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + CW, doc.y).strokeColor('#888').lineWidth(0.5).stroke(); doc.moveDown(0.3); };

        const logoX = MARGIN + (CW - LOGO_SIZE) / 2;
        doc.image(LOGO_PATH, logoX, MARGIN, { width: LOGO_SIZE, height: LOGO_SIZE });
        doc.y = MARGIN + LOGO_SIZE + 4;

        doc.font('Helvetica-Bold').fontSize(9).text(puntoDeVenta?.nombreComercial || '', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.font('Helvetica').fontSize(7);
        if (puntoDeVenta?.direccionPrincipal) doc.text(puntoDeVenta.direccionPrincipal, MARGIN, doc.y, { width: CW, align: 'center' });

        doc.moveDown(0.3); hr();

        doc.font('Helvetica-Bold').fontSize(10).fillColor('#047857')
           .text('COMPROBANTE DE ABONO', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.fillColor('#000');
        doc.font('Helvetica').fontSize(7)
           .text(`Fecha: ${fechaAbono.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' })}, ${fechaAbono.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`, MARGIN, doc.y, { width: CW });
        doc.text(`Recibido por: ${nombreEmpleado}`, MARGIN, doc.y, { width: CW });

        doc.moveDown(0.3); hr();

        doc.font('Helvetica-Bold').fontSize(7).text(`Cliente: ${nombreCliente || 'N/A'}`, MARGIN, doc.y, { width: CW });
        doc.font('Helvetica').fontSize(7).text(`Doc: ${docCliente}`, MARGIN, doc.y, { width: CW });

        doc.moveDown(0.3); hr();

        const totRow = (label, valor, bold = false, color) => {
            const tY = doc.y;
            doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 8 : 7).fillColor(color || '#000');
            doc.text(label, MARGIN, tY, { width: CW * 0.6 });
            doc.text(`$${miles(valor)}`, MARGIN + CW * 0.6, tY, { width: CW * 0.4, align: 'right' });
            doc.fillColor('#000');
            doc.y = Math.max(doc.y, tY + (bold ? 11 : 9));
            doc.moveDown(0.1);
        };
        totRow('Deuda anterior:', deudaAnteriorTotal);
        totRow('Total abonado:', totalAbonado, true, '#047857');
        totRow('Deuda actual:', deudaActualTotal, true, deudaActualTotal > 0 ? '#BE185D' : '#047857');

        hr();

        doc.font('Helvetica-Bold').fontSize(7).text('MÉTODOS DE PAGO', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.2);
        const p1 = CW * 0.38, p2 = CW * 0.32, p3 = CW * 0.30;
        row([
            { txt: 'Método',     x: MARGIN,        w: p1, bold: true },
            { txt: 'Referencia', x: MARGIN + p1,    w: p2, bold: true },
            { txt: 'Valor',      x: MARGIN + p1+p2, w: p3, bold: true, align: 'right' }
        ], doc.y);
        for (const l of lineasPago) {
            const nomEntidad = l.metodoPago === 'Efectivo' ? 'Efectivo' : (l.nombreEntidad || l.metodoPago);
            row([
                { txt: nomEntidad,          x: MARGIN,        w: p1 },
                { txt: l.nroReferencia || '-', x: MARGIN + p1, w: p2 },
                { txt: `$${miles(parseFloat(l.valor))}`, x: MARGIN + p1+p2, w: p3, align: 'right' }
            ], doc.y);
        }

        hr();

        doc.font('Helvetica-Bold').fontSize(7).text('FACTURAS AFECTADAS', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.2);
        const f1 = CW * 0.22, f2 = CW * 0.26, f3 = CW * 0.26, f4 = CW * 0.26;
        row([
            { txt: 'Factura', x: MARGIN,           w: f1, bold: true },
            { txt: 'Antes',   x: MARGIN + f1,       w: f2, bold: true, align: 'right' },
            { txt: 'Abonado', x: MARGIN + f1+f2,    w: f3, bold: true, align: 'right' },
            { txt: 'Ahora',   x: MARGIN + f1+f2+f3, w: f4, bold: true, align: 'right' }
        ], doc.y);
        for (const f of facturasRows) {
            const deudaActual = parseFloat(f.deudaActual);
            row([
                { txt: `${f.prefijo || ''}${f.numeroFactura}`,        x: MARGIN,           w: f1 },
                { txt: `$${miles(parseFloat(f.deudaAnterior))}`,     x: MARGIN + f1,       w: f2, align: 'right' },
                { txt: `$${miles(parseFloat(f.abonado))}`,           x: MARGIN + f1+f2,    w: f3, align: 'right' },
                { txt: deudaActual > 0 ? `$${miles(deudaActual)}` : 'PAZ Y SALVO', x: MARGIN + f1+f2+f3, w: f4, align: 'right', bold: deudaActual <= 0 }
            ], doc.y);
        }

        hr();

        if (puntoDeVenta?.footerBill) {
            doc.font('Helvetica').fontSize(6.5).text(puntoDeVenta.footerBill, MARGIN, doc.y, { width: CW, align: 'center' });
        }

        doc.end();
        await pdfEnd;

        const buf = Buffer.concat(chunks);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="abono-${loteAbonoGlobal}.pdf"`);
        res.setHeader('Content-Length', buf.length);
        return res.send(buf);
    } catch (e) {
        console.error('getVoucherAbonoPDF:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al generar el voucher.' });
    }
};

export {
    abonoGlobalClienteStore,
    getVoucherAbonoPDF
};
