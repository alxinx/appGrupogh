// API pública del catálogo de la tienda web: configuración, categorías, catálogo, filtros, ficha de producto, páginas y puntos de venta.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { Op, fn, col, literal } from 'sequelize';
import { BannersWeb, CenefasWeb, SeccionesWeb, PopupWeb, EtiquetasWeb, Categorias, Productos, Imagenes, Stock, Atributos, VariacionesProducto, DetallesFactura, FacturaClientes, PaginasWeb, PuntosDeVenta, Familia } from '../../models/index.js';
import { SOPORTE_WHATSAPP } from '../../config/marca.js';
import { paginaPedida } from '../../helpers/helpers.js';
import { TIPOS_PUNTO_VENDIBLE, COLUMNAS_FOTO, fotosWeb, idsDeAtributos, sqlProductosConAtributo } from '../../helpers/catalogoWeb.js';

// Clave laxa para emparejar nombres de color escritos distinto: sin tildes, sin espacios
// ni signos, en mayúsculas. Así "Vino Tinto" y "Vinotinto" son lo mismo.
const claveColor = (texto) => String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]/g, '');

// Respaldo para un producto sin variación de COLOR: el color solo está en el nombre
// ("Top Berlin Vino Tinto"). Como la familia es el nombre sin el color, lo que
// sobra al quitarle el prefijo de la familia ES el color de ese hermano.
// Si el producto tiene su variación de COLOR, ésa manda (ver getProducto).
const colorDesdeNombre = (nombreProducto, nombreFamilia) => {
    const claveFam = claveColor(nombreFamilia);
    if (!claveFam) return null;
    const palabras = String(nombreProducto || '').trim().split(/\s+/);
    // Se van consumiendo palabras del principio hasta cubrir el nombre de la familia;
    // el resto es el color. Compara por clave para tolerar guiones y dobles espacios.
    let acumulado = '';
    let i = 0;
    while (i < palabras.length && claveColor(acumulado).length < claveFam.length) {
        acumulado += ' ' + palabras[i];
        i++;
    }
    const resto = palabras.slice(i).join(' ')
        .replace(/^[\s\-–—:+/]+/, '')          // separadores sobrantes
        .replace(/^color(es)?\s+/i, '')        // "- Color Negro" → "Negro"
        .trim();
    return resto || null;
};

// GET /api/web/config
export const getConfig = async (req, res) => {
    try {
        const [banners, cenefas, secciones, popup, etiquetas] = await Promise.all([
            BannersWeb.findAll({
                where: { activo: true },
                attributes: ['idBanner', 'titulo', 'subtitulo', 'textoBoton', 'linkBoton', 'imagenUrl', 'imagenMovilUrl', 'orden'],
                order: [['orden', 'ASC'], ['createdAt', 'DESC']]
            }),
            CenefasWeb.findAll({
                where: { activo: true },
                attributes: ['idCenefa', 'texto', 'link', 'colorFondo', 'colorTexto', 'animacion'],
                order: [['createdAt', 'ASC']]
            }),
            SeccionesWeb.findAll({
                where: { activo: true },
                attributes: ['idSeccion', 'titulo', 'imagenUrl', 'idCategoria', 'orden'],
                include: [{
                    model: Categorias,
                    as: 'categoria',
                    attributes: ['idCategoria', 'nombreCategoria'],
                    required: false
                }],
                order: [['orden', 'ASC']]
            }),
            PopupWeb.findOne({
                where: { activo: true },
                attributes: ['idPopup', 'titulo', 'imagenUrl', 'link', 'delaySegundos']
            }),
            EtiquetasWeb.findAll({
                where: { activo: true },
                attributes: ['idEtiqueta', 'nombre', 'tipo', 'script', 'posicion'],
                order: [['createdAt', 'ASC']]
            })
        ]);

        return res.json({
            banners,
            cenefas,
            secciones: secciones.map(s => s.toJSON()),
            popup: popup ? popup.toJSON() : null,
            etiquetas: etiquetas.map(e => e.toJSON()),
            wholesaleMinQty: parseInt(process.env.WHOLESALE_PRICE_MIN_PRODUCT) || 6,
            wholesaleGlobal: process.env.WHOLESALE_PRICE_GLOBAL !== 'false',
            // WhatsApp de soporte (config/marca.js): lo usa el registro de clientes para su
            // enlace de ayuda. Solo dígitos con indicativo; null si no está configurado.
            soporteWhatsapp: SOPORTE_WHATSAPP ? String(SOPORTE_WHATSAPP).replace(/\D/g, '') : null
        });
    } catch (e) {
        console.error('webApi.getConfig:', e);
        return res.status(500).json({ error: 'Error al obtener configuración' });
    }
};

