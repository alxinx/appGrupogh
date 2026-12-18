// La tirilla (PDF de 80 mm) de una factura del POS.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Productos, Empleados, Clientes, ClientesUbicacion, Municipios, Entidades, FacturaClientes, DetallesFactura, DetallesPagosFactura, RegimenFacturacion, PedidosWeb, PagosPedidoWeb, AbonoClienteCreditos } from '../../models/index.js';
import PDFDocument from 'pdfkit';
import { LOGO_ARCHIVO as LOGO_PATH } from '../../config/marca.js';
import { resolverPagoWebParaFactura } from '../../helpers/pagoWeb.js';
import { financiadoPorFactura } from '../../helpers/abonosCredito.js';
import { miles } from '../../helpers/formatMoney.js';
import { filaColumnas } from '../../helpers/tirilla.js';

// ─── TIRILLA PDF ──────────────────────────────────────────────────────────────
const getTirillaPDF = async (req, res) => {
    const { id } = req.params;
    try {
        const factura = await FacturaClientes.findOne({
            where:   { idFacturaCliente: id },
            include: [
                { model: Clientes,           as: 'cliente' },
                { model: RegimenFacturacion, as: 'regimen' },
                { model: PuntosDeVenta,      as: 'puntoDeVenta' },
                { model: Empleados,          as: 'vendedor', attributes: ['PrimerNombre', 'PrimerApellido'] },
                {
                    model:   DetallesFactura, as: 'detalles',
                    include: [{ model: Productos, as: 'producto', attributes: ['nombreProducto'] }]
                }
            ]
        });
        if (!factura) return res.status(404).json({ success: false, mensaje: 'Factura no encontrada.' });

        const pagosFactura = await DetallesPagosFactura.findAll({
            where:   { idFacturaCliente: id },
            include: [{ model: Entidades, as: 'entidad', attributes: ['nombreEntidad'] }]
        });

        // Si esta factura salió de un pedido de la tienda web, la tirilla lo destaca: quien la
        // recibe (cliente o auditoría) tiene que poder distinguirla de una venta de mostrador y
        // rastrearla hasta la transacción de la pasarela.
        const pedidoWeb = await PedidosWeb.findOne({
            where: { idFacturaCliente: id },
            include: [{ model: PagosPedidoWeb, as: 'pagos', required: false }]
        });
        const pagoWebTirilla = pedidoWeb ? await resolverPagoWebParaFactura(pedidoWeb) : null;

        const municipio = factura.puntoDeVenta?.ciudad
            ? await Municipios.findOne({ where: { id: factura.puntoDeVenta.ciudad }, attributes: ['nombre'], raw: true })
            : null;

        let clienteUbicacion = null;
        if (factura.idCliente !== '0') {
            clienteUbicacion = await ClientesUbicacion.findOne({
                where: { idCliente: factura.idCliente },
                order: [['createdAt', 'DESC']],
                raw: true
            });
        }

        // Historial de abonos de ESTA factura — la tirilla de una factura a crédito no solo
        // certifica la venta, también sirve de comprobante de a cuánto quedó el saldo cada
        // vez que se reimprime (ej. después de un "Abono Global" desde store/clientes/:id).
        const abonosFactura = factura.credito
            ? await AbonoClienteCreditos.findAll({
                where: { idFacturaCliente: id },
                include: [{ model: Entidades, as: 'entidad', attributes: ['nombreEntidad'], required: false }],
                order: [['createdAt', 'ASC']]
            })
            : [];

        // ── PDF ───────────────────────────────────────────────────────────────
        const W      = 227;
        const MARGIN = 8;
        const CW     = W - MARGIN * 2;
        const LOGO_SIZE = 60;
        // +55 cuando lleva el sello VENTA WEB, +34 cuando lleva el sello EN CRÉDITO, +30 del
        // título/saldo o sello "PAZ Y SALVO" del bloque de abonos, más 16 por cada abono
        // listado, para que no se corten esos recuadros al final de la tirilla.
        const estH   = 350 + factura.detalles.length * 24 + pagosFactura.length * 18 + 100 + LOGO_SIZE + 10
                     + (pedidoWeb ? 55 : 0) + (factura.credito ? 34 + 40 + abonosFactura.length * 20 : 0);

        const doc    = new PDFDocument({ size: [W, estH], margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN }, autoFirstPage: true });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        const pdfEnd = new Promise(r => doc.on('end', r));

        const reg = factura.regimen;
        const pdv = factura.puntoDeVenta;
        const cli = factura.cliente;

        const row = (cols, startY) => filaColumnas(doc, cols, startY);
        const hr = () => { doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + CW, doc.y).strokeColor('#888').lineWidth(0.5).stroke(); doc.moveDown(0.3); };

        // CABECERA — logo centrado
        const logoX = MARGIN + (CW - LOGO_SIZE) / 2;
        doc.image(LOGO_PATH, logoX, MARGIN, { width: LOGO_SIZE, height: LOGO_SIZE });
        doc.y = MARGIN + LOGO_SIZE + 4;

        doc.font('Helvetica-Bold').fontSize(9).text(reg?.razonSocial || '', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.font('Helvetica').fontSize(7);
        if (reg?.taxId) doc.text(`NIT: ${reg.taxId}${reg.DV ? '-' + reg.DV : ''}`, MARGIN, doc.y, { width: CW, align: 'center' });
        if (pdv?.direccionPrincipal) doc.text(pdv.direccionPrincipal, MARGIN, doc.y, { width: CW, align: 'center' });
        if (municipio?.nombre) doc.text(municipio.nombre, MARGIN, doc.y, { width: CW, align: 'center' });
        if (reg?.responsabilidades) doc.text(reg.responsabilidades, MARGIN, doc.y, { width: CW, align: 'center' });
        if (reg?.resolucionFacturacion) doc.text(`Resolución de facturación Nro. ${reg.resolucionFacturacion} desde el ${reg.nroInicio} hasta el ${reg.nroFin}`, MARGIN, doc.y, { width: CW, align: 'center' });

        doc.moveDown(0.3); hr();

        // Número y fecha de factura
        doc.font('Helvetica-Bold').fontSize(8)
           .text(`Factura No: ${factura.prefijo || ''}${factura.numeroFactura}`, MARGIN, doc.y, { width: CW });
        doc.font('Helvetica').fontSize(7)
           .text(`Fecha: ${factura.fechaEmision}  Hora: ${factura.horaEmision || ''}`, MARGIN, doc.y, { width: CW });
        const nomVendedor = factura.vendedor
            ? `${factura.vendedor.PrimerNombre} ${factura.vendedor.PrimerApellido}`.trim()
            : 'N/A';
        doc.text(`Vendedor: ${nomVendedor}`, MARGIN, doc.y, { width: CW });

        // ── Sello VENTA WEB ───────────────────────────────────────────────────
        if (pedidoWeb) {
            doc.moveDown(0.4);

            const tieneTx = !!(pagoWebTirilla?.idTransaccion);
            const altoCaja = tieneTx ? 46 : 34;
            const yCaja = doc.y;

            doc.save();
            doc.lineWidth(1.2).rect(MARGIN, yCaja, CW, altoCaja).stroke('#000');

            doc.font('Helvetica-Bold').fontSize(13)
               .text('VENTA WEB', MARGIN, yCaja + 5, { width: CW, align: 'center', lineBreak: false });

            doc.font('Helvetica-Bold').fontSize(7)
               .text(`Pedido ${pedidoWeb.numeroPedido}`, MARGIN, yCaja + 21, { width: CW, align: 'center', lineBreak: false });

            if (tieneTx) {
                doc.font('Helvetica').fontSize(6)
                   .text(`Transacción ${pagoWebTirilla.idTransaccion}`, MARGIN + 2, yCaja + 31, { width: CW - 4, align: 'center', lineBreak: false });
            }
            doc.restore();

            doc.y = yCaja + altoCaja + 4;
        }

        // ── Sello EN CRÉDITO ────────────────────────────────────────────────────
        // Factura pagada (del todo o en parte) con el cupo de crédito que la tienda le da
        // al cliente — hoy no entró toda la plata, se cobra después con un abono. Tiene
        // que saltar a la vista en la tirilla física, no solo quedar en el sistema.
        if (factura.credito) {
            doc.moveDown(0.4);

            const altoCredito = 30;
            const yCredito = doc.y;

            doc.save();
            doc.lineWidth(1.4).rect(MARGIN, yCredito, CW, altoCredito).stroke('#BE185D');

            doc.font('Helvetica-Bold').fontSize(14).fillColor('#BE185D')
               .text('EN CRÉDITO', MARGIN, yCredito + 8, { width: CW, align: 'center', lineBreak: false });
            doc.restore();

            doc.y = yCredito + altoCredito + 4;
        }

        doc.moveDown(0.3); hr();

        // Cliente
        if (factura.idCliente === '0') {
            doc.font('Helvetica-Bold').fontSize(7).text('Cliente: Consumidor Final', MARGIN, doc.y, { width: CW });
        } else if (cli) {
            const nomCli = cli.tipo_persona === 'J'
                ? (cli.razon_social || '')
                : [cli.primer_nombre, cli.segundo_nombre, cli.primer_apellido, cli.segundo_apellido].filter(Boolean).join(' ');
            const docCli = `${cli.tipoDocumento || ''} ${cli.numero_doc || ''}${cli.digito_verif ? '-' + cli.digito_verif : ''}`.trim();
            doc.font('Helvetica-Bold').fontSize(7).text(`Cliente: ${nomCli}`, MARGIN, doc.y, { width: CW });
            doc.font('Helvetica').fontSize(7).text(`Doc: ${docCli}`, MARGIN, doc.y, { width: CW });
            if (cli.telefono) doc.text(`Tel: ${cli.telefono}`, MARGIN, doc.y, { width: CW });
            if (cli.email)    doc.text(`Email: ${cli.email}`,  MARGIN, doc.y, { width: CW });
            if (clienteUbicacion) {
                const dir = [clienteUbicacion.direccion, clienteUbicacion.nombreMunicipio, clienteUbicacion.nombreDepartamento].filter(Boolean).join(', ');
                doc.text(`Dir: ${dir}`, MARGIN, doc.y, { width: CW });
            }
        }

        doc.moveDown(0.3); hr();

        // Tabla de productos — encabezado
        const c1 = CW * 0.42, c2 = CW * 0.11, c3 = CW * 0.23, c4 = CW * 0.24;
        row([
            { txt: 'Producto',  x: MARGIN,            w: c1, bold: true },
            { txt: 'Cant',      x: MARGIN + c1,        w: c2, bold: true, align: 'center' },
            { txt: 'V/U',       x: MARGIN + c1 + c2,   w: c3, bold: true, align: 'right' },
            { txt: 'Subtotal',  x: MARGIN + c1+c2+c3,  w: c4, bold: true, align: 'right' }
        ], doc.y);
        hr();

        // Se agrupan las líneas iguales al imprimir, no solo al facturar: las facturas
        // emitidas antes de que `procesarFactura` consolidara ya tienen sus filas
        // repetidas escritas —una venta de cuatro packs iguales dejó dieciséis— y esas
        // también tienen que poder reimprimirse legibles.
        //
        // Agrupa por producto Y precio unitario: la misma prenda puede ir a mayorista en
        // una línea y a detal en otra, y juntarlas mostraría un precio que no se cobró.
        // Solo cambia cómo se ve; los valores se suman, no se recalculan, así que el
        // total impreso sigue siendo el de la factura.
        const detallesAgrupados = [...factura.detalles.reduce((mapa, det) => {
            const vu    = parseFloat(det.valorUnidad);
            const clave = `${det.idProducto}|${vu}`;
            const previa = mapa.get(clave);
            if (previa) {
                previa.cantidad += parseInt(det.cantidad);
                previa.total    += parseFloat(det.total);
            } else {
                mapa.set(clave, {
                    nombre:   det.producto?.nombreProducto || det.idProducto,
                    cantidad: parseInt(det.cantidad),
                    vu,
                    total:    parseFloat(det.total)
                });
            }
            return mapa;
        }, new Map()).values()];

        for (const det of detallesAgrupados) {
            const nombre = det.nombre;
            const vu     = det.vu;
            const vtotal = det.total;
            row([
                { txt: nombre,         x: MARGIN,            w: c1 },
                { txt: String(det.cantidad), x: MARGIN + c1, w: c2, align: 'center' },
                { txt: `$${miles(vu)}`,    x: MARGIN + c1 + c2,  w: c3, align: 'right' },
                { txt: `$${miles(vtotal)}`, x: MARGIN+c1+c2+c3, w: c4, align: 'right' }
            ], doc.y);
        }

        hr();

        // Totales
        const totRow = (label, valor, bold = false) => {
            const tY = doc.y;
            doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 7.5 : 7);
            doc.text(label, MARGIN, tY, { width: CW * 0.65 });
            doc.text(`$${miles(valor)}`, MARGIN + CW * 0.65, tY, { width: CW * 0.35, align: 'right' });
            doc.y = Math.max(doc.y, tY + (bold ? 10 : 9));
            doc.moveDown(0.1);
        };
        // Sin fila de "Descuento a mayorista": mostrar el subtotal bruto y el descuento
        // aparte confundía en la tirilla — el descuento podía coincidir en monto con el
        // total y parecía que aún faltaba aplicarlo. factura.subtotal es el bruto (precio
        // de detal, sin IVA) — acá se imprime la base gravable ya neta de descuento
        // (subtotal − descuentoMayorista), que es lo que realmente se cobró sin IVA:
        // Subtotal + Impuestos = Total, igual que en el resumen del POS (mixinsPos.pug).
        const subtotalNeto = parseFloat(factura.subtotal) - parseFloat(factura.descuentoMayorista);
        totRow('Subtotal:', subtotalNeto);
        totRow('Total Impuestos:', parseFloat(factura.totalImpuestos));
        doc.moveDown(0.1);
        totRow('TOTAL A PAGAR:', parseFloat(factura.total), true);

        hr();

        // Métodos de pago
        doc.font('Helvetica-Bold').fontSize(7).text('MÉTODOS DE PAGO', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.2);
        const p1 = CW * 0.38, p2 = CW * 0.32, p3 = CW * 0.30;
        row([
            { txt: 'Método',     x: MARGIN,      w: p1, bold: true },
            { txt: 'Referencia', x: MARGIN + p1, w: p2, bold: true },
            { txt: 'Valor',      x: MARGIN+p1+p2, w: p3, bold: true, align: 'right' }
        ], doc.y);
        for (const pago of pagosFactura) {
            const nomEntidad = pago.metodoPago === 'Efectivo' ? 'Efectivo' : (pago.entidad?.nombreEntidad || pago.metodoPago);
            row([
                { txt: nomEntidad,               x: MARGIN,       w: p1 },
                { txt: pago.nroReferencia || '-', x: MARGIN + p1,  w: p2 },
                { txt: `$${miles(parseFloat(pago.valor))}`, x: MARGIN+p1+p2, w: p3, align: 'right' }
            ], doc.y);
        }

        hr();

        // ── Abonos realizados (facturas a crédito) ────────────────────────────
        // Historial completo + saldo vigente, y el sello "PAZ Y SALVO" cuando ya no debe
        // nada — así una reimpresión de la tirilla siempre certifica el estado real de la
        // deuda, no solo el de la venta original.
        if (factura.credito) {
            doc.font('Helvetica-Bold').fontSize(7).text('ABONOS REALIZADOS', MARGIN, doc.y, { width: CW, align: 'center' });
            doc.moveDown(0.2);

            if (abonosFactura.length) {
                // Saldo más ancha y con letra más grande a propósito: es el dato que
                // alguien busca primero al mirar la tirilla de una factura a crédito.
                const a1 = CW * 0.24, a2 = CW * 0.26, a3 = CW * 0.20, a4 = CW * 0.30;
                row([
                    { txt: 'Fecha',    x: MARGIN,             w: a1, bold: true },
                    { txt: 'Método',   x: MARGIN + a1,        w: a2, bold: true },
                    { txt: 'Abonado',  x: MARGIN + a1+a2,     w: a3, bold: true, align: 'right' },
                    { txt: 'Saldo',    x: MARGIN + a1+a2+a3,  w: a4, bold: true, align: 'right' }
                ], doc.y);
                for (const ab of abonosFactura) {
                    const metodoTxt = ab.metodoPago === 'Efectivo' ? 'Efectivo' : (ab.entidad?.nombreEntidad || ab.metodoPago);
                    const fechaAb = new Date(ab.createdAt);
                    const fechaTxt = `${fechaAb.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${fechaAb.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`;
                    row([
                        { txt: fechaTxt,                                         x: MARGIN, w: a1, size: 6 },
                        { txt: metodoTxt,                                        x: MARGIN + a1,       w: a2 },
                        { txt: `$${miles(parseFloat(ab.valorAbono))}`,          x: MARGIN + a1+a2,    w: a3, align: 'right' },
                        { txt: `$${miles(parseFloat(ab.valorPorPagar))}`,       x: MARGIN + a1+a2+a3, w: a4, align: 'right', bold: true, size: 9 }
                    ], doc.y);
                }
            } else {
                doc.font('Helvetica').fontSize(6.5).text('Sin abonos registrados.', MARGIN, doc.y, { width: CW, align: 'center' });
            }
            doc.moveDown(0.3);

            // Sin abonos, la deuda de arranque es lo FINANCIADO, no el total: una venta a
            // crédito puede venir parcialmente pagada en el mismo momento (efectivo +
            // crédito), y eso que ya entregó el cliente no lo debe. La tirilla mostraba el
            // total completo aunque hubiera pagado la mitad en efectivo.
            const mapaFinanciado = await financiadoPorFactura([factura.idFacturaCliente]);
            const financiadoFactura = mapaFinanciado.has(factura.idFacturaCliente)
                ? mapaFinanciado.get(factura.idFacturaCliente)
                : parseFloat(factura.total);
            const saldoActual = abonosFactura.length
                ? parseFloat(abonosFactura[abonosFactura.length - 1].valorPorPagar)
                : financiadoFactura;

            if (factura.estado === 'liquidada' || saldoActual <= 0) {
                const altoPaz = 24;
                const yPaz = doc.y;
                doc.save();
                doc.lineWidth(1.4).rect(MARGIN, yPaz, CW, altoPaz).stroke('#047857');
                doc.font('Helvetica-Bold').fontSize(11).fillColor('#047857')
                   .text('FACTURA A PAZ Y SALVO', MARGIN, yPaz + 7, { width: CW, align: 'center', lineBreak: false });
                doc.restore();
                doc.y = yPaz + altoPaz + 4;
            } else {
                // Mismo tratamiento de recuadro que el sello "PAZ Y SALVO" — es el otro
                // desenlace posible de esta misma pregunta ("¿cuánto queda?"), así que pesa
                // igual de prominente en la tirilla.
                const altoSaldo = 30;
                const ySaldo = doc.y;
                doc.save();
                doc.lineWidth(1.4).rect(MARGIN, ySaldo, CW, altoSaldo).stroke('#BE185D');
                doc.font('Helvetica').fontSize(7).fillColor('#BE185D')
                   .text('Deuda Actual', MARGIN, ySaldo + 4, { width: CW, align: 'center', lineBreak: false });
                doc.font('Helvetica-Bold').fontSize(15)
                   .text(`$${miles(saldoActual)}`, MARGIN, ySaldo + 12, { width: CW, align: 'center', lineBreak: false });
                doc.restore();
                doc.y = ySaldo + altoSaldo + 4;
            }

            hr();
        }

        // Footer punto de venta
        if (pdv?.footerBill) {
            doc.font('Helvetica').fontSize(6.5).text(pdv.footerBill, MARGIN, doc.y, { width: CW, align: 'center' });
            doc.moveDown(0.4);
        }

        // Footer CODEDREAM
        const footerCD = process.env.FOOTER_CODEDREAM || '';
        if (footerCD) {
            doc.font('Helvetica').fontSize(6).text(footerCD, MARGIN, doc.y, { width: CW, align: 'center' });
        }

        doc.end();
        await pdfEnd;

        const buf = Buffer.concat(chunks);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="tirilla-${factura.prefijo || ''}${factura.numeroFactura}.pdf"`);
        res.setHeader('Content-Length', buf.length);
        return res.send(buf);

    } catch (error) {
        console.error('getTirillaPDF:', error);
        return res.status(500).json({ success: false, mensaje: 'Error al generar la tirilla.' });
    }
};

export {
    getTirillaPDF
};
