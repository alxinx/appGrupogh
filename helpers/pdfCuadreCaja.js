// El PDF del cuadre de caja: una sola copia para la tienda y el panel.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Empleados, Municipios, RegimenFacturacion, CajaTienda } from '../models/index.js';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { LOGO_ARCHIVO as LOGO_PATH, PORTAL_URL } from '../config/marca.js';
import { calcularTransaccionesCaja } from './cajaTienda.js';

// ── Helper reutilizable para generar el PDF de cuadre ────────────────────────
const generarPDFCuadre = async ({ caja, regimen, municipio, sums, txElectronicos, txCredito, txCreditoTienda, txEgresos }) => {
    const W = 227, MARGIN = 10, CW = W - MARGIN * 2;
    const estH = 720 + txElectronicos.length * 16 + txCredito.length * 16 + txCreditoTienda.length * 16 + txEgresos.length * 11;
    const doc = new PDFDocument({ size: [W, estH], margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN }, autoFirstPage: true });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    const pdfEnd = new Promise(r => doc.on('end', r));

    // URL de verificación pública del cierre (misma lógica que el QR de comprobante de traslados)
    const verificacionUrl = `${PORTAL_URL}/store/storebehivors/caja/${caja.idCajaTienda}/pdf`;
    const qrBuffer         = await QRCode.toBuffer(verificacionUrl, { type: 'png', width: 200, margin: 1 });

    const hr  = () => { doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + CW, doc.y).strokeColor('#888').lineWidth(0.3).stroke(); doc.moveDown(0.3); };
    const fmt = (n) => `$${Math.round(n).toLocaleString('es-CO')}`;
    const fmtFechaHora = (d) => {
        if (!d) return '—';
        const date = new Date(d);
        const f = date.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const h = date.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });
        return `${f} ${h}`;
    };

    // Fila "label .......... valor" con puntos de relleno calculados al ancho disponible
    // checkbox: antepone "[ ]" para que el operador pueda marcar el ítem al auditar el voucher impreso
    const filaPuntos = (label, valor, opts = {}) => {
        const { size = 6.5, bold = false, indent = 0, checkbox = false } = opts;
        const lbl = checkbox ? `[ ] ${label}` : label;
        const width = CW - indent;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
        const wLabel = doc.widthOfString(lbl + ' ');
        const wValor = doc.widthOfString(' ' + valor);
        const wDot   = doc.widthOfString('.') || 1;
        const nDots  = Math.max(3, Math.floor((width - wLabel - wValor - 3) / wDot));
        doc.text(`${lbl} ${'.'.repeat(nDots)} ${valor}`, MARGIN + indent, doc.y, { width });
    };

    const seccionTitulo = (txt) => {
        doc.moveDown(0.1);
        doc.font('Helvetica-Bold').fontSize(7).text(`[ ${txt} ]`, MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.2);
    };

    // Lista de transacciones agrupada por entidad, con subtotal por grupo
    const listaPorEntidad = (titulo, transacciones) => {
        if (!transacciones.length) return;
        seccionTitulo(titulo);

        const grupos = new Map();
        for (const t of transacciones) {
            if (!grupos.has(t.entidad)) grupos.set(t.entidad, []);
            grupos.get(t.entidad).push(t);
        }

        for (const [entidad, txs] of grupos) {
            doc.font('Helvetica-Bold').fontSize(6.5).text(`${entidad}:`, MARGIN, doc.y, { width: CW });
            doc.moveDown(0.1);
            let subtotal = 0;
            for (const t of txs) {
                subtotal += t.valor;
                filaPuntos(`Fact ${t.nroFactura} · Ref ${t.referencia}`, fmt(t.valor), { indent: 4, checkbox: true });
                doc.moveDown(0.1);
            }
            hr();
            filaPuntos(`TOTAL ${entidad.toUpperCase()}:`, fmt(subtotal), { bold: true });
            doc.moveDown(0.3);
        }
    };

    // ── HEADER: logo, nombre comercial, datos tributarios ──────────────────────
    try {
        const LOGO_SIZE = 40;
        doc.image(LOGO_PATH, MARGIN + (CW - LOGO_SIZE) / 2, MARGIN, { width: LOGO_SIZE, height: LOGO_SIZE });
        doc.y = MARGIN + LOGO_SIZE + 4;
    } catch (_) { doc.y = MARGIN + 8; }

    doc.font('Helvetica-Bold').fontSize(9).text(caja.puntoDeVenta?.nombreComercial || regimen?.razonSocial || 'Punto de Venta', MARGIN, doc.y, { width: CW, align: 'center' });
    doc.font('Helvetica').fontSize(6.5);
    if (regimen?.razonSocial) doc.text(regimen.razonSocial, MARGIN, doc.y, { width: CW, align: 'center' });
    if (regimen?.taxId)       doc.text(`NIT: ${regimen.taxId}${regimen.DV ? '-' + regimen.DV : ''}`, MARGIN, doc.y, { width: CW, align: 'center' });
    if (caja.puntoDeVenta?.direccionPrincipal) doc.text(caja.puntoDeVenta.direccionPrincipal, MARGIN, doc.y, { width: CW, align: 'center' });
    if (municipio?.nombre) doc.text(municipio.nombre, MARGIN, doc.y, { width: CW, align: 'center' });
    doc.moveDown(0.2);
    doc.font('Helvetica-Bold').fontSize(7).text(`CIERRE DE CAJA — ${new Date(caja.fechaCierre).toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric' })}`, MARGIN, doc.y, { width: CW, align: 'center' });
    if (caja.codigo) {
        doc.font('Helvetica').fontSize(6.5).text(`Codigo cierre: ${caja.codigo}`, MARGIN, doc.y, { width: CW, align: 'center' });
    }
    doc.moveDown(0.3); hr();

    // ── SECCIÓN 2: apertura / cierre ────────────────────────────────────────────
    const nomApertura = `${caja.empleadoApertura?.PrimerNombre || ''} ${caja.empleadoApertura?.PrimerApellido || ''}`.trim();
    const nomCierre   = `${caja.empleadoCierre?.PrimerNombre || ''} ${caja.empleadoCierre?.PrimerApellido || ''}`.trim();
    doc.font('Helvetica').fontSize(6.5);
    doc.text(`Apertura: ${fmtFechaHora(caja.fechaApertura)}`, MARGIN, doc.y, { width: CW });
    doc.text(`Abrió: ${nomApertura || 'N/A'}`,               MARGIN, doc.y, { width: CW });
    doc.moveDown(0.15);
    doc.text(`Cierre: ${fmtFechaHora(caja.fechaCierre)}`, MARGIN, doc.y, { width: CW });
    doc.text(`Cerró: ${nomCierre || 'N/A'}`,            MARGIN, doc.y, { width: CW });
    doc.moveDown(0.3); hr();

    // ── SECCIÓN 3: ventas y egresos globales (negrilla) ─────────────────────────
    doc.font('Helvetica-Bold').fontSize(8);
    filaPuntos('VENTAS TOTALES', fmt(sums.sVentas),  { bold: true, size: 8 });
    doc.moveDown(0.2);
    filaPuntos('EGRESOS',        fmt(sums.sEgresos), { bold: true, size: 8 });
    doc.moveDown(0.3); hr();

    // ── SECCIÓN 4: resumen de operación por método de pago ─────────────────────
    seccionTitulo('RESUMEN DE OPERACIÓN EN SISTEMA');
    filaPuntos('Efectivo',            fmt(sums.sEfectivo), { checkbox: true });
    doc.moveDown(0.15);
    filaPuntos('Crédito',             fmt(sums.sCredito), { checkbox: true });
    doc.moveDown(0.15);
    filaPuntos('Crédito en Tienda',   fmt(sums.sCreditoTienda), { checkbox: true });
    doc.moveDown(0.15);
    filaPuntos('Medios Electrónicos', fmt(sums.sMedios), { checkbox: true });
    doc.moveDown(0.15);
    filaPuntos('(-) Egresos Totales', fmt(sums.sEgresos));
    doc.moveDown(0.3); hr();

    // ── SECCIÓN 5: auditoría de caja física (base / caja menor) ────────────────
    seccionTitulo('AUDITORÍA DE CAJA FÍSICA');
    const cajaMenorSistema    = Math.round(parseFloat(caja.cajaMenor) || 0);
    const cajaMenorRegistrada = Math.round(parseFloat(caja.cajaMenorRegistrada) || 0);
    filaPuntos('Base (Caja Menor)', fmt(cajaMenorSistema), { checkbox: true });
    if (Math.abs(cajaMenorSistema - cajaMenorRegistrada) > 0.5) {
        doc.moveDown(0.1);
        doc.font('Helvetica').fontSize(6).text(
            `Diferencia con registrado: ${fmt(Math.abs(cajaMenorSistema - cajaMenorRegistrada))} (Registrado: ${fmt(cajaMenorRegistrada)})`,
            MARGIN, doc.y, { width: CW, indent: 4 }
        );
    }
    doc.moveDown(0.15);
    const efReg = Math.round(parseFloat(caja.ventasEfectivoRegistradas)            || 0);
    const crReg = Math.round(parseFloat(caja.ventasCreditoRegistradas)             || 0);
    const meReg = Math.round(parseFloat(caja.ventasMediosElectronicosRegistradas)  || 0);
    const egReg = Math.round(parseFloat(caja.egresosTotalesRegistrados)            || 0);
    // Estas cuatro cifras son lo que DECLARÓ EL OPERADOR al cerrar, no lo que hay en el
    // cajón. Se llamaban "Efectivo Registrado", "Egresos Registrado"… y ese rótulo se
    // leía como "el efectivo que quedó": con una caja sin medios electrónicos ni crédito,
    // "Efectivo Registrado" da igual que "Ventas Totales" y parece que no se restó nada.
    // Decir de quién es el número saca la ambigüedad de raíz.
    filaPuntos('Ventas en efectivo (operador)',   fmt(efReg), { checkbox: true, bold: Math.abs(efReg - Math.round(sums.sEfectivo)) > 0.5 });
    doc.moveDown(0.1);
    filaPuntos('Ventas a crédito (operador)',     fmt(crReg), { checkbox: true, bold: Math.abs(crReg - Math.round(sums.sCredito))  > 0.5 });
    doc.moveDown(0.1);
    filaPuntos('Medios electrónicos (operador)',  fmt(meReg), { checkbox: true, bold: Math.abs(meReg - Math.round(sums.sMedios))   > 0.5 });
    doc.moveDown(0.1);
    filaPuntos('Egresos (operador)',              fmt(egReg), { checkbox: true, bold: Math.abs(egReg - Math.round(sums.sEgresos))  > 0.5 });
    doc.moveDown(0.3); hr();

    // ── El neto: contra esto se cuenta el cajón ───────────────────────────────
    //
    // El recibo listaba los componentes por separado y nunca imprimía el resultado, así
    // que quien audita el papel tenía que hacer la resta de cabeza — que es exactamente
    // lo que este comprobante existe para evitar. Se imprimen los dos números porque son
    // distintos y confundirlos hace entregar de más o de menos:
    //
    //   · en el cajón = base + ventas en efectivo − egresos en efectivo
    //   · a entregar  = lo mismo SIN la base, que se queda para el turno siguiente
    //
    // Se usa `sEgresosEfectivo` y no `sEgresos`: un egreso pagado por transferencia no
    // sale del cajón y restarlo dejaría el efectivo esperado corto por ese monto.
    const egresosEfectivo = Math.round(sums.sEgresosEfectivo || 0);
    const efectivoEsperado = cajaMenorSistema + Math.round(sums.sEfectivo) - egresosEfectivo;
    const neto             = Math.round(sums.sEfectivo) - egresosEfectivo;

    // El neto puede dar negativo: pasa cuando del cajón salió más efectivo del que
    // entró por ventas, y entonces la diferencia salió de la base. No se puede entregar
    // un monto negativo, así que se entrega cero y el faltante se dice aparte, en
    // palabras. Un "-$5.000" impreso en el renglón de lo que hay que entregar no se
    // entiende y se presta a que alguien lo lea como un monto a cobrar.
    const aEntregar   = Math.max(0, neto);
    const baseCorta   = Math.max(0, -neto);

    seccionTitulo('EFECTIVO ESPERADO');
    doc.font('Helvetica').fontSize(6).text(
        `Base ${fmt(cajaMenorSistema)} + ventas en efectivo ${fmt(Math.round(sums.sEfectivo))} - egresos en efectivo ${fmt(egresosEfectivo)}`,
        MARGIN, doc.y, { width: CW }
    );
    doc.moveDown(0.2);
    filaPuntos('DEBE HABER EN EL CAJON', fmt(efectivoEsperado), { bold: true });
    doc.moveDown(0.1);
    filaPuntos('TOTAL A ENTREGAR',       fmt(aEntregar),        { bold: true });
    doc.moveDown(0.1);
    if (baseCorta > 0) {
        doc.font('Helvetica-Bold').fontSize(6).text(
            `La base quedo corta en ${fmt(baseCorta)}: del cajon salio mas efectivo del que entro por ventas. Se repone con las proximas ventas en efectivo.`,
            MARGIN, doc.y, { width: CW }
        );
        doc.moveDown(0.1);
    }
    doc.font('Helvetica').fontSize(5.5).text(
        `A entregar = lo del cajon menos la base de ${fmt(cajaMenorSistema)}, que queda para el proximo turno.`,
        MARGIN, doc.y, { width: CW }
    );
    doc.moveDown(0.3); hr();

    // ── Detalle: transacciones electrónicas (Banco / Billetera / Tarjeta) ──────
    listaPorEntidad('TRANSACCIONES ELECTRÓNICAS', txElectronicos);

    // ── Detalle: ventas a entidades crediticias ─────────────────────────────────
    listaPorEntidad('VENTAS A CRÉDITO', txCredito);

    // ── Detalle: ventas a crédito propio (Crédito en Tienda) ────────────────────
    listaPorEntidad('VENTAS A CRÉDITO EN TIENDA', txCreditoTienda);

    // ── SECCIÓN 6: egresos ───────────────────────────────────────────────────────
    if (txEgresos.length > 0) {
        seccionTitulo('EGRESOS Y TRASLADOS DE EFECTIVO');
        for (const e of txEgresos) {
            // El comprobante impreso también tiene que decir de dónde salió la plata:
            // quien concilia después no puede quedar con la misma ambigüedad. En un
            // traslado lo que interesa es lo contrario —a dónde fue—, que es lo que
            // permite seguirle el rastro a esa plata desde este papel.
            // `->` y no una flecha Unicode: la Helvetica estándar de PDFKit codifica en
            // WinAnsi y no tiene glifo para U+2192, así que la flecha salía impresa como
            // un signo de admiración. Los acentos sí están en WinAnsi y se usan libremente.
            const destino = e.tipo === 'Traslado'
                ? (e.entidad ? ` -> ${e.entidad}` : '')
                : (e.metodoPago === 'Electronico' ? ` (${e.entidad || 'transferencia'})` : '');
            // Marcas de una o dos letras y no la palabra entera: la línea ya lleva
            // referencia, destino y valor, y en 227 puntos de ancho no entra una columna
            // más. El asterisco es lo único que distingue un traslado ya asentado de uno
            // que todavía puede volver.
            const marca = e.tipo !== 'Traslado' ? ''
                : (e.estadoTraslado === 'En Transito' ? '[T*] ' : '[T] ');
            filaPuntos(`${marca}${e.referencia}${destino}`, fmt(e.valor));
            doc.moveDown(0.1);
        }
        hr();

        // Los dos conceptos se totalizan por separado. Sumarlos en una sola cifra hace
        // parecer que el negocio gastó plata que en realidad solo se mudó a otra cuenta,
        // y esa lectura es la que infla los egresos de un cierre.
        const totalTraslados = txEgresos.filter(e => e.tipo === 'Traslado').reduce((a, e) => a + e.valor, 0);
        const totalGastos    = Math.round(sums.sEgresos) - totalTraslados;

        filaPuntos('TOTAL EGRESOS:',   fmt(totalGastos),    { bold: true });
        doc.moveDown(0.1);
        filaPuntos('TOTAL TRASLADOS:', fmt(totalTraslados), { bold: true });
        doc.moveDown(0.1);
        filaPuntos('TOTAL GENERAL:',   fmt(Math.round(sums.sEgresos)), { bold: true });
        // Lo que salió del cajón y el destino todavía no aceptó. Va con el mismo peso que
        // los otros totales porque explica una parte del descuadre: si acá figuran
        // $100.000 sin aceptar, esa es la razón por la que esos $100.000 no están
        // físicamente en el punto de venta, y la referencia de la línea de arriba es por
        // dónde se le sigue el rastro.
        const totalSinAceptar = txEgresos
            .filter(e => e.estadoTraslado === 'En Transito')
            .reduce((a, e) => a + e.valor, 0);

        if (totalSinAceptar > 0) {
            doc.moveDown(0.1);
            filaPuntos('SIN ACEPTAR AÚN:', fmt(totalSinAceptar), { bold: true });
        }

        if (totalTraslados > 0) {
            doc.moveDown(0.1);
            doc.font('Helvetica').fontSize(5.5).text(
                '[T] = traslado de efectivo a una caja o cuenta del negocio: esa plata no se gastó, cambió de lugar.',
                MARGIN, doc.y, { width: CW }
            );
        }

        if (totalSinAceptar > 0) {
            doc.moveDown(0.1);
            doc.font('Helvetica-Bold').fontSize(5.5).text(
                '[T*] = despachado, pero el destino todavía NO lo aceptó. Esa plata ya salió del cajón y por eso no está en la tienda. Si el destino la rechaza o recibe menos, la diferencia vuelve a este turno.',
                MARGIN, doc.y, { width: CW }
            );
        }
        if (sums.sEgresosElectronicos > 0) {
            doc.moveDown(0.1);
            filaPuntos('  De los cuales salieron del cajón:', fmt(sums.sEgresosEfectivo));
        }
        doc.moveDown(0.3); hr();
    }

    // ── SECCIÓN 7: descuadre (solo si hay diferencias sistema vs operador) ─────
    const categoriasDescuadre = [
        // La base entra al descuadre como cualquier otra categoría. Antes la diferencia
        // se imprimía pero el cierre NO quedaba marcado: si alguien sacaba plata de la
        // base, no saltaba en ningún lado.
        { label: 'base (caja menor)',   sis: caja.cajaMenor,                           op: caja.cajaMenorRegistrada },
        { label: 'egresos',             sis: caja.egresosTotales,                      op: caja.egresosTotalesRegistrados },
        { label: 'efectivo',            sis: caja.ventasEfectivo,                      op: caja.ventasEfectivoRegistradas },
        { label: 'medios electrónicos', sis: caja.ventasMediosElectronicos,            op: caja.ventasMediosElectronicosRegistradas },
        { label: 'crédito',             sis: caja.ventasCredito,                       op: caja.ventasCreditoRegistradas },
    ].map(c => ({ label: c.label, sis: Math.round(parseFloat(c.sis) || 0), op: Math.round(parseFloat(c.op) || 0) }))
     .filter(c => Math.abs(c.sis - c.op) > 0.5);

    const enControversia = categoriasDescuadre.length > 0;
    if (enControversia) {
        seccionTitulo('DESCUADRE');
        for (const c of categoriasDescuadre) {
            doc.font('Helvetica-Bold').fontSize(6.5).text(`Diferencia de ${c.label}`, MARGIN, doc.y, { width: CW });
            doc.moveDown(0.1);
            doc.font('Helvetica').fontSize(6.5).text(
                `En sistema: ${fmt(c.sis)}    Operador: ${fmt(c.op)}    Diferencia: ${fmt(Math.abs(c.sis - c.op))}`,
                MARGIN, doc.y, { width: CW }
            );
            doc.moveDown(0.25);
        }
        hr();
    }

    if (caja.nota) {
        doc.font('Helvetica-Bold').fontSize(6.5).text('Nota:', MARGIN, doc.y);
        doc.font('Helvetica').fontSize(6.5).text(caja.nota, MARGIN, doc.y, { width: CW });
        doc.moveDown(0.3); hr();
    }

    doc.font('Helvetica-Bold').fontSize(9)
       .text(`[ ${enControversia ? 'EN CONTROVERSIA' : 'CAJA EN ORDEN'} ]`, MARGIN, doc.y, { width: CW, align: 'center' });
    doc.moveDown(0.3); hr();

    // ── QR de verificación ───────────────────────────────────────────────────
    const QR_SIZE = 65;
    const qrX = MARGIN + (CW - QR_SIZE) / 2;
    doc.image(qrBuffer, qrX, doc.y, { width: QR_SIZE });
    doc.y += QR_SIZE + 4;
    doc.font('Helvetica-Oblique').fontSize(5.5)
       .text('Verifica la autenticidad de este cierre escaneando el código QR', MARGIN, doc.y, { width: CW, align: 'center' });

    doc.end();
    await pdfEnd;
    return Buffer.concat(chunks);
};