// GET /api/web/categorias
export const getCategorias = async (req, res) => {
    try {
        const todas = await Categorias.findAll({
            where: { webActiva: true },
            attributes: ['idCategoria', 'nombreCategoria', 'tipo', 'idPadre', 'imagen', 'url'],
            order: [['nombreCategoria', 'ASC']]
        });

        // Contar productos por categoría padre
        const [conteoRows] = await Productos.sequelize.query(`
            SELECT idCategoria, COUNT(idProducto) AS total
            FROM PRODUCTOS WHERE activo = 1 AND web = 1
            GROUP BY idCategoria
        `);
        const mapaConteo = {};
        for (const row of conteoRows) {
            const padre = String(row.idCategoria).split('|')[0];
            if (!mapaConteo[padre]) mapaConteo[padre] = 0;
            mapaConteo[padre] += parseInt(row.total) || 0;
        }

        const subs = todas.filter(c => c.tipo === 'SUBCATEGORIA');
        const categorias = todas
            .filter(c => c.tipo === 'CATEGORIA')
            .map(c => ({
                idCategoria:     c.idCategoria,
                nombreCategoria: c.nombreCategoria,
                tipo:            c.tipo,
                idPadre:         c.idPadre,
                // Segmento de la URL de la categoria; null mientras no tenga uno cargado.
                slug:            c.url || null,
                // Portada de la categoria para el home; null si no le cargaron ninguna.
                imagen:          c.imagen || null,
                totalProductos:  mapaConteo[String(c.idCategoria)] ?? 0,
                subcategorias:   subs
                    .filter(s => s.idPadre === c.idCategoria)
                    .map(s => ({ idCategoria: s.idCategoria, nombreCategoria: s.nombreCategoria }))
            }));

        return res.json({ categorias });
    } catch (e) {
        console.error('webApi.getCategorias:', e);
        return res.status(500).json({ error: 'Error al obtener categorías' });
    }
};

// Top 10 productos más vendidos (unidades facturadas) en los últimos 30 días.
// Solo cuentan las facturas liquidadas: una factura pendiente todavía no es una venta
// cobrada, así que no debe empujar un producto al ranking (mismo criterio que el resto
// del sistema con FacturaClientes.estado).
// Es un ranking global del catálogo web, no depende de la página ni del filtro que
// esté viendo el comprador: el badge "Top en ventas" debe significar lo mismo en
// todas las vistas. Se cachea en memoria porque el catálogo se pagina y no tiene
// sentido recalcular el ranking en cada página.
const TOP_VENTAS_LIMITE = 10;

const TOP_VENTAS_TTL_MS = 10 * 60 * 1000;

let _topVentas = { ids: new Set(), expira: 0 };

async function obtenerTopVentas() {
    if (Date.now() < _topVentas.expira) return _topVentas.ids;

    const hace30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const filas = await DetallesFactura.findAll({
        where: { createdAt: { [Op.gte]: hace30 } },
        attributes: ['idProducto', [fn('SUM', col('cantidad')), 'total']],
        include: [
            {
                model: Productos,
                as: 'producto',
                attributes: [],
                where: { activo: true, web: true },
                required: true
            },
            {
                model: FacturaClientes,
                as: 'factura',
                attributes: [],
                where: { estado: 'liquidada' },
                required: true
            }
        ],
        group: ['DETALLES_FACTURA.idProducto'],
        order: [[literal('total'), 'DESC']],
        limit: TOP_VENTAS_LIMITE,
        raw: true
    });

    _topVentas = {
        ids: new Set(filas.map(r => r.idProducto)),
        expira: Date.now() + TOP_VENTAS_TTL_MS
    };
    return _topVentas.ids;
}

