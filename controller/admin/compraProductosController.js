// Orden de compra de productos terminados (factura de proveedor + entrada a inventario).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { Departamentos, PuntosDeVenta, CategoriasDeProvedores, Documentacion, Stock, FacturaProveedores, DetallesFacturaProvedores, CuentasPorPagar } from '../../models/index.js';
import { TIPOS_DOCUMENTO_PROVEEDOR } from '../../helpers/tiposDocumento.js';
import { subirComprobantes, borrarComprobantes } from '../../helpers/comprobantesMovimiento.js';

// -> Guardo las facturas/ ordenes de compra y las pongo en el inventario global. 
const batchBuyOrder = async (req, res) => {
    const [categoriasProvedores, departamentos, puntosDeVenta] = await Promise.all([
        CategoriasDeProvedores.findAll({ raw: true }),
        Departamentos.findAll({ raw: true }),
        PuntosDeVenta.findAll({ attributes: ['idPuntoDeVenta', 'nombreComercial'], raw: true })
    ]);
    return res.status(201).render('./administrador/inventarios/batch', {
        pagina: "Orden de Compra",
        subPagina: "Nueva Orden de Compra",
        currentPath: '/inventario',
        subPath: 'batch',
        btnName: 'Guardar Orden de Compra',
        categoriasProvedores,
        departamentos,
        puntosDeVenta,
        tiposDocumento: TIPOS_DOCUMENTO_PROVEEDOR
    });
}

