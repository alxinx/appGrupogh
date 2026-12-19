// Inventario de la tienda: listado, ficha de producto, búsqueda por SKU y desempacar un pack.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Pack, DetallesPack, Productos, Stock, Imagenes } from '../../models/index.js';
import { Op, fn, col, literal } from 'sequelize';
import db from '../../config/bd.js';
import { bloquearPacksDeTienda, vaciarStockDePacks, TrasladoRechazadoError } from '../../helpers/traslados.js';
import { offsetDePagina, paginaPedida } from '../../helpers/helpers.js';
import { conReintentoPorBloqueo } from '../../helpers/reintentoBloqueo.js';

const getInventarioLista = async (req, res) => {
    return res.render('./tienda/inventario/lista', {
        pagina: 'Inventario',
        currentPath: '/inventario/lista'
    });
};

// ─── INVENTARIO ──────────────────────────────────────────────────────────────

const getInventarioJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const { busqueda = '', pagina = 1 } = req.query;
    const limite = parseInt(process.env.LIMIT_PER_PAGE) || 10;
    const offset = offsetDePagina(pagina, limite);
    const q = busqueda.trim();

    try {
        // ── PACKS en stock en este PDV ────────────────────────────────
        const packInclude = {
            model: Pack, as: 'packOrigen',
            required: true,
            where: { estado: { [Op.notIn]: ['DESEMPACADO', 'ANULADO'] } },
            include: [{
                model: DetallesPack,
                include: [{ model: Productos, as: 'producto', attributes: ['nombreProducto', 'sku', 'precioVentaMayorista'] }]
            }]
        };
        if (q) packInclude.where = { ...packInclude.where, codigoEtiqueta: { [Op.like]: `%${q}%` } };

        const stockPacks = await Stock.findAll({
            where: { idPuntoVenta: idPdv, idPack: { [Op.ne]: null }, cantidadExistente: { [Op.gt]: 0 }, estadoInterno: 'CERRADO' },
            include: [packInclude]
        });

        // ── PRODUCTOS con stock en esta tienda (paginados) ────────────
        // 1. IDs de productos que tienen stock en la tienda actual
        const rowsTienda = await Stock.findAll({
            where: { idPuntoVenta: idPdv, idProducto: { [Op.ne]: null } },
            attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'stockTienda']],
            group: ['idProducto'],
            raw: true
        });

        const productIdsTienda = rowsTienda.map(r => r.idProducto).filter(Boolean);
        const mapTienda = Object.fromEntries(rowsTienda.map(r => [r.idProducto, parseInt(r.stockTienda) || 0]));

        let count = 0, productos = [];

        if (productIdsTienda.length) {
            const whereProd = {
                activo: 1,
                idProducto: { [Op.in]: productIdsTienda },
                ...(q ? {
                    [Op.or]: [
                        { nombreProducto: { [Op.like]: `%${q}%` } },
                        { sku:            { [Op.like]: `%${q}%` } },
                        { ean:            { [Op.like]: `%${q}%` } }
                    ]
                } : {})
            };

            const zeroStockIds = productIdsTienda.filter(id => (mapTienda[id] || 0) <= 0);
            const stockOrderClause = zeroStockIds.length
                ? [[literal(`CASE WHEN \`PRODUCTOS\`.\`idProducto\` IN (${zeroStockIds.map(id => `'${id}'`).join(',')}) THEN 1 ELSE 0 END`), 'ASC']]
                : [];

            const result = await Productos.findAndCountAll({
                where: whereProd,
                include: [{ model: Imagenes, as: 'imagenes', where: { tipo: 'principal' }, required: false }],
                order: [...stockOrderClause, ['nombreProducto', 'ASC']],
                limit: limite,
                offset,
                distinct: true
            });

            // 2. IDs de la página actual para el batch de stock global
            const idsEnPagina = result.rows.map(p => p.idProducto);

            // 3. Stock global: suma cantidadExistente SIN filtro de tienda
            const rowsGlobal = await Stock.findAll({
                where: { idProducto: { [Op.in]: idsEnPagina } },
                attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'stockGlobal']],
                group: ['idProducto'],
                raw: true
            });
            const mapGlobal = Object.fromEntries(rowsGlobal.map(r => [r.idProducto, parseInt(r.stockGlobal) || 0]));

            count = result.count;
            productos = result.rows.map(p => ({
                ...p.toJSON(),
                stockTienda: mapTienda[p.idProducto] || 0,
                stockGlobal: mapGlobal[p.idProducto] || 0
            }));
        }

        return res.json({
            success: true,
            packs: stockPacks,
            productos,
            totalPaginas: Math.ceil(count / limite),
            paginaActual: paginaPedida(pagina),
            total: count
        });
    } catch (e) {
        console.error('getInventarioJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// Desempacar uno o varios packs. El menú de la fila manda `idPack` y el botón de selección
// múltiple manda `packs`; el resto del flujo es el mismo, incluido el código de empleado que
// exige la ruta. Es todo o nada: si uno del lote ya no está disponible no se abre ninguno,
// porque una tanda a medias deja al operario adivinando qué bultos quedaron sin desarmar.
const desempacarPackAPI = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const crudos = Array.isArray(req.body?.packs) ? req.body.packs : [req.body?.idPack];
    const idsPack = [...new Set(crudos.map(v => String(v ?? '').trim()).filter(Boolean))];

    if (!idsPack.length) {
        return res.status(400).json({ success: false, mensaje: 'idPack requerido.' });
    }

    try {
        // Si MySQL elige esta transacción como víctima de un bloqueo mutuo (dos cajas abriendo
        // el mismo bulto), se reintenta: la segunda vuelta ve el pack ya abierto y responde 409.
        const desempacados = await conReintentoPorBloqueo(() =>
            db.transaction(t => desempacarEnTransaccion(idsPack, idPdv, t))
        );
        return res.json({ success: true, desempacados });
    } catch (e) {
        // Un desempaque rechazado no se audita en INSIDENCIAS_TRASLADOS: esa tabla es de
        // traslados y este pack puede no tener ninguno.
        if (e instanceof TrasladoRechazadoError) {
            console.warn(`[desempacar] rechazado (packs ${idsPack.join(', ')}): ${e.message}`);
            return res.status(e.status).json({ success: false, mensaje: e.message });
        }
        console.error('desempacarPackAPI:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

// Abre los packs dentro de la transacción del llamador y devuelve cuántos abrió. Un rechazo
// sale como TrasladoRechazadoError y la transacción se deshace entera.
async function desempacarEnTransaccion(idsPack, idPdv, t) {
    // El mismo bloqueo que el traslado desde tienda: sin él un pack ya DESEMPACADO se podía
    // volver a desempacar y sus prendas entraban al inventario una segunda vez, de la nada.
    const { packs, filasStock } = await bloquearPacksDeTienda(idsPack, idPdv, t, { accion: 'desempacar' });

    // Una sola consulta para todos los packs, no una por pack (§7).
    const detalles = await DetallesPack.findAll({ where: { idPack: idsPack }, transaction: t });
    const conDetalle = new Set(detalles.map(d => d.idPack));
    const vacios = packs.filter(p => !conDetalle.has(p.idPack));
    if (vacios.length) {
        throw new TrasladoRechazadoError(
            `Sin productos registrados: ${vacios.map(p => p.codigoEtiqueta).join(', ')}.`
        );
    }

    // 1. Marcar los packs como DESEMPACADO
    await Pack.update({ estado: 'DESEMPACADO' }, { where: { idPack: idsPack }, transaction: t });

    // 2. Vaciar el registro de stock de cada pack (queda como historial). Son las mismas
    //    filas que se bloquearon arriba, así que si el número no coincide algo cambió por
    //    debajo y la tanda entera se revierte (§9).
    const vaciadas = await vaciarStockDePacks(idsPack, idPdv, t);
    if (vaciadas !== filasStock.length) {
        throw new TrasladoRechazadoError('Alguno de los paquetes dejó de estar disponible en esta tienda.', { status: 409 });
    }

    // 3. Crear un registro de stock por cada línea de producto de cada pack
    await Stock.bulkCreate(
        detalles.map(dp => ({
            idPuntoVenta:      idPdv,
            idProducto:        dp.idProducto,
            idPack:            null,
            cantidadExistente: dp.cantidad,
            cantidadOriginal:  dp.cantidad,
            valorUnidad:       dp.valorUnidad || 0,
            estadoInterno:     'SUELTO'
        })),
        { transaction: t }
    );

    return packs.length;
}

const getPerfilProducto = async (req, res) => {
    const idPdv   = req.idPuntoDeVenta;
    const { idProducto } = req.params;

    try {
        const producto = await Productos.findOne({
            where: { idProducto },
            include: [{ model: Imagenes, as: 'imagenes', required: false }]
        });
        if (!producto) return res.redirect('/store/inventario/lista');

        // Stock SUELTO agrupado por tienda (registros con idProducto directo)
        const stockRows = await Stock.findAll({
            where: { idProducto },
            attributes: ['idPuntoVenta', [fn('SUM', col('cantidadExistente')), 'total']],
            group: ['idPuntoVenta'],
            raw: true
        });

        // Stock en packs CERRADOS: Stock.idProducto es null, se resuelve via DetallesPack
        const detallesPorPack = await DetallesPack.findAll({
            where: { idProducto },
            attributes: ['idPack', 'cantidad'],
            raw: true
        });

        let packStockExtra = {};
        if (detallesPorPack.length) {
            const packIdList = [...new Set(detallesPorPack.map(dp => dp.idPack))];
            const cantPorPack = Object.fromEntries(detallesPorPack.map(dp => [dp.idPack, dp.cantidad]));

            const packStocks = await Stock.findAll({
                where: { idPack: { [Op.in]: packIdList }, cantidadExistente: { [Op.gt]: 0 } },
                attributes: ['idPuntoVenta', 'idPack', 'cantidadExistente'],
                raw: true
            });

            for (const ps of packStocks) {
                if (!ps.idPuntoVenta) continue;
                const units = (parseInt(ps.cantidadExistente) || 0) * (parseInt(cantPorPack[ps.idPack]) || 0);
                packStockExtra[ps.idPuntoVenta] = (packStockExtra[ps.idPuntoVenta] || 0) + units;
            }
        }

        const allPdvIds = [...new Set([
            ...stockRows.map(r => r.idPuntoVenta),
            ...Object.keys(packStockExtra)
        ])].filter(Boolean);

        let pdvMap = {};
        if (allPdvIds.length) {
            const pdvs = await PuntosDeVenta.findAll({
                where: { idPuntoDeVenta: { [Op.in]: allPdvIds } },
                attributes: ['idPuntoDeVenta', 'nombreComercial', 'tipo'],
                raw: true
            });
            pdvMap = Object.fromEntries(pdvs.map(p => [p.idPuntoDeVenta, p]));
        }

        const stockPdvSet = new Set(stockRows.map(r => r.idPuntoVenta));
        const stockPorTienda = [
            ...stockRows.map(r => ({
                nombreComercial: pdvMap[r.idPuntoVenta]?.nombreComercial || '—',
                tipo:            pdvMap[r.idPuntoVenta]?.tipo            || '—',
                total:           (parseInt(r.total) || 0) + (packStockExtra[r.idPuntoVenta] || 0),
                esTiendaActual:  r.idPuntoVenta === idPdv
            })),
            ...Object.entries(packStockExtra)
                .filter(([pdvId]) => pdvId && !stockPdvSet.has(pdvId))
                .map(([pdvId, packTotal]) => ({
                    nombreComercial: pdvMap[pdvId]?.nombreComercial || '—',
                    tipo:            pdvMap[pdvId]?.tipo            || '—',
                    total:           packTotal,
                    esTiendaActual:  pdvId === idPdv
                }))
        ].sort((a, b) => b.esTiendaActual - a.esTiendaActual);

        const cantidadActual = stockPorTienda.find(r => r.esTiendaActual)?.total || 0;

        const BODEGA_VIRTUAL_ID = '00000000-0000-0000-0000-000000000000';
        const destinos = idPdv ? await PuntosDeVenta.findAll({
            where: { idPuntoDeVenta: { [Op.notIn]: [idPdv, BODEGA_VIRTUAL_ID] } },
            attributes: ['idPuntoDeVenta', 'nombreComercial'],
            order: [['nombreComercial', 'ASC']],
            raw: true
        }) : [];

        return res.render('./tienda/inventario/perfilProducto', {
            pagina:         producto.nombreProducto,
            currentPath:    '/inventario/lista',
            producto:       producto.toJSON(),
            stockPorTienda,
            cantidadActual,
            destinos,
            r2Url:          `${process.env.R2_PUBLIC_URL}/productos/`
        });
    } catch (e) {
        console.error('getPerfilProducto:', e);
        return res.redirect('/store/inventario/lista');
    }
};

// ─── BUSCAR PRODUCTO POR SKU (nuevo traslado) ────────────────────────────────
const buscarProductoPorSKU = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { sku } = req.query;
    if (!sku) return res.json({ success: false });
    try {
        const producto = await Productos.findOne({
            where: { sku: sku.trim().toUpperCase() },
            attributes: ['idProducto', 'nombreProducto', 'sku']
        });
        if (!producto) return res.json({ success: false, mensaje: 'Producto no encontrado.' });

        const stockRows = await Stock.findAll({
            where: { idProducto: producto.idProducto, idPuntoVenta: idPdv }
        });
        const stockDisponible = stockRows.reduce((sum, s) => sum + parseFloat(s.cantidadExistente || 0), 0);

        return res.json({
            success: true,
            idProducto:      producto.idProducto,
            nombreProducto:  producto.nombreProducto,
            sku:             producto.sku,
            stockDisponible
        });
    } catch (e) {
        return res.status(500).json({ success: false });
    }
};

export {
    getInventarioLista,
    getInventarioJSON,
    desempacarPackAPI,
    getPerfilProducto,
    buscarProductoPorSKU
};