// GET /api/web/productos?categoria&q&orden&pagina&limite&talla&color&precioMin&precioMax
export const getCatalogo = async (req, res) => {
    try {
        const { categoria, subcategorias, q, orden = 'nombre_asc', pagina = '1', limite = '15', talla, color, precioMin, precioMax } = req.query;
        const page  = paginaPedida(pagina);
        const limit = Math.min(60, Math.max(1, parseInt(limite) || 15));
        const offset = (page - 1) * limit;

        const where = { activo: true, web: true };
        // idCategoria es una ruta tipo "padre|hijo" (STRING(50), ver models/Productos.js).
        // Sin `subcategorias` en la URL se mantiene el comportamiento de siempre: el padre
        // trae todo lo de abajo. Con el parámetro presente (aunque venga vacío) el filtro de
        // categorías del catálogo pasó a listar subcategorías por separado, así que solo
        // entran el padre "suelto" y las subcategorías que sigan marcadas.
        if (categoria) {
            const catId = String(categoria).replace(/\D/g, '');
            if (catId) {
                if (subcategorias !== undefined) {
                    const subIds = String(subcategorias).split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
                    const orConds = [{ idCategoria: catId }];
                    for (const subId of subIds) {
                        orConds.push({ idCategoria: `${catId}|${subId}` });
                        orConds.push({ idCategoria: { [Op.like]: `${catId}|${subId}|%` } });
                    }
                    where[Op.and] = [{ [Op.or]: orConds }];
                } else {
                    where[Op.and] = [
                        { [Op.or]: [{ idCategoria: catId }, { idCategoria: { [Op.like]: `${catId}|%` } }] }
                    ];
                }
            }
        }
        if (q) {
            const term = `%${q.trim()}%`;
            where[Op.or] = [
                { nombreProducto: { [Op.like]: term } },
                { sku:            { [Op.like]: term } },
                { tags:           { [Op.like]: term } },
                { descripcion:    { [Op.like]: term } }
            ];
        }

        // Precio range filter
        if (precioMin || precioMax) {
            const precioWhere = {};
            if (precioMin) precioWhere[Op.gte] = parseFloat(precioMin);
            if (precioMax) precioWhere[Op.lte] = parseFloat(precioMax);
            where.precioVentaPublicoFinal = precioWhere;
        }

        // Talla filter via VARIACION_PRODUCTO + ATRIBUTOS
        if (talla) {
            const [tallaRows] = await Atributos.sequelize.query(
                'SELECT idAtributo FROM ATRIBUTOS WHERE tipo = ? AND valor = ?',
                { replacements: ['TALLA', String(talla)] }
            );
            const tallaIds = tallaRows.map(r => r.idAtributo).filter(Boolean);
            if (!tallaIds.length) return res.json({ productos: [], total: 0, paginas: 0, paginaActual: page });
            where[Op.and] = [
                ...(where[Op.and] ?? []),
                literal(sqlProductosConAtributo(tallaIds))
            ];
        }

        // Color filter via VARIACION_PRODUCTO + ATRIBUTOS
        if (color) {
            const [colorRows] = await Atributos.sequelize.query(
                'SELECT idAtributo FROM ATRIBUTOS WHERE tipo = ? AND valor = ?',
                { replacements: ['COLOR', String(color)] }
            );
            const colorIds = colorRows.map(r => r.idAtributo).filter(Boolean);
            if (!colorIds.length) return res.json({ productos: [], total: 0, paginas: 0, paginaActual: page });
            where[Op.and] = [
                ...(where[Op.and] ?? []),
                literal(sqlProductosConAtributo(colorIds))
            ];
        }

        // Novedades: productos creados o actualizados en los últimos 30 días
        if (orden === 'nuevo') {
            const hace30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
            where[Op.and] = [
                ...(where[Op.and] ?? []),
                { [Op.or]: [{ createdAt: { [Op.gte]: hace30 } }, { updatedAt: { [Op.gte]: hace30 } }] }
            ];
        }

        // Todos los criterios cierran con idProducto para que el orden sea TOTAL. Sin ese
        // desempate, las filas empatadas (14 productos comparten un mismo precio) quedan en
        // orden indefinido entre consultas, y con LIMIT/OFFSET el scroll infinito recibe el
        // mismo producto en dos páginas — de ahí el "two children with the same key" del front.
        const DESEMPATE = ['idProducto', 'ASC'];

        // Lo que hay en existencia va primero. Un agotado encabezando la búsqueda o la
        // vitrina del home es tráfico que se pierde: la clienta entra, ve "sin stock" y se
        // va. Es un criterio binario (hay / no hay), no un orden por cantidad: entre dos
        // productos disponibles manda el criterio que eligió la clienta.
        //
        // Va como subconsulta y no con el mapa de stock de más abajo porque ese mapa se
        // arma DESPUÉS de paginar: ordenar en JS solo reacomodaría los 15 de la página,
        // dejando los disponibles de la página 3 igual de escondidos.
        //
        // Mismo alcance de stock que usa el resto del catálogo (TIPOS_PUNTO_VENDIBLE) y
        // se respeta el borrado lógico de PUNTO_DE_VENTA: el stock de una tienda cerrada
        // no es vendible.
        const DISPONIBLE_PRIMERO = literal(`(
            SELECT COALESCE(SUM(s.cantidadExistente), 0)
            FROM STOCKS s
            INNER JOIN PUNTO_DE_VENTA pv ON pv.idPuntoDeVenta = s.idPuntoVenta
            WHERE s.idProducto = PRODUCTOS.idProducto
              AND pv.tipo IN (${TIPOS_PUNTO_VENDIBLE.map(t => `'${t}'`).join(', ')})
              AND pv.deletedAt IS NULL
        ) > 0 DESC`);
        const ordenMap = {
            'nombre_asc': [
                // Suma de unidades vendidas en los últimos 30 días
                literal(`(
                    SELECT COALESCE(SUM(df.cantidad), 0)
                    FROM DETALLES_FACTURA df
                    WHERE df.idProducto = PRODUCTOS.idProducto
                    AND df.createdAt >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                ) DESC`),
                ['nombreProducto', 'ASC'],
                DESEMPATE
            ],
            'nombre_desc': [['nombreProducto', 'DESC'], DESEMPATE],
            'precio_asc':  [['precioVentaPublicoFinal', 'ASC'], DESEMPATE],
            'precio_desc': [['precioVentaPublicoFinal', 'DESC'], DESEMPATE],
            'nuevo':       [['createdAt', 'DESC'], DESEMPATE]
        };
        // Se prioriza el stock al buscar (`q`) y en las vitrinas del home, que piden
        // `orden=nuevo`. Un orden explícito por precio se respeta tal cual: si la clienta
        // pidió "de menor a mayor", el primero tiene que ser el más barato.
        const priorizarDisponibles = Boolean(q) || orden === 'nuevo';
        const order = [
            ...(priorizarDisponibles ? [DISPONIBLE_PRIMERO] : []),
            ...(ordenMap[orden] ?? ordenMap['nombre_asc'])
        ];

        const { count, rows } = await Productos.findAndCountAll({
            where,
            attributes: ['idProducto', 'nombreProducto', 'slug', 'precioVentaPublicoFinal', 'precioVentaMayorista', 'idCategoria'],
            include: [{
                model: Imagenes,
                as: 'imagenes',
                attributes: COLUMNAS_FOTO,
                where: { tipo: 'principal' },
                required: false,
                limit: 1
            }],
            order,
            limit,
            offset,
            distinct: true
        });

        // Stock global por producto
        const ids = rows.map(p => p.idProducto);
        const topVentas = await obtenerTopVentas();
        let mapaStock = {};
        let mapaVentas = {};
        if (ids.length) {
            const hace30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
            const [stocks, ventas] = await Promise.all([
                Stock.findAll({
                    where: { idProducto: { [Op.in]: ids } },
                    attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'total']],
                    include: [{
                        model: PuntosDeVenta,
                        as: 'ubicacion',
                        attributes: [],
                        where: { tipo: { [Op.in]: TIPOS_PUNTO_VENDIBLE } },
                        required: true
                    }],
                    group: ['idProducto'],
                    raw: true
                }),
                DetallesFactura.findAll({
                    where: { idProducto: { [Op.in]: ids }, createdAt: { [Op.gte]: hace30 } },
                    attributes: ['idProducto', [fn('SUM', col('cantidad')), 'total']],
                    group: ['idProducto'],
                    raw: true
                })
            ]);
            mapaStock  = Object.fromEntries(stocks.map(r => [r.idProducto, parseInt(r.total) || 0]));
            mapaVentas = Object.fromEntries(ventas.map(r => [r.idProducto, parseFloat(r.total) || 0]));
        }

        const productos = rows.map(p => {
            const [foto] = fotosWeb(p.imagenes);
            return {
                idProducto:       p.idProducto,
                nombreProducto:   p.nombreProducto,
                slug:             p.slug,
                precio:           parseFloat(p.precioVentaPublicoFinal) || 0,
                precioMayorista:  parseFloat(p.precioVentaMayorista)    || 0,
                idCategoria:      p.idCategoria,
                imagen:           foto?.url   ?? null,
                imagenAncho:      foto?.ancho ?? null,
                imagenAlto:       foto?.alto  ?? null,
                stockGlobal:      mapaStock[p.idProducto]  ?? 0,
                unidadesVendidas: mapaVentas[p.idProducto] ?? 0,
                esTopVentas:      topVentas.has(p.idProducto)
            };
        });

        return res.json({
            productos,
            total:        count,
            paginas:      Math.ceil(count / limit),
            paginaActual: page
        });
    } catch (e) {
        console.error('webApi.getCatalogo:', e);
        return res.status(500).json({ error: 'Error al obtener catálogo' });
    }
};

