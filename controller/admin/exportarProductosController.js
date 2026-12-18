// Export de productos a Excel (con los campos que se pueden elegir).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { XLS } from '../../helpers/estilosXls.js';
import { PuntosDeVenta, Categorias, Productos, Stock, Familia } from '../../models/index.js';
import { Op, fn, col } from 'sequelize';
import ExcelJS from 'exceljs';
import { tituloLista } from '../../helpers/textoLista.js';
import { condicionesListadoProductos } from '../../helpers/listadoProductos.js';
import { FORMATO_PESOS, TANDA_EXPORT, crearAyudasHoja } from '../../helpers/ayudasHojaExcel.js';

// ── EXPORTAR PRODUCTOS A EXCEL ───────────────────────────────────────────────
// Campos que el operador puede prender o apagar en la ventana de exportación
// (src/js/exportarProductos.js los recibe de la vista: una sola lista). SKU y nombre van
// siempre: sin ellos una fila no identifica nada. El costo arranca apagado: es un dato
// interno y un Excel se reenvía con facilidad.
const CAMPOS_EXPORTAR_PRODUCTOS = [
    { clave: 'familia',      grupo: 'Catálogo',   etiqueta: 'Familia',                porDefecto: true },
    { clave: 'categorias',   grupo: 'Catálogo',   etiqueta: 'Categorías',             porDefecto: true },
    { clave: 'ean',          grupo: 'Catálogo',   etiqueta: 'Código de barras (EAN)', porDefecto: false },
    { clave: 'estado',       grupo: 'Catálogo',   etiqueta: 'Estado y publicación web', porDefecto: true },
    { clave: 'precios',      grupo: 'Precios',    etiqueta: 'Precios de venta',       porDefecto: true,  detalle: 'Público, mayorista y mayorista surtido' },
    { clave: 'costo',        grupo: 'Precios',    etiqueta: 'Costo',                  porDefecto: false, detalle: 'Dato interno: cuidado al compartir el archivo' },
    { clave: 'stock',        grupo: 'Inventario', etiqueta: 'Stock total',            porDefecto: true },
    { clave: 'stockTiendas', grupo: 'Inventario', etiqueta: 'Stock por tienda',       porDefecto: false, detalle: 'Una columna por punto de venta' },
    { clave: 'creado',       grupo: 'Inventario', etiqueta: 'Fecha de creación',      porDefecto: false }
];

