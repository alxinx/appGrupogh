// Cuentas por pagar a proveedores: facturas pendientes, abonos y su tirilla.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { RegimenFacturacion, Provedores, FacturaProveedores, CuentasPorPagar } from '../../models/index.js';
import { exigirProveedorActivo } from '../../helpers/proveedores.js';
import { Op } from 'sequelize';
import { crearTirilla, fmtCOP, fmtFecha } from '../../helpers/tirilla.js';
import { paginaPedida } from '../../helpers/helpers.js';

// ─── TIRILLA ABONO PROVEEDOR ──────────────────────────────────────────────────
const getTirillaAbonoProveedor = async (req, res) => {
    const { idCuentaPorPagar } = req.params;
    try {
        const cuenta = await CuentasPorPagar.findOne({
            where: { idCuentaPorPagar },
            include: [{
                model: FacturaProveedores, as: 'factura',
                include: [{ model: Provedores, as: 'proveedor', attributes: ['razonSocial', 'taxIdSupplier'] }]
            }]
        });
        if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Registro no encontrado.' });

        const todosLosAbonos = await CuentasPorPagar.findAll({
            where: { idFacturaPro: cuenta.idFacturaPro },
            order: [['fechaAbono', 'ASC']],
            attributes: ['idCuentaPorPagar', 'fechaAbono', 'valorAbono', 'valorPorPagar']
        });

        const regimen       = await RegimenFacturacion.findOne();
        const saldoAnterior = parseFloat(cuenta.valorPorPagar) + parseFloat(cuenta.valorAbono);
        const abono         = parseFloat(cuenta.valorAbono);
        const saldoActual   = parseFloat(cuenta.valorPorPagar);
        const totalFactura  = parseFloat(cuenta.totalFactura);
        const fecha         = new Date(cuenta.fechaAbono);

        // Misma tirilla que los demás abonos (helpers/tirilla.js); la etiqueta ocupa el 58 % de la fila.
        const alto = 480 + Math.max(0, todosLosAbonos.length - 1) * 13;
        const { doc, CW, MARGEN: MARGIN, hr, hrDot, rowKV, cabecera, pieFirma } = crearTirilla({ alto, anchoEtiqueta: 0.58 });

        // Cabeceras antes del pipe (§11: el PDF va en streaming).
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="abono-${cuenta.factura?.nroFactura || idCuentaPorPagar}.pdf"`);
        doc.pipe(res);

        cabecera({ regimen, titulo: 'COMPROBANTE DE ABONO', fecha });

        // ── Datos factura ───────────────────────────────────────
        rowKV('Factura No:', cuenta.factura?.nroFactura || '—');
        rowKV('Proveedor:', cuenta.factura?.proveedor?.razonSocial || '—');
        if (cuenta.factura?.proveedor?.taxIdSupplier) rowKV('NIT Proveedor:', cuenta.factura.proveedor.taxIdSupplier);

        doc.moveDown(0.2); hr();

        // ── Valores ─────────────────────────────────────────────
        rowKV('Total Factura:', fmtCOP(totalFactura));
        doc.moveDown(0.15);
        hrDot();
        rowKV('Saldo Anterior:', fmtCOP(saldoAnterior));
        rowKV('Abono:', fmtCOP(abono), true);
        doc.moveDown(0.15); hrDot();
        rowKV('Saldo Actual:', fmtCOP(saldoActual), true);

        doc.moveDown(0.5); hr();

        // ── Historial de abonos ─────────────────────────────────
        doc.font('Helvetica-Bold').fontSize(7).text('HISTORIAL DE ABONOS', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.3);

        // Cabecera de columnas
        const colFecha  = CW * 0.38;
        const colAbono  = CW * 0.32;
        const colSaldo  = CW * 0.30;
        const yTh = doc.y;
        doc.font('Helvetica-Bold').fontSize(6)
            .text('Fecha',   MARGIN,                    yTh, { width: colFecha })
            .text('Abono',   MARGIN + colFecha,          yTh, { width: colAbono,  align: 'right' })
            .text('Saldo',   MARGIN + colFecha + colAbono, yTh, { width: colSaldo, align: 'right' });
        doc.y = yTh + 9;
        hrDot();

        todosLosAbonos.forEach(a => {
            const isActual = a.idCuentaPorPagar === parseInt(idCuentaPorPagar);
            const font  = isActual ? 'Helvetica-Bold' : 'Helvetica';
            const yRow  = doc.y;
            doc.font(font).fontSize(6)
                .text(fmtFecha(a.fechaAbono), MARGIN, yRow, { width: colFecha })
                .text(fmtCOP(parseFloat(a.valorAbono)),   MARGIN + colFecha,           yRow, { width: colAbono,  align: 'right' })
                .text(fmtCOP(parseFloat(a.valorPorPagar)), MARGIN + colFecha + colAbono, yRow, { width: colSaldo, align: 'right' });
            doc.y = yRow + 11;
        });

        doc.moveDown(0.4); hr();

        pieFirma();
        doc.end();

    } catch (error) {
        console.error('getTirillaAbonoProveedor:', error);
        if (res.headersSent) return res.end();
        return res.status(500).json({ success: false, mensaje: 'Error al generar la tirilla.' });
    }
};

// ─── FACTURAS PENDIENTES PROVEEDORES ─────────────────────────────────────────
const PER_PAGE_FP = 5;

const getFacturasPendientesProveedores = async (req, res) => {
    const page = paginaPedida(req.query.page);
    try {
        const { count, rows: facturas } = await FacturaProveedores.findAndCountAll({
            where: { estado: 'Pendiente' },
            include: [{ model: Provedores, as: 'proveedor', attributes: ['razonSocial'] }],
            order: [['fechaVencimiento', 'ASC']],
            limit: PER_PAGE_FP,
            offset: (page - 1) * PER_PAGE_FP,
            distinct: true
        });

        // El "último abono" de cada factura sale de UNA consulta para toda la página, no
        // de una por factura: ordenada por idFacturaPro y createdAt DESC, la primera fila
        // que aparece de cada factura es la más reciente.
        const facturaIds = facturas.map(f => f.idFacturaPro);
        const cuentas = facturaIds.length
            ? await CuentasPorPagar.findAll({
                  where: { idFacturaPro: { [Op.in]: facturaIds } },
                  order: [['idFacturaPro', 'ASC'], ['createdAt', 'DESC']],
                  raw: true
              })
            : [];
        const mapaUltimaCuenta = {};
        for (const c of cuentas) {
            if (!(c.idFacturaPro in mapaUltimaCuenta)) mapaUltimaCuenta[c.idFacturaPro] = c;
        }

        const result = facturas.map(f => {
            const ultima = mapaUltimaCuenta[f.idFacturaPro];
            return {
                idFacturaPro:     f.idFacturaPro,
                nroFactura:       f.nroFactura,
                fechaFactura:     f.fechaFactura,
                fechaVencimiento: f.fechaVencimiento,
                valorTotal:       parseFloat(f.valorTotal),
                proveedor:        f.proveedor?.razonSocial || 'N/A',
                valorPorPagar:    ultima ? parseFloat(ultima.valorPorPagar) : parseFloat(f.valorTotal)
            };
        });

        return res.json({ success: true, facturas: result, total: count, paginaActual: page, totalPaginas: Math.ceil(count / PER_PAGE_FP) });
    } catch (error) {
        console.error('getFacturasPendientesProveedores:', error);
        return res.status(500).json({ success: false, mensaje: 'Error al cargar facturas.' });
    }
};

const getDetalleFacturaPendiente = async (req, res) => {
    const { idFacturaPro } = req.params;
    try {
        const factura = await FacturaProveedores.findOne({
            where: { idFacturaPro },
            include: [{ model: Provedores, as: 'proveedor', attributes: ['razonSocial', 'taxIdSupplier'] }]
        });
        if (!factura) return res.status(404).json({ success: false, mensaje: 'Factura no encontrada.' });

        const abonos = await CuentasPorPagar.findAll({
            where: { idFacturaPro },
            order: [['createdAt', 'ASC']]
        });

        const ultima = abonos.length > 0 ? abonos[abonos.length - 1] : null;

        return res.json({
            success: true,
            factura: {
                idFacturaPro:     factura.idFacturaPro,
                nroFactura:       factura.nroFactura,
                fechaFactura:     factura.fechaFactura,
                fechaVencimiento: factura.fechaVencimiento,
                valorTotal:       parseFloat(factura.valorTotal),
                valorPorPagar:    ultima ? parseFloat(ultima.valorPorPagar) : parseFloat(factura.valorTotal),
                proveedor:        factura.proveedor?.razonSocial || 'N/A',
                nit:              factura.proveedor?.taxIdSupplier || ''
            },
            abonos: abonos.map(a => ({
                fechaAbono:    a.fechaAbono,
                valorAbono:    parseFloat(a.valorAbono),
                valorPorPagar: parseFloat(a.valorPorPagar)
            }))
        });
    } catch (error) {
        console.error('getDetalleFacturaPendiente:', error);
        return res.status(500).json({ success: false, mensaje: 'Error al cargar detalle.' });
    }
};

const registrarAbonoProveedor = async (req, res) => {
    const { idFacturaPro } = req.params;
    const valorAbono = parseFloat(req.body.valorAbono) || 0;

    if (valorAbono <= 0) return res.status(400).json({ success: false, mensaje: 'El valor del abono debe ser mayor a 0.' });

    const t = await db.transaction();
    try {
        const factura = await FacturaProveedores.findOne({ where: { idFacturaPro } });
        if (!factura) { await t.rollback(); return res.status(404).json({ success: false, mensaje: 'Factura no encontrada.' }); }
        // A un proveedor suspendido no se le abona (helpers/proveedores.js).
        await exigirProveedorActivo(factura.idProveedor, { transaction: t });

        const ultima = await CuentasPorPagar.findOne({
            where: { idFacturaPro },
            order: [['createdAt', 'DESC']]
        });
        const valorPorPagarActual = ultima ? parseFloat(ultima.valorPorPagar) : parseFloat(factura.valorTotal);

        if (valorAbono > valorPorPagarActual) {
            await t.rollback();
            return res.status(400).json({ success: false, mensaje: `El abono no puede superar el saldo pendiente.` });
        }

        const nuevoSaldo = valorPorPagarActual - valorAbono;

        const nuevaCuenta = await CuentasPorPagar.create({
            idFacturaPro,
            fechaAbono:    new Date(),
            totalFactura:  parseFloat(factura.valorTotal),
            valorAbono,
            valorPorPagar: nuevoSaldo
        }, { transaction: t });

        if (nuevoSaldo <= 0) await factura.update({ estado: 'Pagada' }, { transaction: t });

        await t.commit();
        return res.json({
            success:          true,
            mensaje:          nuevoSaldo <= 0 ? 'Factura pagada completamente.' : 'Abono registrado correctamente.',
            pagada:           nuevoSaldo <= 0,
            saldoRestante:    nuevoSaldo,
            idCuentaPorPagar: nuevaCuenta.idCuentaPorPagar
        });
    } catch (error) {
        await t.rollback();
        if (error?.publico) return res.status(error.status || 400).json({ success: false, mensaje: error.message });
        console.error('registrarAbonoProveedor:', error);
        return res.status(500).json({ success: false, mensaje: 'Error al registrar el abono.' });
    }
};

export {
    getTirillaAbonoProveedor,
    getFacturasPendientesProveedores,
    getDetalleFacturaPendiente,
    registrarAbonoProveedor
};