// GET /api/web/filtros — mismos params que getCatalogo para reflejar productos filtrados
export const getFiltros = async (req, res) => {
    try {
        const { categoria, subcategorias, q, orden, talla, precioMin, precioMax } = req.query;

        const conds = ['p.activo = 1', 'p.web = 1'];
        const replacements = [];

        // Mismo criterio que getCatalogo: sin `subcategorias` en la URL, el padre trae todo
        // lo de abajo; con el parámetro presente, solo el padre "suelto" y las subcategorías
        // que sigan marcadas. Va con `?` posicionales y ANTES que los demás push() de abajo
        // para no desalinear el orden de los replacements.
        if (categoria) {
            const catId = String(categoria).replace(/\D/g, '');
            if (catId) {
                if (subcategorias !== undefined) {
                    const subIds = String(subcategorias).split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
                    const orParts = ['p.idCategoria = ?'];
                    replacements.push(catId);
                    for (const subId of subIds) {
                        orParts.push('p.idCategoria = ?', 'p.idCategoria LIKE ?');
                        replacements.push(`${catId}|${subId}`, `${catId}|${subId}|%`);
                    }
                    conds.push(`(${orParts.join(' OR ')})`);
                } else {
                    conds.push('(p.idCategoria = ? OR p.idCategoria LIKE ?)');
                    replacements.push(catId, `${catId}|%`);
                }
            }
        }
        if (q) {
            const term = `%${q.trim()}%`;
            conds.push(`(p.nombreProducto LIKE ? OR p.sku LIKE ? OR p.tags LIKE ? OR p.descripcion LIKE ?)`);
            replacements.push(term, term, term, term);
        }
        if (orden === 'nuevo') {
            conds.push(`(p.createdAt >= DATE_SUB(NOW(), INTERVAL 30 DAY) OR p.updatedAt >= DATE_SUB(NOW(), INTERVAL 30 DAY))`);
        }
        if (precioMin) { conds.push(`p.precioVentaPublicoFinal >= ?`); replacements.push(parseFloat(precioMin)); }
        if (precioMax) { conds.push(`p.precioVentaPublicoFinal <= ?`); replacements.push(parseFloat(precioMax)); }
        if (talla) {
            const [tallaRows] = await Atributos.sequelize.query(
                'SELECT idAtributo FROM ATRIBUTOS WHERE tipo = ? AND valor = ?',
                { replacements: ['TALLA', String(talla)] }
            );
            const ids = tallaRows.map(r => r.idAtributo).filter(Boolean);
            if (!ids.length) return res.json({ tallas: [], colores: [], precioMin: 0, precioMax: 0 });
            conds.push(sqlProductosConAtributo(ids, 'p.idProducto'));
        }

        const where = conds.join(' AND ');

        const [atribRows] = await Atributos.sequelize.query(`
            SELECT DISTINCT a.idAtributo, a.tipo, a.valor, a.codigo1, a.codigo2
            FROM ATRIBUTOS a
            INNER JOIN VARIACION_PRODUCTO vp ON FIND_IN_SET(a.idAtributo, REPLACE(vp.idAtributos, '|', ','))
            INNER JOIN PRODUCTOS p ON p.idProducto = vp.idProducto
            WHERE ${where}
            ORDER BY a.tipo, a.valor
        `, { replacements });

        const [[precioRow]] = await Atributos.sequelize.query(
            `SELECT MIN(precioVentaPublicoFinal) as minP, MAX(precioVentaPublicoFinal) as maxP FROM PRODUCTOS WHERE activo = 1 AND web = 1`
        );

        return res.json({
            tallas:    atribRows.filter(r => r.tipo === 'TALLA').map(r => ({ idAtributo: r.idAtributo, valor: r.valor })),
            colores:   atribRows.filter(r => r.tipo === 'COLOR').map(r => ({ idAtributo: r.idAtributo, valor: r.valor, codigo1: r.codigo1, codigo2: r.codigo2 ?? null })),
            precioMin: parseFloat(precioRow?.minP) || 0,
            precioMax: parseFloat(precioRow?.maxP) || 100000
        });
    } catch (e) {
        console.error('webApi.getFiltros:', e);
        return res.status(500).json({ error: 'Error al obtener filtros' });
    }
};