// PDF del cuadre de una caja cerrada. Una sola copia para la tienda (su propia caja) y
// para el panel (getAdminCuadrePDF, cualquier tienda): solo cambia de dónde sale la tienda.
const enviarPdfCuadre = async (res, idPuntoDeVenta, idCajaTienda, contexto) => {
    try {
        const caja = await CajaTienda.findOne({
            where: { idCajaTienda, idPuntoDeVenta, estado: 'cerrado' },
            include: [
                { model: Empleados,    as: 'empleadoApertura', attributes: ['PrimerNombre', 'PrimerApellido'] },
                { model: Empleados,    as: 'empleadoCierre',   attributes: ['PrimerNombre', 'PrimerApellido'] },
                { model: PuntosDeVenta, as: 'puntoDeVenta',    attributes: ['nombreComercial', 'direccionPrincipal', 'ciudad'] }
            ]
        });
        if (!caja) return res.status(404).send('Caja no encontrada.');

        const [regimen, municipio, datos] = await Promise.all([
            RegimenFacturacion.findOne({ where: { idPuntoDeVenta, activa: true } }),
            caja.puntoDeVenta?.ciudad
                ? Municipios.findOne({ where: { id: caja.puntoDeVenta.ciudad }, attributes: ['nombre'], raw: true })
                : null,
            calcularTransaccionesCaja(idPuntoDeVenta, new Date(caja.fechaApertura), new Date(caja.fechaCierre), 'liquidada')
        ]);

        const buf = await generarPDFCuadre({
            caja, regimen, municipio,
            sums:           { sEfectivo: datos.sEfectivo, sMedios: datos.sMedios, sCredito: datos.sCredito, sCreditoTienda: datos.sCreditoTienda, sEgresos: datos.sEgresos, sVentas: datos.sVentas, sEgresosEfectivo: datos.sEgresosEfectivo, sEgresosElectronicos: datos.sEgresosElectronicos },
            txElectronicos: datos.txElectronicos,
            txCredito:      datos.txCredito,
            txCreditoTienda: datos.txCreditoTienda,
            txEgresos:      datos.txEgresos
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="cuadre-${new Date(caja.fechaCierre).toISOString().slice(0,10)}.pdf"`);
        res.setHeader('Content-Length', buf.length);
        return res.send(buf);
    } catch (e) {
        console.error(`${contexto}:`, e);
        return res.status(500).send('Error al generar el PDF.');
    }
};

export {
    enviarPdfCuadre
};