const saveBatchOrder = async (req, res) => {
    const { idProveedor, nroFactura, fechaFactura, esCredito, fechaPago, valorAbono, idPuntoVentaDestino, productos } = req.body;

    // ── Validaciones backend ──────────────────────────────────
    if (!idProveedor || !nroFactura || !fechaFactura || !idPuntoVentaDestino) {
        return res.status(400).json({ success: false, mensaje: 'Faltan datos requeridos: proveedor, nro factura, fecha o destino.' });
    }

    const creditoBool  = esCredito === 'true' || esCredito === true;
    const valorAbonoN  = parseFloat(valorAbono) || 0;
    const hoy          = new Date().toISOString().split('T')[0];

    if (creditoBool) {
        if (!fechaPago || fechaPago <= hoy) {
            return res.status(400).json({ success: false, mensaje: 'La fecha de pago debe ser posterior a hoy.' });
        }
        if (valorAbonoN < 0) {
            return res.status(400).json({ success: false, mensaje: 'El valor abonado no puede ser negativo.' });
        }
    }

    let productosArr = [];
    try { productosArr = JSON.parse(productos || '[]'); } catch { productosArr = []; }
    if (!Array.isArray(productosArr) || productosArr.length === 0) {
        return res.status(400).json({ success: false, mensaje: 'Debes agregar al menos un producto.' });
    }
    for (const p of productosArr) {
        if (!p.idProducto) return res.status(400).json({ success: false, mensaje: `Producto sin idProducto: ${p.sku || ''}` });
        if (!p.cantidad || parseInt(p.cantidad) <= 0) return res.status(400).json({ success: false, mensaje: `Cantidad inválida en "${p.nombre || p.sku}"` });
        if (!p.valorUnidad || parseFloat(p.valorUnidad) <= 0) return res.status(400).json({ success: false, mensaje: `Valor unitario inválido en "${p.nombre || p.sku}"` });
    }

    const archivos     = req.files?.facturas || [];
    const extsPermitidas = ['pdf','jpg','jpeg','png','gif','xls','xlsx'];
    for (const file of archivos) {
        const ext = file.originalname.split('.').pop().toLowerCase();
        if (!extsPermitidas.includes(ext)) {
            return res.status(400).json({ success: false, mensaje: `Archivo "${file.originalname}" no permitido. Solo: PDF, JPG, PNG, GIF, XLS.` });
        }
    }

    // ── Cálculos ──────────────────────────────────────────────
    const valorNeto      = productosArr.reduce((acc, p) => acc + (parseFloat(p.valorUnidad) || 0) * (parseInt(p.cantidad) || 0), 0);
    const valorImpuestos = productosArr.reduce((acc, p) => acc + (parseFloat(p.impuestos)   || 0), 0);
    const valorTotal     = valorNeto + valorImpuestos;

    if (creditoBool && valorAbonoN >= valorTotal) {
        return res.status(400).json({ success: false, mensaje: 'El valor abonado debe ser menor al total de la factura.' });
    }

    const uploadedKeys = [];
    const t = await db.transaction();

    try {
        // ── FACTURA_PROVEEDORES ───────────────────────────────
        const factura = await FacturaProveedores.create({
            idProveedor,
            nroFactura,
            fechaFactura,
            esCredito: creditoBool,
            fechaVencimiento: creditoBool && fechaPago ? fechaPago : null,
            idPuntoVentaDestino,
            valorNeto,
            valorImpuestos,
            valorTotal,
            estado: creditoBool ? 'Pendiente' : 'Pagada',
            notas: creditoBool && valorAbonoN > 0 ? `Abono inicial: ${valorAbonoN}` : null
        }, { transaction: t });

        // ── DETALLES_FACTURA_PROVEEDORES + STOCKS ─────────────
        for (const prod of productosArr) {
            const cantidad    = parseInt(prod.cantidad) || 0;
            const valorUnidad = parseFloat(prod.valorUnidad) || 0;
            const impuestos   = parseFloat(prod.impuestos) || 0;
            const subtotal    = cantidad * valorUnidad;
            const total       = subtotal + impuestos;

            await DetallesFacturaProvedores.create({
                idFacturaPro: factura.idFacturaPro,
                idProducto:   prod.idProducto,
                cantidad,
                valorUnidad,
                impuestos,
                tipoImpuesto: prod.tipoImpuesto === 'porcentaje' ? 'porcentaje' : 'valor',
                subtotal,
                total
            }, { transaction: t });

            await Stock.create({
                idPuntoVenta:      idPuntoVentaDestino,
                idFacturaPro:      factura.idFacturaPro,
                idProducto:        prod.idProducto,
                cantidadExistente: cantidad,
                cantidadOriginal:  cantidad,
                valorUnidad:       cantidad > 0 ? total / cantidad : 0,
                estadoInterno:     'SUELTO'
            }, { transaction: t });
        }

        // ── CUENTAS_POR_PAGAR ─────────────────────────────────
        if (creditoBool && valorAbonoN > 0) {
            await CuentasPorPagar.create({
                idFacturaPro:  factura.idFacturaPro,
                fechaAbono:    new Date(),
                totalFactura:  valorTotal,
                valorAbono:    valorAbonoN,
                valorPorPagar: valorTotal - valorAbonoN
            }, { transaction: t });
        }

        // ── ARCHIVOS → R2 (helpers/comprobantesMovimiento.js: tipo real, PDF y Office
        //    revisados, imágenes a WebP) ────────────────────────
        if (archivos.length > 0) {
            const { docs, subidos } = await subirComprobantes({
                archivos, idPropietario: factura.idFacturaPro, pertenece: 'orden_compra',
                prefijo: 'orden', carpeta: 'facturas-proveedor', permitirOffice: true, anchoMaximo: 2000
            });
            uploadedKeys.push(...subidos);
            await Documentacion.bulkCreate(docs, { transaction: t });
        }

        await t.commit();
        return res.json({ success: true, mensaje: 'Orden de compra registrada correctamente.', idFactura: factura.idFacturaPro });

    } catch (error) {
        if (!t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(uploadedKeys);
        if (error.publico) return res.status(400).json({ success: false, mensaje: error.message });
        console.error('Error en saveBatchOrder:', error);
        return res.status(500).json({ success: false, mensaje: 'Error interno al guardar la orden de compra.' });
    }
}

export {
    batchBuyOrder,
    saveBatchOrder
};