// GET /api/web/producto/:slug
export const getProducto = async (req, res) => {
    try {
        const { slug } = req.params;

        const producto = await Productos.findOne({
            where: {
                [Op.or]: [{ slug }, { idProducto: slug }],
                activo: true,
                web: true
            },
            attributes: [
                'idProducto', 'nombreProducto', 'slug', 'idCategoria', 'idFamilia',
                'precioVentaPublicoFinal', 'precioVentaMayorista', 'tax', 'sku', 'tags', 'descripcion', 'metaDescripcion'
            ],
            include: [{
                model: Imagenes,
                as: 'imagenes',
                attributes: COLUMNAS_FOTO,
                required: false
            }]
        });

        if (!producto) return res.status(404).json({ success: false, mensaje: 'Producto no encontrado' });

        // ── La familia completa ──────────────────────────────────────────────
        // Cada color de un artículo es un PRODUCTO aparte, con su propio stock, sus fotos y
        // su SKU; lo que los une es idFamilia. La ficha necesita a todos los hermanos para
        // ofrecer los colores sin cambiar de página.
        //
        // Todo lo que sigue se resuelve para la familia entera en un número FIJO de
        // consultas (3), no una por hermano — el producto abierto es uno más de la lista.
        const [hermanos, familiaRow] = producto.idFamilia
            ? await Promise.all([
                Productos.findAll({
                    where: { idFamilia: producto.idFamilia, activo: true, web: true },
                    attributes: ['idProducto', 'nombreProducto', 'slug', 'precioVentaPublicoFinal', 'precioVentaMayorista'],
                    include: [{ model: Imagenes, as: 'imagenes', attributes: COLUMNAS_FOTO, required: false }],
                    order: [['nombreProducto', 'ASC'], ['idProducto', 'ASC']]
                }),
                Familia.findByPk(producto.idFamilia, { attributes: ['nombreFamilia'], raw: true })
            ])
            : [[producto], null];

        // Paleta completa (tabla chica) para ponerle el color real al selector cuando el
        // nombre del color del producto se pueda emparejar con uno de ATRIBUTOS.
        const paleta = new Map(
            (await Atributos.findAll({ where: { tipo: 'COLOR' }, attributes: ['valor', 'codigo1'], raw: true }))
                .map(a => [claveColor(a.valor), a.codigo1])
        );
        const hexDeColor = (nombre) => {
            const clave = claveColor(nombre);
            if (!clave) return null;
            if (paleta.has(clave)) return paleta.get(clave);
            // "Rosado" no está en la paleta pero "Rosa" sí: se acepta el prefijo más largo.
            let mejor = null;
            for (const [k, hex] of paleta) {
                if (!hex || !(clave.startsWith(k) || k.startsWith(clave))) continue;
                if (!mejor || k.length > mejor.k.length) mejor = { k, hex };
            }
            return mejor?.hex ?? null;
        };

        const idsFamilia = hermanos.map(h => h.idProducto);

        // Stock por producto — solo puntos de venta vendibles (tienda + web), no bodega ni tránsito.
        const filasStock = await Stock.findAll({
            where: { idProducto: { [Op.in]: idsFamilia } },
            attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'total']],
            include: [{
                model: PuntosDeVenta,
                as: 'ubicacion',
                attributes: [],
                where: { tipo: { [Op.in]: TIPOS_PUNTO_VENDIBLE } },
                required: true
            }],
            // El alias de la tabla es el nombre del define ('STOCKS'), no el del modelo.
            group: ['STOCKS.idProducto'],
            raw: true
        });
        const stockPorProducto = new Map(filasStock.map(f => [f.idProducto, parseInt(f.total) || 0]));

        // Variaciones de toda la familia → ids de atributos únicos
        const variaciones = await VariacionesProducto.findAll({
            where: { idProducto: { [Op.in]: idsFamilia } },
            attributes: ['idProducto', 'idAtributos'],
            raw: true
        });
        const atributoIds = [...new Set(variaciones.flatMap(v => idsDeAtributos(v.idAtributos)))];

        const atributosPorId = new Map();
        if (atributoIds.length) {
            const atributos = await Atributos.findAll({
                where: { idAtributo: { [Op.in]: atributoIds } },
                attributes: ['idAtributo', 'tipo', 'valor', 'codigo1'],
                raw: true
            });
            atributos.forEach(a => atributosPorId.set(a.idAtributo, a));
        }

        // Atributos agrupados por producto, ya separados en color y talla.
        const atributosDeProducto = (idProducto) => {
            const vistos = new Set();
            const colores = [], tallas = [];
            for (const v of variaciones) {
                if (v.idProducto !== idProducto) continue;
                for (const id of idsDeAtributos(v.idAtributos)) {
                    const a = atributosPorId.get(id);
                    if (!a || vistos.has(id)) continue;
                    vistos.add(id);
                    if (a.tipo === 'COLOR')      colores.push({ idAtributo: id, valor: a.valor, codigo1: a.codigo1 });
                    else if (a.tipo === 'TALLA') tallas.push({ idAtributo: id, valor: a.valor });
                }
            }
            return { colores, tallas };
        };

        const stockGlobal = stockPorProducto.get(producto.idProducto) || 0;
        const { colores, tallas } = atributosDeProducto(producto.idProducto);

        // Dos hermanos pueden ser del mismo color en distinta talla (cada talla también es un
        // producto). Ahí el color solo no los distingue en el selector: se le suma la talla.
        const atributosFamilia = new Map(hermanos.map(h => [h.idProducto, atributosDeProducto(h.idProducto)]));
        const vecesColor = new Map();
        for (const { colores: [c] } of atributosFamilia.values()) {
            if (c) vecesColor.set(c.idAtributo, (vecesColor.get(c.idAtributo) || 0) + 1);
        }
        const etiquetaColor = (color, talla) => {
            const conTalla = vecesColor.get(color.idAtributo) > 1 && talla && !/^[uú]nica$/i.test(talla.valor);
            return conTalla ? `${color.valor} · ${talla.valor}` : color.valor;
        };

        // Nombre de categoría — idCategoria puede ser "padre|hijo", tomamos el hijo si existe
        const catId = parseInt(String(producto.idCategoria).split('|').pop()) || parseInt(producto.idCategoria);
        const categoriaObj = await Categorias.findByPk(catId, {
            attributes: ['nombreCategoria'],
            raw: true
        }).catch(() => null);

        const fotos = fotosWeb(producto.imagenes);
        return res.json({
            success: true,
            producto: {
                idProducto:     producto.idProducto,
                nombreProducto: producto.nombreProducto,
                slug:           producto.slug,
                idCategoria:    producto.idCategoria,
                categoria:      categoriaObj?.nombreCategoria ?? '',
                precio:          parseFloat(producto.precioVentaPublicoFinal) || 0,
                precioMayorista: parseFloat(producto.precioVentaMayorista) || 0,
                tax:             parseFloat(producto.tax) || 0,
                sku:            producto.sku,
                tags:           producto.tags,
                descripcion:    producto.descripcion,
                metaDescripcion: producto.metaDescripcion,
                imagenes:       fotos,
                imagen:         fotos[0]?.url   ?? null,
                imagenAncho:    fotos[0]?.ancho ?? null,
                imagenAlto:     fotos[0]?.alto  ?? null,
                stockGlobal,
                colores,
                tallas,
                idFamilia: producto.idFamilia,
                // Los hermanos de familia, el abierto incluido. El front arma con esto el
                // selector de color: cada entrada trae SU stock, SUS fotos y SU idProducto,
                // que es el que tiene que ir al carrito si el comprador cambia de color —
                // si se mandara el id del producto abierto se vendería el color equivocado.
                familia: familiaRow?.nombreFamilia ?? null,
                familiares: hermanos.map(h => {
                    const { colores: c, tallas: t } = atributosFamilia.get(h.idProducto);
                    const fotosHermano = fotosWeb(h.imagenes);
                    // La variación COLOR cargada manda; sin ella se deduce del nombre
                    // restándole el de la familia.
                    const nombreColor = c[0] ? etiquetaColor(c[0], t[0]) : colorDesdeNombre(h.nombreProducto, familiaRow?.nombreFamilia);
                    return {
                        idProducto:      h.idProducto,
                        nombreProducto:  h.nombreProducto,
                        slug:            h.slug,
                        precio:          parseFloat(h.precioVentaPublicoFinal) || 0,
                        precioMayorista: parseFloat(h.precioVentaMayorista) || 0,
                        imagen:          fotosHermano[0]?.url ?? null,
                        // Solo las URL: lo lee la versión del sitio anterior a `fotos`.
                        imagenes:        fotosHermano.map(i => i.url),
                        fotos:           fotosHermano,
                        stockGlobal:     stockPorProducto.get(h.idProducto) || 0,
                        color:           nombreColor,
                        colorHex:        c[0]?.codigo1 ?? hexDeColor(nombreColor),
                        colores:         c,
                        tallas:          t,
                        esActual:        h.idProducto === producto.idProducto
                    };
                })
            }
        });
    } catch (e) {
        console.error('webApi.getProducto:', e);
        return res.status(500).json({ error: 'Error al obtener producto' });
    }
};

// GET /api/web/pagina/:slug
export const getPaginaBySlug = async (req, res) => {
    try {
        const { slug } = req.params;
        const pagina = await PaginasWeb.findOne({
            where: { slug, activa: true },
            attributes: ['idPagina', 'nombrePagina', 'slug', 'contenido', 'tags']
        });
        if (!pagina) return res.status(404).json({ success: false, mensaje: 'Página no encontrada' });
        return res.json({ success: true, pagina: pagina.toJSON() });
    } catch (e) {
        console.error('webApi.getPaginaBySlug:', e);
        return res.status(500).json({ error: 'Error al obtener página' });
    }
};

// GET /api/web/puntos-venta
export const getPuntosVenta = async (req, res) => {
    try {
        const puntos = await PuntosDeVenta.findAll({
            where: { tipo: 'Punto de venta', activa: true },
            attributes: ['idPuntoDeVenta', 'nombreComercial', 'direccionPrincipal'],
            order: [['nombreComercial', 'ASC']]
        });
        return res.json({ puntos });
    } catch (e) {
        console.error('webApi.getPuntosVenta:', e);
        return res.status(500).json({ error: 'Error al obtener puntos de venta' });
    }
};