// GET /admin/inventario/exportar?alcance=filtrados|todos&campos=a,b,c&<filtros del listado>
// Un .xlsx en streaming (CLAUDE.md §2, §11): los productos se piden de a tandas, se
// escriben y se descartan; el archivo nunca existe completo en memoria.
const exportarProductos = async (req, res) => {
    const todos = req.query.alcance === 'todos';
    const pedidos = new Set(String(req.query.campos || '').split(',').map(c => c.trim()));
    const campos = new Set(CAMPOS_EXPORTAR_PRODUCTOS.filter(c => pedidos.has(c.clave)).map(c => c.clave));
    const where = todos ? {} : condicionesListadoProductos(req.query);

    let wb;
    try {
        const idFamiliaFiltro = String(req.query.familia || '').trim();
        const [cantidad, categorias, puntos, familiaFiltro] = await Promise.all([
            Productos.count({ where }),
            Categorias.findAll({ attributes: ['idCategoria', 'nombreCategoria'], raw: true }),
            campos.has('stockTiendas')
                ? PuntosDeVenta.findAll({ attributes: ['idPuntoDeVenta', 'nombreComercial'], order: [['nombreComercial', 'ASC']], raw: true })
                : [],
            !todos && idFamiliaFiltro ? Familia.findByPk(idFamiliaFiltro, { attributes: ['nombreFamilia'], raw: true }) : null
        ]);
        const nombreCategoria = Object.fromEntries(categorias.map(c => [String(c.idCategoria), tituloLista(c.nombreCategoria)]));

        // Qué abarca el archivo, dicho en palabras: dos exportaciones con filtros distintos
        // son indistinguibles una vez descargadas si el archivo no lo dice.
        const q = req.query;
        const filtros = todos ? [] : [
            q.busqueda?.trim() && `Búsqueda “${q.busqueda.trim()}”`,
            parseInt(q.categoria) > 0 && `Categoría ${nombreCategoria[String(parseInt(q.categoria))] || q.categoria}`,
            familiaFiltro && `Familia ${tituloLista(familiaFiltro.nombreFamilia)}`,
            q.estado === '1' && 'Solo activos', q.estado === '0' && 'Solo inactivos',
            q.web === 'true' && 'Publicados en la web', q.web === 'false' && 'No publicados en la web'
        ].filter(Boolean);

        // ── Columnas según los campos elegidos ──
        const cols = [
            { key: 'sku',    titulo: 'SKU',      ancho: 16, tipo: 'mono' },
            { key: 'nombre', titulo: 'Producto', ancho: 42, tipo: 'fuerte' },
            ...(campos.has('familia')    ? [{ key: 'familia', titulo: 'Familia', ancho: 24 }] : []),
            ...(campos.has('categorias') ? [{ key: 'categorias', titulo: 'Categorías', ancho: 30 }] : []),
            ...(campos.has('ean')        ? [{ key: 'ean', titulo: 'EAN', ancho: 17, tipo: 'mono' }] : []),
            ...(campos.has('estado')     ? [{ key: 'activo', titulo: 'Estado', ancho: 11, tipo: 'estado' },
                                            { key: 'web', titulo: 'Web', ancho: 8, tipo: 'centro' }] : []),
            ...(campos.has('precios')    ? [{ key: 'publico', titulo: 'Precio público', ancho: 16, tipo: 'pesos' },
                                            { key: 'mayorista', titulo: 'Mayorista', ancho: 15, tipo: 'pesos' },
                                            { key: 'surtido', titulo: 'Mayorista surtido', ancho: 18, tipo: 'pesos' }] : []),
            ...(campos.has('costo')      ? [{ key: 'costo', titulo: 'Costo', ancho: 14, tipo: 'pesos' }] : []),
            ...(campos.has('stock')      ? [{ key: 'stock', titulo: 'Stock total', ancho: 12, tipo: 'entero' }] : []),
            ...puntos.map(pv => ({ key: `pv_${pv.idPuntoDeVenta}`, titulo: tituloLista(pv.nombreComercial), ancho: 14, tipo: 'entero' })),
            ...(campos.has('creado')     ? [{ key: 'creado', titulo: 'Creado', ancho: 13, tipo: 'fecha' }] : [])
        ];
        // La cabecera del informe reparte cuatro casillas: con menos columnas, se ensancha.
        const anchoHoja = Math.max(cols.length, 4);

        const ahora = new Date();
        const fecha = ahora.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });
        const hora  = ahora.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });
        const dia   = ahora.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });   // AAAA-MM-DD

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="productos-${todos ? 'todos' : 'filtrados'}-${dia}.xlsx"`);
        res.setHeader('X-Exportacion-Productos', String(cantidad));
        // Mismo blindaje del stream que exportarMovimientosCuenta: un 'error' sin oyente en
        // la respuesta tumba el proceso, y con el stream roto `commit()` no resuelve nunca.
        res.on('error', (err) => console.error('exportarProductos: stream cortado ·', err.code || err.message));

        wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
        wb.creator = 'Grupo GH';
        wb.created = ahora;
        const FILA_TITULOS = 7;   // banner, título, vacía, dos de casillas, vacía → títulos
        const ws = wb.addWorksheet('Productos', {
            views: [{ state: 'frozen', ySplit: FILA_TITULOS, xSplit: 2 }],   // SKU y producto quedan fijos
            pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
        });
        ws.columns = [
            ...cols.map(c => ({ key: c.key, width: c.ancho })),
            ...Array.from({ length: anchoHoja - cols.length }, (_, i) => ({ key: `relleno${i}`, width: 14 }))
        ];
        const { banda, casillas } = crearAyudasHoja(ws, anchoHoja);

        banda(`INVENTARIO  ·  ${todos ? 'TODOS LOS PRODUCTOS' : 'PRODUCTOS FILTRADOS'}  ·  ${cantidad === 1 ? '1 producto' : `${cantidad.toLocaleString('es-CO')} productos`}`, {
            font: { name: 'Calibri', size: 9, bold: true, color: { argb: XLS.blanco } },
            fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.tinta } },
            alignment: { vertical: 'middle', indent: 1 }
        }, 22);
        banda('Productos', { font: { name: 'Calibri', size: 20, bold: true, color: { argb: XLS.tinta } }, alignment: { vertical: 'middle', indent: 1 } }, 32);
        ws.addRow([]).commit();
        casillas([
            { etiqueta: 'ALCANCE',   valor: todos ? 'Todo el catálogo' : 'Los filtrados en el listado' },
            { etiqueta: 'FILTROS',   valor: filtros.length ? filtros.join(' · ') : 'Ninguno', color: filtros.length ? XLS.tinta : XLS.apagado },
            { etiqueta: 'GENERADO',  valor: `${fecha}, ${hora}` },
            { etiqueta: 'PRODUCTOS', valor: cantidad, formato: '#,##0' }
        ]);
        ws.addRow([]).commit();

        const cabecera = ws.addRow(cols.map(c => c.titulo));
        cabecera.height = 22;
        cabecera.eachCell((celda, n) => {
            const tipo = cols[n - 1]?.tipo;
            celda.font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.blanco } };
            celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.encabezado } };
            celda.alignment = { vertical: 'middle', indent: 1, horizontal: ['pesos', 'entero'].includes(tipo) ? 'right' : ['centro', 'estado'].includes(tipo) ? 'center' : 'left' };
        });
        cabecera.commit();

        // ── Productos, de a tandas. Mismo desempate por id que el listado (CLAUDE.md §8). ──
        const pedirStock = campos.has('stock') || campos.has('stockTiendas');
        let escritas = 0;
        for (let offset = 0; ; offset += TANDA_EXPORT) {
            const tanda = await Productos.findAll({
                where,
                attributes: ['idProducto', 'sku', 'ean', 'nombreProducto', 'idCategoria', 'activo', 'web',
                    'precioVentaPublicoFinal', 'precioVentaMayorista', 'precioVentaMayoristaSurtido', 'costo', 'createdAt'],
                include: campos.has('familia') ? [{ model: Familia, as: 'familia', attributes: ['nombreFamilia'], required: false }] : [],
                order: [['nombreProducto', 'ASC'], ['idProducto', 'ASC']],
                limit: TANDA_EXPORT,
                offset
            });
            if (!tanda.length) break;

            // Stock de la tanda en una sola consulta agregada (CLAUDE.md §7).
            const stock = {};
            if (pedirStock) {
                const filas = await Stock.findAll({
                    where: { idProducto: { [Op.in]: tanda.map(p => p.idProducto) } },
                    attributes: ['idProducto', 'idPuntoVenta', [fn('SUM', col('cantidadExistente')), 'unidades']],
                    group: ['idProducto', 'idPuntoVenta'],
                    raw: true
                });
                for (const f of filas) {
                    const u = parseInt(f.unidades) || 0;
                    stock[f.idProducto] ??= { total: 0 };
                    stock[f.idProducto].total += u;
                    stock[f.idProducto][f.idPuntoVenta] = u;
                }
            }

            for (const p of tanda) {
                const st = stock[p.idProducto] || { total: 0 };
                const valores = {
                    sku: p.sku || '', nombre: tituloLista(p.nombreProducto || ''),
                    familia: tituloLista(p.familia?.nombreFamilia || ''),
                    categorias: String(p.idCategoria || '').split('|').map(id => nombreCategoria[id.trim()]).filter(Boolean).join(', '),
                    ean: p.ean || '',
                    activo: p.activo ? 'Activo' : 'Inactivo', web: p.web ? 'Sí' : 'No',
                    publico: parseFloat(p.precioVentaPublicoFinal) || 0,
                    mayorista: parseFloat(p.precioVentaMayorista) || 0,
                    surtido: parseFloat(p.precioVentaMayoristaSurtido) || 0,
                    costo: parseFloat(p.costo) || 0,
                    stock: st.total,
                    creado: p.createdAt ? new Date(p.createdAt) : null
                };
                puntos.forEach(pv => { valores[`pv_${pv.idPuntoDeVenta}`] = st[pv.idPuntoDeVenta] || 0; });

                const fila = ws.addRow(cols.map(c => valores[c.key] ?? ''));
                fila.height = 18;
                cols.forEach((c, i) => {
                    const celda = fila.getCell(i + 1);
                    celda.font = { name: c.tipo === 'mono' ? 'Consolas' : 'Calibri', size: c.tipo === 'mono' ? 9 : 10, bold: c.tipo === 'fuerte', color: { argb: c.tipo === 'mono' ? XLS.apagado : XLS.tinta } };
                    celda.alignment = { vertical: 'middle', indent: 1, horizontal: ['pesos', 'entero'].includes(c.tipo) ? 'right' : ['centro', 'estado'].includes(c.tipo) ? 'center' : 'left' };
                    celda.border = { bottom: { style: 'thin', color: { argb: XLS.borde } } };
                    if (escritas % 2 === 1) celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.zebra } };
                    if (c.tipo === 'pesos')  celda.numFmt = FORMATO_PESOS;
                    if (c.tipo === 'entero') celda.numFmt = '#,##0;[Red]-#,##0';
                    if (c.tipo === 'fecha')  celda.numFmt = 'dd/mm/yyyy';
                    // SKU y EAN como texto: hay códigos de solo dígitos y Excel se comería los
                    // ceros a la izquierda (mismo criterio que la planilla de códigos, §7).
                    if (c.tipo === 'mono')   celda.numFmt = '@';
                    if (c.tipo === 'estado') {
                        const activo = valores.activo === 'Activo';
                        celda.font = { name: 'Calibri', size: 10, bold: true, color: { argb: activo ? XLS.ingresoTinta : XLS.egresoTinta } };
                        celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: activo ? XLS.ingresoFondo : XLS.egresoFondo } };
                    }
                });
                fila.commit();
                escritas++;
            }
        }

        if (!escritas) {
            banda('No hay productos que coincidan con estos filtros.', {
                font: { name: 'Calibri', size: 10, italic: true, color: { argb: XLS.apagado } },
                alignment: { vertical: 'middle', indent: 1 }
            }, 22);
        } else {
            ws.autoFilter = { from: { row: FILA_TITULOS, column: 1 }, to: { row: FILA_TITULOS, column: cols.length } };
        }

        ws.commit();
        await wb.commit();
    } catch (error) {
        console.error('exportarProductos:', error);
        // Si el archivo ya empezó a salir no hay cómo cambiar la respuesta: se corta.
        if (!res.headersSent) return res.status(500).json({ success: false, mensaje: 'No se pudo generar el archivo.' });
        res.destroy(error);
    }
};

export {
    CAMPOS_EXPORTAR_PRODUCTOS,
    exportarProductos
};
