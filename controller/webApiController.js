import { Op, fn, col, literal } from 'sequelize';
import { TIPOS_DOC_CLIENTE_NATURAL } from '../helpers/clientes.js';
import { descripcionCiiu } from '../helpers/ciiu.js';
import db from '../config/bd.js';
import {
    BannersWeb, CenefasWeb, SeccionesWeb, PopupWeb, EtiquetasWeb,
    Categorias, Productos, Imagenes, Stock, Atributos, VariacionesProducto, DetallesFactura, FacturaClientes,
    Interesados, PaginasWeb, PuntosDeVenta, VisitantesWeb, VisitasProducto,
    PedidosWeb, DetallesPedidoWeb, PagosPedidoWeb, Empleados, Traslados, DetalleTraslados,
    Clientes, ClientesTributario, ClientesUbicacion, Entidades, Familia,
    Departamentos, Municipios,
} from '../models/index.js';
import { getPublicKey, getCheckoutBaseUrl, generarFirmaIntegridad, verificarChecksumWebhook } from '../helpers/wompi.js';
import { crearConCodigo, siguienteNumero } from '../helpers/secuencias.js';
import { invalidarContadoresAdmin } from '../middlewares/adminMenuMiddleware.js';
import { Upload } from '@aws-sdk/lib-storage';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import s3Client from '../config/r2.js';
import { validarImagen, aWebp } from '../helpers/imagenSegura.js';
import { sincronizarReservas, demandaDeOtrosJson, ajustarPorStock, reconciliarPorVenta } from '../helpers/reservasCarrito.js';
import { idInteresDeTokenBaja } from '../helpers/bajaInteresados.js';
import { sendOrderConfirmation } from '../helpers/emailSes.js';
import { WEB_STORE_URL, LOGO_URL, NOMBRE_EMPRESA, SOPORTE_EMAIL, SOPORTE_WHATSAPP } from '../config/marca.js';
import { paginaPedida } from '../helpers/helpers.js';



// Tipos de documento aceptados en el checkout web, con el mismo vocabulario que CLIENTES
// y que el formulario de admin/clientes/nuevo. Una persona jurídica siempre es NIT.
// Mismo set que CLIENTES.tipoDocumento (ENUM) — faltaba PPT acá, así que un comprador con
// Permiso por Protección Temporal no podía pasar esta validación aunque el checkout no
// tuviera ningún otro problema.
// Mismos tipos que el formulario del panel para una persona natural (src/json/tipoIdentificacionPersonas.json).
const TIPOS_DOC_NATURAL = TIPOS_DOC_CLIENTE_NATURAL;
const TIPOS_DOC_JURIDICA = ['NIT'];

// Texto que ve el comprador cuando su documento ya estaba registrado con otro correo/teléfono.
// Los datos de CLIENTES mandan; el comprador no puede cambiarlos desde la web.
function mensajeDatosDifieren() {
    const contacto = SOPORTE_WHATSAPP || SOPORTE_EMAIL;
    return `Este documento ya estaba registrado con nosotros, pero con un correo o teléfono diferente al que ingresaste. Tu pedido se procesó con los datos que ya teníamos registrados. Si necesitás actualizarlos, comunicate con la tienda${contacto ? ` al ${contacto}` : ''}.`;
}

// Crea o actualiza el visitante anónimo (cookieId) con los datos de identificación recibidos.
async function upsertVisitante(cookieId, datos) {
    const [visitante] = await VisitantesWeb.findOrCreate({ where: { cookieId }, defaults: datos });
    await visitante.update({ ...datos, ultimaVisita: new Date() });
    return visitante;
}

const R2 = () => `${process.env.R2_PUBLIC_URL}/productos/`;

// Foto de portada de un producto, como URL absoluta de R2. Prefiere la marcada como
// 'principal' y cae en la primera de la galería; null si el producto no tiene ninguna.
const imagenPrincipal = (producto) => {
    const img = producto?.imagenes?.find(i => i.tipo === 'principal') || producto?.imagenes?.[0];
    return img ? `${R2()}${img.nombreImagen}` : null;
};

// Stock vendible desde la web: solo puntos de venta físicos + el punto "web" dedicado.
// Bodega (reserva/no lista para despacho) y Tránsito (mercancía en camino) no cuentan.
const TIPOS_PUNTO_VENDIBLE = ['Punto de venta', 'web'];

// Clave laxa para emparejar nombres de color escritos distinto: sin tildes, sin espacios
// ni signos, en mayúsculas. Así "Vino Tinto" y "Vinotinto" son lo mismo.
const claveColor = (texto) => String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]/g, '');

// Hoy NINGÚN producto tiene variación de tipo COLOR cargada: el color solo está en el
// nombre ("Top Berlin Vino Tinto"). Como la familia es el nombre sin el color, lo que
// sobra al quitarle el prefijo de la familia ES el color de ese hermano.
// Si algún día se cargan variaciones COLOR de verdad, ésas mandan (ver getProducto).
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
                literal(`idProducto IN (SELECT idProducto FROM VARIACION_PRODUCTO WHERE idAtributos IN (${tallaIds.join(',')}))`)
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
                literal(`idProducto IN (SELECT idProducto FROM VARIACION_PRODUCTO WHERE idAtributos IN (${colorIds.join(',')}))`)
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
                attributes: ['nombreImagen'],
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

        const r2 = R2();
        const productos = rows.map(p => {
            const img = p.imagenes?.[0]?.nombreImagen;
            return {
                idProducto:       p.idProducto,
                nombreProducto:   p.nombreProducto,
                slug:             p.slug,
                precio:           parseFloat(p.precioVentaPublicoFinal) || 0,
                precioMayorista:  parseFloat(p.precioVentaMayorista)    || 0,
                idCategoria:      p.idCategoria,
                imagen:           img ? `${r2}${img}` : null,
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
            conds.push(`p.idProducto IN (SELECT idProducto FROM VARIACION_PRODUCTO WHERE idAtributos IN (${ids.join(',')}))`);
        }

        const where = conds.join(' AND ');

        const [atribRows] = await Atributos.sequelize.query(`
            SELECT DISTINCT a.idAtributo, a.tipo, a.valor, a.codigo1, a.codigo2
            FROM ATRIBUTOS a
            INNER JOIN VARIACION_PRODUCTO vp ON CAST(vp.idAtributos AS UNSIGNED) = a.idAtributo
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
                'precioVentaPublicoFinal', 'precioVentaMayorista', 'tax', 'sku', 'tags', 'descripcion'
            ],
            include: [{
                model: Imagenes,
                as: 'imagenes',
                attributes: ['nombreImagen', 'tipo'],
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
                    include: [{ model: Imagenes, as: 'imagenes', attributes: ['nombreImagen', 'tipo'], required: false }],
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
        const atributoIds = [...new Set(variaciones.map(v => parseInt(v.idAtributos)).filter(Boolean))];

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
                const a = atributosPorId.get(parseInt(v.idAtributos));
                if (!a || vistos.has(a.idAtributo)) continue;
                vistos.add(a.idAtributo);
                if (a.tipo === 'COLOR')      colores.push({ idAtributo: a.idAtributo, valor: a.valor, codigo1: a.codigo1 });
                else if (a.tipo === 'TALLA') tallas.push({ idAtributo: a.idAtributo, valor: a.valor });
            }
            return { colores, tallas };
        };

        const stockGlobal = stockPorProducto.get(producto.idProducto) || 0;
        const { colores, tallas } = atributosDeProducto(producto.idProducto);

        // Nombre de categoría — idCategoria puede ser "padre|hijo", tomamos el hijo si existe
        const catId = parseInt(String(producto.idCategoria).split('|').pop()) || parseInt(producto.idCategoria);
        const categoriaObj = await Categorias.findByPk(catId, {
            attributes: ['nombreCategoria'],
            raw: true
        }).catch(() => null);

        const r2 = R2();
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
                imagenes:       producto.imagenes.map(i => ({ url: `${r2}${i.nombreImagen}`, tipo: i.tipo })),
                imagen:         producto.imagenes[0] ? `${r2}${producto.imagenes[0].nombreImagen}` : null,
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
                    const { colores: c, tallas: t } = atributosDeProducto(h.idProducto);
                    const imgs = (h.imagenes || []).map(i => `${r2}${i.nombreImagen}`);
                    // La variación COLOR cargada manda; si no hay (hoy no hay ninguna en la
                    // base), se deduce del nombre restándole el de la familia.
                    const nombreColor = c[0]?.valor ?? colorDesdeNombre(h.nombreProducto, familiaRow?.nombreFamilia);
                    return {
                        idProducto:      h.idProducto,
                        nombreProducto:  h.nombreProducto,
                        slug:            h.slug,
                        precio:          parseFloat(h.precioVentaPublicoFinal) || 0,
                        precioMayorista: parseFloat(h.precioVentaMayorista) || 0,
                        imagen:          imgs[0] ?? null,
                        imagenes:        imgs,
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

// GET /api/web/departamentos — para el select de departamento del checkout (envío a
// domicilio). Mismo listado que ya usa el admin, expuesto acá sin sesión.
export const getDepartamentosPublico = async (req, res) => {
    try {
        const departamentos = await Departamentos.findAll({
            attributes: ['id', 'nombre'],
            order: [['nombre', 'ASC']]
        });
        return res.json({ departamentos });
    } catch (e) {
        console.error('webApi.getDepartamentosPublico:', e);
        return res.status(500).json({ error: 'Error al obtener departamentos' });
    }
};

// GET /api/web/ciiu/:codigo — actividad económica de un código CIIU: la usa el registro
// público de clientes para llenar la descripción sola al escribir el código.
export const getCiiuPublico = (req, res) => {
    const descripcion = descripcionCiiu(req.params.codigo);
    // El catálogo casi nunca cambia: el navegador y Cloudflare guardan cada código un día y
    // la mayoría de las consultas no llegan a este servidor. Un código inexistente se guarda
    // solo 5 minutos, por si se corrige el catálogo.
    if (!descripcion) {
        res.set('Cache-Control', 'public, max-age=300');
        return res.status(404).json({ success: false, mensaje: 'No encontramos ese código CIIU.' });
    }
    res.set('Cache-Control', 'public, max-age=86400');
    return res.json({ success: true, codigo: req.params.codigo, descripcion });
};

// GET /api/web/municipios/:idDepartamento — cascada del select de municipio en el
// checkout, mismo criterio que /admin/json/municipios/:id pero sin sesión.
export const getMunicipiosPublico = async (req, res) => {
    try {
        const municipios = await Municipios.findAll({
            where: { departamento_id: req.params.idDepartamento },
            attributes: ['id', 'nombre'],
            order: [['nombre', 'ASC']]
        });
        return res.json({ municipios });
    } catch (e) {
        console.error('webApi.getMunicipiosPublico:', e);
        return res.status(500).json({ error: 'Error al obtener municipios' });
    }
};

// POST /api/web/interesado
export const postInteresado = async (req, res) => {
    try {
        const { nombreCliente, canalContacto, canal, producto, cookieId, consentimiento } = req.body;
        if (!nombreCliente?.trim() || !canalContacto || !canal?.trim() || !producto) {
            return res.status(400).json({ success: false, message: 'Faltan campos obligatorios' });
        }
        if (!['whatsapp', 'email'].includes(canalContacto)) {
            return res.status(400).json({ success: false, message: 'canalContacto inválido' });
        }
        await Interesados.create({
            nombreCliente: nombreCliente.trim(),
            canalContacto,
            canal: canal.trim(),
            producto,
        });

        // El aviso de "notificarme" solo autoriza ese contacto puntual; solo se liga a
        // remarketing (VisitantesWeb) si el visitante marcó explícitamente el consentimiento.
        if (cookieId && typeof cookieId === 'string' && consentimiento) {
            const datos = { nombre: nombreCliente.trim(), consentimiento: true, consentimientoFecha: new Date() };
            if (canalContacto === 'email') datos.email = canal.trim();
            if (canalContacto === 'whatsapp') datos.telefono = canal.trim();
            await upsertVisitante(cookieId, datos);
        }

        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.postInteresado:', e);
        return res.status(500).json({ success: false, message: 'Error al guardar' });
    }
};

// La página que ve el cliente al darse de baja desde el correo. Es del sitio público, no del
// correo: misma letra y tokens que grupoghweb (DM Sans, negro #0A0A0A, texto atenuado
// #767676 y el rosa #D4158F del hover, src/app/globals.css) y la misma composición que su
// página de "no encontrado". Los textos son fijos, nunca vienen de la petición.
function paginaBaja({ titulo, mensaje }) {
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${titulo} · ${NOMBRE_EMPRESA}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700;900&display=swap">
<style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 48px 20px;
           font-family: 'DM Sans', system-ui, sans-serif; background: #fff; color: #0A0A0A; text-align: center; }
    main { max-width: 28rem; }
    img { width: 72px; height: 72px; border-radius: 50%; margin-bottom: 28px; }
    h1 { margin: 0 0 12px; font-size: clamp(1.5rem, 4vw, 1.875rem); font-weight: 900; letter-spacing: -0.025em; line-height: 1.15; }
    p { margin: 0; font-size: 1rem; line-height: 1.6; color: #767676; }
    a { display: inline-block; margin-top: 32px; font-size: .875rem; font-weight: 700; color: rgba(10,10,10,.6);
        text-decoration: underline; text-underline-offset: 4px; transition: color .15s; }
    a:hover, a:focus-visible { color: #D4158F; }
    a:focus-visible { outline: 2px solid #D4158F; outline-offset: 4px; border-radius: 2px; }
</style>
</head>
<body>
<main>
    <img src="${LOGO_URL}" alt="${NOMBRE_EMPRESA}">
    <h1>${titulo}</h1>
    <p>${mensaje}</p>
    <a href="${WEB_STORE_URL}">Volver a la tienda</a>
</main>
</body>
</html>`;
}

// GET /api/web/interesado/baja?token=... — clic desde el correo de "producto disponible".
// Nunca distingue "token inválido" de "ya estaba dado de baja" con detalle: cualquier caso
// que no sea éxito responde el mismo mensaje genérico, no hay nada que un atacante pueda
// aprender probando tokens acá.
export const darDeBajaInteresado = async (req, res) => {
    try {
        const idInteres = idInteresDeTokenBaja(req.query.token);
        await Interesados.update({ activo: false }, { where: { idInteres, activo: true } });
        return res.status(200).send(paginaBaja({ titulo: 'Listo, te diste de baja', mensaje: 'No vas a recibir más avisos de este producto.' }));
    } catch (e) {
        return res.status(400).send(paginaBaja({ titulo: 'Este enlace ya no sirve', mensaje: `No es válido o ya expiró. Si sigues recibiendo avisos, escríbenos a ${SOPORTE_EMAIL}.` }));
    }
};

// POST /api/web/visitante/track — registra la visita anónima y, opcionalmente, la vista de un producto.
export const trackVisita = async (req, res) => {
    try {
        const { cookieId, idProducto, utmSource, utmMedium, utmCampaign, referrer } = req.body;
        if (!cookieId || typeof cookieId !== 'string') {
            return res.status(400).json({ success: false, message: 'cookieId requerido' });
        }

        const visitante = await upsertVisitante(cookieId, { utmSource, utmMedium, utmCampaign, referrer });

        if (idProducto) {
            const existe = await Productos.findByPk(idProducto, { attributes: ['idProducto'] });
            if (existe) {
                await VisitasProducto.create({ idProducto, idVisitante: visitante.idVisitante });
            }
        }

        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.trackVisita:', e);
        return res.status(500).json({ success: false, message: 'Error al registrar visita' });
    }
};

// POST /api/web/visitante/identificar — liga el cookieId anónimo a datos de contacto reales.
export const identificarVisitante = async (req, res) => {
    try {
        const { cookieId, nombre, email, telefono, consentimiento } = req.body;
        if (!cookieId || typeof cookieId !== 'string') {
            return res.status(400).json({ success: false, message: 'cookieId requerido' });
        }
        if (!email?.trim() && !telefono?.trim()) {
            return res.status(400).json({ success: false, message: 'Se requiere email o teléfono' });
        }

        const datos = {};
        if (nombre?.trim()) datos.nombre = nombre.trim();
        if (email?.trim()) datos.email = email.trim();
        if (telefono?.trim()) datos.telefono = telefono.trim();
        if (consentimiento) {
            datos.consentimiento = true;
            datos.consentimientoFecha = new Date();
        }

        await upsertVisitante(cookieId, datos);
        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.identificarVisitante:', e);
        return res.status(500).json({ success: false, message: 'Error al guardar' });
    }
};

// POST /api/web/pedidos — crea un pedido web (checkout). No procesa pago todavía
// (eso lo hace la integración con Wompi); solo deja el pedido en 'pendiente_pago'
// con precios y stock validados en el servidor, nunca confiando en lo que mande el cliente.
export const crearPedidoWeb = async (req, res) => {
    try {
        const {
            items, tipoEntrega, cookieId, metodoPago,
            email, telefono, nombreCliente, apellidoCliente, cedula,
            tipoPersona, tipoDocumento, digitoVerif, razonSocial, direccionFacturacion,
            direccion, apto, ciudad, departamento, idDepartamento, idMunicipio, notasEntrega,
            idPuntoVentaRecogida, idEntidadPagoQr
        } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'El carrito está vacío.' });
        }
        if (!['domicilio', 'tienda'].includes(tipoEntrega)) {
            return res.status(400).json({ success: false, message: 'Tipo de entrega inválido.' });
        }
        if (!['contraentrega', 'tarjeta', 'pse', 'nequi', 'qr'].includes(metodoPago)) {
            return res.status(400).json({ success: false, message: 'Método de pago inválido.' });
        }

        // Pago por QR: la entidad tiene que estar realmente habilitada en este momento.
        // No basta con que el cliente mande un id — podría venir de una página vieja o manipulada.
        let entidadQr = null;
        if (metodoPago === 'qr') {
            entidadQr = await Entidades.findOne({
                where: { idEntidad: idEntidadPagoQr, qrEnabled: true, qrStatus: 'active' },
                attributes: ['idEntidad', 'nombreEntidad']
            });
            if (!entidadQr) {
                return res.status(400).json({ success: false, message: 'El método de pago por QR no está disponible en este momento.' });
            }
        }
        if (!email?.trim() || !telefono?.trim() || !nombreCliente?.trim() || !apellidoCliente?.trim()) {
            return res.status(400).json({ success: false, message: 'Faltan datos de contacto.' });
        }
        if (items.some(i => !i.idProducto || !i.cantidad || Number(i.cantidad) <= 0)) {
            return res.status(400).json({ success: false, message: 'Hay productos con cantidad inválida.' });
        }

        // Ciudad/departamento del envío: si el checkout manda idDepartamento/idMunicipio
        // (select del DANE) se validan contra la base y el nombre a guardar sale de ahí,
        // nunca de lo que mande el cliente — mismo criterio que el resto de este endpoint
        // (precio, stock, entidad QR: todo se revalida en el servidor). Si no los manda
        // (checkout viejo, todavía en texto libre) se cae al validador anterior.
        let puntoRecogida = null;
        let ubicacionEnvio = null;
        if (tipoEntrega === 'domicilio') {
            if (!direccion?.trim()) {
                return res.status(400).json({ success: false, message: 'Faltan datos de la dirección de envío.' });
            }
            if (idDepartamento && idMunicipio) {
                const [deptoRow, munRow] = await Promise.all([
                    Departamentos.findByPk(idDepartamento, { attributes: ['id', 'nombre'] }),
                    Municipios.findByPk(idMunicipio, { attributes: ['id', 'nombre', 'departamento_id'] })
                ]);
                if (!deptoRow || !munRow || munRow.departamento_id !== deptoRow.id) {
                    return res.status(400).json({ success: false, message: 'Departamento o municipio inválido.' });
                }
                ubicacionEnvio = { idDepartamento: deptoRow.id, idMunicipio: munRow.id, departamento: deptoRow.nombre, ciudad: munRow.nombre };
            } else if (ciudad?.trim() && departamento?.trim()) {
                ubicacionEnvio = { idDepartamento: null, idMunicipio: null, departamento: departamento.trim(), ciudad: ciudad.trim() };
            } else {
                return res.status(400).json({ success: false, message: 'Faltan datos de la dirección de envío.' });
            }
        } else {
            if (!idPuntoVentaRecogida) {
                return res.status(400).json({ success: false, message: 'Faltan datos para recoger en tienda.' });
            }
            puntoRecogida = await PuntosDeVenta.findByPk(idPuntoVentaRecogida);
            if (!puntoRecogida) return res.status(400).json({ success: false, message: 'El punto de recogida no es válido.' });
        }

        // ── Identificación para facturación ──────────────────────────────────────
        // El número de documento es obligatorio siempre (no solo para recoger en tienda) — sin él
        // no se puede generar la factura electrónica cuando la tienda despache el pedido.
        const esEmpresa = tipoPersona === 'J';
        const tipoDoc = esEmpresa ? 'NIT' : (tipoDocumento || 'CC');
        const tiposValidos = esEmpresa ? TIPOS_DOC_JURIDICA : TIPOS_DOC_NATURAL;
        if (!tiposValidos.includes(tipoDoc)) {
            return res.status(400).json({ success: false, message: 'Tipo de documento inválido.' });
        }
        if (!cedula?.trim()) {
            return res.status(400).json({ success: false, message: 'El número de documento es obligatorio.' });
        }
        if (esEmpresa && !razonSocial?.trim()) {
            return res.status(400).json({ success: false, message: 'La razón social es obligatoria.' });
        }
        // La dirección se necesita para la factura. En domicilio se reusa la de envío;
        // en recogida en tienda hay que pedirla aparte.
        const direccionFactura = tipoEntrega === 'domicilio'
            ? direccion.trim()
            : direccionFacturacion?.trim();
        if (!direccionFactura) {
            return res.status(400).json({ success: false, message: 'La dirección de facturación es obligatoria.' });
        }

        // ¿El documento ya está registrado? Los datos de CLIENTES mandan sobre lo que digitó el
        // comprador (el visitante web no es una fuente confiable). Solo se detecta la diferencia
        // acá para poder avisarle al final; el cliente no se crea ni se actualiza todavía —
        // eso pasa únicamente cuando la pasarela confirma el pago.
        const clienteExistente = await Clientes.findOne({
            where: { numero_doc: cedula.trim() },
            attributes: ['idCliente', 'tipoDocumento', 'email', 'telefono']
        });
        const datosClienteDifieren = !!clienteExistente && (
            (clienteExistente.tipoDocumento || '') !== tipoDoc ||
            (clienteExistente.email || '').toLowerCase() !== email.trim().toLowerCase() ||
            (clienteExistente.telefono || '') !== telefono.trim()
        );

        // Productos reales (nunca confiar en nombre/precio que venga del cliente)
        const idsProductos = [...new Set(items.map(i => i.idProducto))];
        const productos = await Productos.findAll({
            where: { idProducto: { [Op.in]: idsProductos }, activo: true, web: true },
            // La imagen viaja en el mismo query (no una consulta por línea) porque el
            // correo de confirmación muestra la foto de cada producto.
            include: [{ model: Imagenes, as: 'imagenes', attributes: ['nombreImagen', 'tipo'], required: false }]
        });
        const productoPorId = Object.fromEntries(productos.map(p => [p.idProducto, p]));
        const faltante = items.find(i => !productoPorId[i.idProducto]);
        if (faltante) {
            return res.status(400).json({ success: false, message: 'Uno de los productos ya no está disponible.' });
        }

        // Stock vendible real (solo Punto de venta + web, no Bodega/Tránsito)
        const stockRows = await Stock.findAll({
            where: { idProducto: { [Op.in]: idsProductos } },
            attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'total']],
            include: [{
                model: PuntosDeVenta, as: 'ubicacion', attributes: [],
                where: { tipo: { [Op.in]: TIPOS_PUNTO_VENDIBLE } }, required: true
            }],
            group: ['idProducto'],
            raw: true
        });
        const stockPorProducto = Object.fromEntries(stockRows.map(r => [r.idProducto, parseInt(r.total) || 0]));

        const cantidadPorProducto = {};
        for (const item of items) {
            cantidadPorProducto[item.idProducto] = (cantidadPorProducto[item.idProducto] || 0) + Number(item.cantidad);
        }
        for (const [idProducto, cantidadPedida] of Object.entries(cantidadPorProducto)) {
            const disponible = stockPorProducto[idProducto] || 0;
            if (disponible < cantidadPedida) {
                return res.status(400).json({
                    success: false,
                    message: `"${productoPorId[idProducto].nombreProducto}" ya no tiene stock suficiente (disponible: ${disponible}).`
                });
            }
        }

        // Precio efectivo — mismo umbral mayorista que ya usa el frontend, recalculado en el servidor
        const wholesaleMin = parseInt(process.env.WHOLESALE_PRICE_MIN_PRODUCT) || 6;
        const wholesaleGlobal = process.env.WHOLESALE_PRICE_GLOBAL !== 'false';
        const totalUnidades = items.reduce((s, i) => s + Number(i.cantidad), 0);

        const detalles = items.map(item => {
            const producto = productoPorId[item.idProducto];
            const precioMayorista = parseFloat(producto.precioVentaMayorista) || 0;
            const esMayorista = wholesaleGlobal
                ? (wholesaleMin > 0 && totalUnidades >= wholesaleMin)
                : (wholesaleMin > 0 && Number(item.cantidad) >= wholesaleMin);
            const valorUnidad = esMayorista && precioMayorista > 0 ? precioMayorista : (parseFloat(producto.precioVentaPublicoFinal) || 0);
            const subTotal = valorUnidad * Number(item.cantidad);
            return {
                idProducto: item.idProducto,
                talla: item.talla || null,
                color: item.color || null,
                cantidad: item.cantidad,
                valorUnidad,
                subTotal
            };
        });

        const subtotal = detalles.reduce((s, d) => s + d.subTotal, 0);
        const envioCosto = 0; // el cálculo real de envío se define aparte
        const total = subtotal + envioCosto;

        let idVisitante = null;
        if (cookieId) {
            const visitante = await VisitantesWeb.findOne({ where: { cookieId } });
            idVisitante = visitante?.idVisitante ?? null;
        }

        const t = await db.transaction();
        try {
            // El número sale del contador de SECUENCIAS, que serializa a los checkouts
            // simultáneos con un bloqueo de fila. Antes se leía el último pedido con
            // ORDER BY createdAt DESC y se le sumaba 1: dos compras en el mismo segundo
            // calculaban el mismo número y la segunda moría con un 500 (con el cliente ya pagando).
            const numeroPedido = `GH-${await siguienteNumero('pedido_web', t)}`;

            const pedido = await PedidosWeb.create({
                numeroPedido,
                idVisitante,
                tipoEntrega,
                idPuntoVentaRecogida: tipoEntrega === 'tienda' ? idPuntoVentaRecogida : null,
                nombreCliente: nombreCliente.trim(),
                apellidoCliente: apellidoCliente.trim(),
                email: email.trim(),
                telefono: telefono.trim(),
                cedula: cedula.trim(),
                tipoPersona: esEmpresa ? 'J' : 'N',
                tipoDocumento: tipoDoc,
                digitoVerif: esEmpresa ? (digitoVerif?.trim() || null) : null,
                razonSocial: esEmpresa ? razonSocial.trim() : null,
                direccionFacturacion: direccionFactura,
                datosClienteDifieren,
                direccion: tipoEntrega === 'domicilio' ? direccion.trim() : null,
                apto: tipoEntrega === 'domicilio' ? (apto?.trim() || null) : null,
                ciudad: ubicacionEnvio?.ciudad || null,
                departamento: ubicacionEnvio?.departamento || null,
                idDepartamento: ubicacionEnvio?.idDepartamento || null,
                idMunicipio: ubicacionEnvio?.idMunicipio || null,
                notasEntrega: tipoEntrega === 'domicilio' ? (notasEntrega?.trim() || null) : null,
                metodoPago,
                idEntidadPagoQr: entidadQr?.idEntidad || null,
                subtotal,
                envio: envioCosto,
                descuento: 0,
                total,
                estado: 'pendiente_pago',
                fechaCambioEstado: new Date()
            }, { transaction: t });

            for (const d of detalles) {
                await DetallesPedidoWeb.create({ idPedido: pedido.idPedido, ...d }, { transaction: t });
            }

            await t.commit();

            // Aviso post-commit, en su propio try que solo loguea (CLAUDE.md §9): si esto
            // fallara sin este blindaje, el catch de abajo intentaría un rollback sobre una
            // transacción que ya se comprometió, y la respuesta nunca llegaría al cliente.
            try {
                await sendOrderConfirmation({
                    to: email.trim(),
                    nombreCliente: `${nombreCliente.trim()} ${apellidoCliente.trim()}`,
                    numeroPedido,
                    fecha: pedido.createdAt,
                    items: detalles.map(d => ({
                        nombreProducto: productoPorId[d.idProducto]?.nombreProducto || 'Producto',
                        imagen: imagenPrincipal(productoPorId[d.idProducto]),
                        talla: d.talla,
                        color: d.color,
                        cantidad: d.cantidad,
                        valorUnidad: d.valorUnidad,
                        subTotal: d.subTotal
                    })),
                    metodoPago,
                    entidadQr,
                    tipoEntrega,
                    direccion, apto, ciudad, departamento,
                    telefono: telefono.trim(),
                    puntoRecogida,
                    subtotal, envio: envioCosto, descuento: 0, total
                });
            } catch (e) {
                console.error('[crearPedidoWeb] no se pudo enviar la confirmación por correo:', e.message);
            }

            return res.json({
                success: true,
                idPedido: pedido.idPedido,
                numeroPedido: pedido.numeroPedido,
                total,
                avisoCliente: datosClienteDifieren ? mensajeDatosDifieren() : null
            });
        } catch (e) {
            await t.rollback();
            throw e;
        }
    } catch (e) {
        console.error('webApi.crearPedidoWeb:', e);
        return res.status(500).json({ success: false, message: 'Error al crear el pedido.' });
    }
};

// POST /api/web/pedidos/:idPedido/pago — genera el link firmado del Web Checkout de Wompi.
export const iniciarPagoWompi = async (req, res) => {
    try {
        const { idPedido } = req.params;
        const pedido = await PedidosWeb.findByPk(idPedido);
        if (!pedido) return res.status(404).json({ success: false, message: 'Pedido no encontrado.' });
        if (pedido.estado !== 'pendiente_pago') {
            return res.status(400).json({ success: false, message: 'Este pedido ya no está pendiente de pago.' });
        }

        const intentosPrevios = await PagosPedidoWeb.count({ where: { idPedido } });
        const referenciaWompi = intentosPrevios === 0 ? pedido.numeroPedido : `${pedido.numeroPedido}-${intentosPrevios + 1}`;
        const amountInCents = Math.round(parseFloat(pedido.total) * 100);

        await PagosPedidoWeb.create({
            idPedido,
            referenciaWompi,
            estado: 'PENDING',
            monto: pedido.total,
            metodoPago: pedido.metodoPago
        });

        const firma = generarFirmaIntegridad(referenciaWompi, amountInCents, 'COP');
        const redirectUrl = `${WEB_STORE_URL}/checkout/resultado?pedido=${pedido.numeroPedido}`;

        const params = new URLSearchParams({
            'public-key': getPublicKey(),
            currency: 'COP',
            'amount-in-cents': String(amountInCents),
            reference: referenciaWompi,
            'signature:integrity': firma,
            'redirect-url': redirectUrl,
            'customer-data:email': pedido.email
        });

        return res.json({ success: true, checkoutUrl: `${getCheckoutBaseUrl()}?${params.toString()}` });
    } catch (e) {
        console.error('webApi.iniciarPagoWompi:', e);
        return res.status(500).json({ success: false, message: 'Error al iniciar el pago.' });
    }
};

// GET /api/web/pedidos/:numeroPedido/estado — estado público del pedido (para la página de resultado del pago).
export const consultarEstadoPedido = async (req, res) => {
    try {
        const { numeroPedido } = req.params;
        const pedido = await PedidosWeb.findOne({
            where: { numeroPedido },
            attributes: ['idPedido', 'numeroPedido', 'estado', 'total', 'email', 'datosClienteDifieren']
        });
        if (!pedido) return res.status(404).json({ success: false, message: 'Pedido no encontrado.' });

        const ultimoPago = await PagosPedidoWeb.findOne({
            where: { idPedido: pedido.idPedido },
            order: [['createdAt', 'DESC']],
            attributes: ['estado']
        });

        return res.json({
            success: true,
            numeroPedido: pedido.numeroPedido,
            estadoPedido: pedido.estado,
            estadoPago: ultimoPago?.estado ?? null,
            total: pedido.total,
            email: pedido.email,
            avisoCliente: pedido.datosClienteDifieren ? mensajeDatosDifieren() : null
        });
    } catch (e) {
        console.error('webApi.consultarEstadoPedido:', e);
        return res.status(500).json({ success: false, message: 'Error al consultar el pedido.' });
    }
};

const ESTADOS_FINALES_WOMPI = ['APPROVED', 'DECLINED', 'VOIDED', 'ERROR'];

// Capitaliza igual que saveCliente (admin) y guardarCliente (POS), para que un cliente creado
// desde la web no quede escrito distinto a uno creado desde el panel.
const aTitulo = (s) => s
    ? s.trim().toLowerCase().replace(/\S+/g, w => w.charAt(0).toUpperCase() + w.slice(1))
    : null;

// Parte un nombre libre ("juan carlos") en los dos campos que usa CLIENTES, ya capitalizado.
function partirNombre(valor) {
    const partes = (valor || '').trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return [null, null];
    return [aTitulo(partes[0]), aTitulo(partes.slice(1).join(' ')) || null];
}

// Resuelve el cliente de un pedido web y lo deja vinculado en PEDIDOS_WEB.idCliente.
// Se llama ÚNICAMENTE desde procesarPagoAprobado, es decir cuando la pasarela ya confirmó
// el pago — un pedido en 'pendiente_pago', rechazado o contraentrega nunca crea un cliente.
//
// Regla de negocio: si el documento ya existe, los datos de CLIENTES son los que valen y no se
// sobreescriben con lo que digitó el comprador (a diferencia del POS, donde el vendedor sí es
// una fuente confiable y guardarCliente sí actualiza). Solo se crea el cliente si es nuevo.
async function resolverClienteDePedido(pedido, t) {
    const numeroDoc = (pedido.cedula || '').trim();
    if (!numeroDoc) return null;

    const existente = await Clientes.findOne({
        where: { numero_doc: numeroDoc },
        attributes: ['idCliente'],
        transaction: t
    });
    if (existente) return existente.idCliente;

    const esEmpresa = pedido.tipoPersona === 'J';
    const [primerNombre, segundoNombre] = partirNombre(pedido.nombreCliente);
    const [primerApellido, segundoApellido] = partirNombre(pedido.apellidoCliente);

    const cliente = await Clientes.create({
        tipo_persona:     esEmpresa ? 'J' : 'N',
        tipoDocumento:   pedido.tipoDocumento || (esEmpresa ? 'NIT' : 'CC'),
        numero_doc:       numeroDoc,
        digito_verif:     esEmpresa ? (pedido.digitoVerif || null) : null,
        razon_social:     esEmpresa ? aTitulo(pedido.razonSocial) : null,
        primer_nombre:    esEmpresa ? null : primerNombre,
        segundo_nombre:   esEmpresa ? null : segundoNombre,
        primer_apellido:  esEmpresa ? null : primerApellido,
        segundo_apellido: esEmpresa ? null : segundoApellido,
        email:            pedido.email?.trim().toLowerCase() || null,
        telefono:         pedido.telefono?.trim() || null,
        genero:           null, // no se pide en el checkout web
        activo:           true,
        credito:          false
    }, { transaction: t });

    // Régimen por defecto igual al del alta manual de un cliente nuevo en admin (49 = no
    // responsable de IVA). La tienda lo ajusta desde el panel si el cliente resulta ser otro.
    await ClientesTributario.create({
        idCliente:          cliente.idCliente,
        regimen_fiscal:     '49',
        gran_contribuyente: false,
        autorretenedor:     false,
        agente_retencion:   false,
        obligado_aduanero:  false
    }, { transaction: t });

    // idDepartamento/idMunicipio vienen del select del DANE del checkout (ver
    // crearPedidoWeb) cuando el pedido los tiene — pedidos históricos del checkout viejo,
    // en texto libre sin validar, los dejan en null y solo queda el nombre.
    if (pedido.direccionFacturacion) {
        await ClientesUbicacion.create({
            idCliente:          cliente.idCliente,
            direccion:          pedido.direccionFacturacion,
            idMunicipio:        pedido.idMunicipio || null,
            idDepartamento:     pedido.idDepartamento || null,
            nombreMunicipio:    pedido.ciudad || null,
            nombreDepartamento: pedido.departamento || null,
            es_principal:       true
        }, { transaction: t });
    }

    return cliente.idCliente;
}

// Traslado automático tienda → Bodega "Pedidos Web" al aprobarse un pago.
// Descuenta stock real de la(s) tienda(s) origen y lo deja aterrizado en la bodega,
// exactamente con el mismo mecanismo (FIFO sobre STOCKS) que usa el traslado manual de empleados.
// Exportada para que el panel admin pueda confirmar a mano un pago que ninguna pasarela
// va a confirmar (transferencia por QR, contraentrega). El efecto tiene que ser idéntico
// al de un pago aprobado por Wompi: descontar stock, trasladar a la bodega web, resolver
// el cliente y dejar el pedido en 'en_revision'.
export async function procesarPagoAprobado(pedido) {
    const [bodegaPedidosWeb, sistemaWeb] = await Promise.all([
        PuntosDeVenta.findOne({ where: { nombreComercial: 'Pedidos Web' } }),
        Empleados.findOne({ where: { codigoEmpleado: '00000' } })
    ]);
    if (!bodegaPedidosWeb || !sistemaWeb) {
        throw new Error('Falta configurar la bodega "Pedidos Web" o el empleado "Sistema Web".');
    }

    const detalles = await DetallesPedidoWeb.findAll({ where: { idPedido: pedido.idPedido } });
    if (detalles.length === 0) throw new Error(`El pedido ${pedido.numeroPedido} no tiene detalles.`);

    // Por cada producto, la tienda con más stock vendible (regla acordada para el traslado automático).
    const idsProductos = detalles.map(d => d.idProducto);
    const stockPorProductoYTienda = await Stock.findAll({
        where: { idProducto: { [Op.in]: idsProductos } },
        attributes: ['idProducto', 'idPuntoVenta', [fn('SUM', col('cantidadExistente')), 'total']],
        include: [{
            model: PuntosDeVenta, as: 'ubicacion', attributes: [],
            where: { tipo: { [Op.in]: TIPOS_PUNTO_VENDIBLE } }, required: true
        }],
        group: ['idProducto', 'idPuntoVenta'],
        raw: true
    });

    const mejorTiendaPorProducto = {};
    for (const fila of stockPorProductoYTienda) {
        const total = parseInt(fila.total) || 0;
        const actual = mejorTiendaPorProducto[fila.idProducto];
        if (!actual || total > actual.total) {
            mejorTiendaPorProducto[fila.idProducto] = { idPuntoVenta: fila.idPuntoVenta, total };
        }
    }

    const gruposPorTienda = {};
    for (const detalle of detalles) {
        const tienda = mejorTiendaPorProducto[detalle.idProducto];
        if (!tienda) throw new Error(`No hay stock vendible registrado para el producto ${detalle.idProducto} (pedido ${pedido.numeroPedido}).`);
        (gruposPorTienda[tienda.idPuntoVenta] ??= []).push(detalle);
    }

    const t = await db.transaction();
    try {
        for (const [idOrigen, detallesGrupo] of Object.entries(gruposPorTienda)) {
            for (const detalle of detallesGrupo) {
                const filasStock = await Stock.findAll({
                    where: { idProducto: detalle.idProducto, idPuntoVenta: idOrigen, cantidadExistente: { [Op.gt]: 0 } },
                    order: [['createdAt', 'ASC']],
                    lock: t.LOCK.UPDATE,
                    transaction: t
                });
                let restante = parseFloat(detalle.cantidad);
                for (const fila of filasStock) {
                    if (restante <= 0) break;
                    const disponible = parseFloat(fila.cantidadExistente);
                    if (disponible <= restante) {
                        await fila.update({ cantidadExistente: 0 }, { transaction: t });
                        restante -= disponible;
                    } else {
                        await fila.update({ cantidadExistente: disponible - restante }, { transaction: t });
                        restante = 0;
                    }
                }
                if (restante > 0) {
                    throw new Error(`Stock insuficiente para el producto ${detalle.idProducto} al procesar el pago del pedido ${pedido.numeroPedido}.`);
                }
            }

            const traslado = await crearConCodigo(Traslados, 'codigoTraslado', 'TR-', 'traslado', {
                idOrigen,
                idDestino: bodegaPedidosWeb.idPuntoDeVenta,
                idUsuarioDespacha: sistemaWeb.idEmpleado,
                idUsuarioRecibe: sistemaWeb.idEmpleado,
                estado: 'RECIBIDO',
                fechaRecepcion: new Date(),
                idPedidoWeb: pedido.idPedido,
                notas: `Traslado automático — pago aprobado del pedido web ${pedido.numeroPedido}`
            }, t);

            for (const detalle of detallesGrupo) {
                await DetalleTraslados.create({
                    idTraslado: traslado.idTraslado,
                    idProducto: detalle.idProducto,
                    cantidad: detalle.cantidad,
                    estado: 'RECIBIDO'
                }, { transaction: t });

                await Stock.create({
                    idPuntoVenta: bodegaPedidosWeb.idPuntoDeVenta,
                    idProducto: detalle.idProducto,
                    cantidadExistente: detalle.cantidad,
                    cantidadOriginal: detalle.cantidad,
                    valorUnidad: detalle.valorUnidad,
                    estadoInterno: 'SUELTO'
                }, { transaction: t });
            }
        }

        // El pago está confirmado: recién acá el comprador se convierte en cliente.
        const idCliente = await resolverClienteDePedido(pedido, t);

        await pedido.update({ estado: 'en_revision', idCliente, fechaCambioEstado: new Date() }, { transaction: t });
        await t.commit();
    } catch (e) {
        // Blindado: si el commit ya pasó, este rollback fallaría y taparía el error real.
        if (!t.finished) await t.rollback().catch(() => {});
        throw e;
    }

    // ── Después del commit y FUERA del try ──────────────────────────────────
    // Nada de esto puede tumbar una venta ya confirmada, y un throw acá dispararía un
    // rollback sobre una transacción cerrada dejando la petición colgada.
    try {
        // Entró un pedido nuevo por atender: que el badge del menú admin lo muestre enseguida.
        invalidarContadoresAdmin();
        // El stock bajó: se podan los carritos ajenos que ya no alcanzan. Cada titular se
        // entera (y se le corrige el carrito) en su próxima sincronización.
        await reconciliarPorVenta(idsProductos);
    } catch (e) {
        console.error('[procesarPagoAprobado] post-commit:', e.message);
    }
}

// POST /api/web/webhooks/wompi
export const webhookWompi = async (req, res) => {
    try {
        const payload = req.body;

        if (!verificarChecksumWebhook(payload)) {
            console.warn('webhookWompi: checksum inválido, evento descartado.', payload?.data?.transaction?.reference);
            return res.status(400).json({ success: false, message: 'Firma inválida.' });
        }

        const transaccion = payload?.data?.transaction;
        if (!transaccion?.reference || !transaccion?.id || !transaccion?.status) {
            return res.status(400).json({ success: false, message: 'Payload incompleto.' });
        }

        const pago = await PagosPedidoWeb.findOne({ where: { referenciaWompi: transaccion.reference } });
        if (!pago) {
            // No reconocemos esta referencia — no tiene sentido que Wompi reintente algo que nunca vamos a procesar.
            console.warn('webhookWompi: referencia no encontrada.', transaccion.reference);
            return res.status(200).json({ success: true });
        }

        // Idempotencia: mismo evento (misma transacción, mismo estado) ya procesado.
        if (pago.idTransaccionWompi === transaccion.id && pago.estado === transaccion.status) {
            return res.json({ success: true });
        }

        await pago.update({
            idTransaccionWompi: transaccion.id,
            estado: transaccion.status,
            metodoPago: transaccion.payment_method_type || pago.metodoPago,
            payloadWebhook: JSON.stringify(payload),
            fechaConfirmacion: ESTADOS_FINALES_WOMPI.includes(transaccion.status) ? new Date() : null
        });

        const pedido = await PedidosWeb.findByPk(pago.idPedido);
        if (pedido && pedido.estado === 'pendiente_pago') {
            if (transaccion.status === 'APPROVED') {
                await procesarPagoAprobado(pedido);
            } else if (['DECLINED', 'VOIDED', 'ERROR'].includes(transaccion.status)) {
                await pedido.update({ estado: 'cancelado', fechaCambioEstado: new Date() });
            }
        }

        return res.json({ success: true });
    } catch (e) {
        console.error('webApi.webhookWompi:', e);
        // 500 (no 200): si fue un error transitorio nuestro, que Wompi reintente más tarde.
        return res.status(500).json({ success: false });
    }
};


// ─── COMPROBANTE DE PAGO POR QR ──────────────────────────────────────────────
// POST /api/web/pedidos/:idPedido/comprobante
//
// El pago por QR es una transferencia manual: no hay webhook que la confirme, así que
// el comprador adjunta la captura y un operador la coteja contra el extracto bancario.
// El pedido NO cambia de estado — sigue en 'pendiente_pago' hasta que un humano verifique.
//
// Endpoint público (lo consume el checkout sin sesión), por eso está acotado: solo
// acepta pedidos que están en 'pendiente_pago' y que eligieron pagar por QR.
export const subirComprobantePagoWeb = async (req, res) => {
    const { idPedido } = req.params;
    try {
        const pedido = await PedidosWeb.findByPk(idPedido);
        if (!pedido) {
            return res.status(404).json({ success: false, message: 'Pedido no encontrado.' });
        }
        if (pedido.metodoPago !== 'qr' || pedido.estado !== 'pendiente_pago') {
            return res.status(409).json({ success: false, message: 'Este pedido no admite comprobante de pago.' });
        }
        if (!req.file?.buffer?.length) {
            return res.status(422).json({ success: false, message: 'No se recibió ninguna imagen.' });
        }

        // Verificación del lado del servidor: magic bytes + dimensiones. El Content-Type
        // que manda el navegador no se toma como evidencia de nada.
        const validacion = await validarImagen(req.file.buffer, { minLado: 150, maxBytes: 5 * 1024 * 1024 });
        if (!validacion.ok) {
            return res.status(422).json({ success: false, message: validacion.mensaje });
        }

        // Siempre WebP. Se limita el ancho: una captura de celular no necesita 4000px
        // para que el operador lea el monto y la referencia.
        const webp = await aWebp(req.file.buffer, { calidad: 82, anchoMaximo: 1600 });

        const keyAnterior = pedido.comprobantePagoKey;
        const key = `confirmaciones_pagos/web/${pedido.numeroPedido}-${Date.now()}.webp`;

        await new Upload({
            client: s3Client,
            params: {
                Bucket: process.env.R2_BUCKET_NAME,
                Key: key,
                Body: webp,
                ContentType: 'image/webp'
            }
        }).done();

        await pedido.update({ comprobantePagoKey: key, comprobantePagoAt: new Date() });

        // Si reemplazó un comprobante anterior, se borra el viejo para no dejar basura.
        if (keyAnterior && keyAnterior !== key) {
            s3Client.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: keyAnterior }))
                .catch(e => console.error('subirComprobantePagoWeb [limpieza]:', e.message));
        }

        invalidarContadoresAdmin();

        return res.json({
            success: true,
            message: 'Comprobante recibido. Vamos a verificar la transferencia y te confirmamos el pedido.'
        });
    } catch (e) {
        console.error('webApi.subirComprobantePagoWeb:', e);
        return res.status(500).json({ success: false, message: 'No pudimos guardar el comprobante.' });
    }
};

// ─── Reservas blandas de carrito ──────────────────────────────────────────────
// No bloquean stock: la unidad es del primero que confirme. Solo permiten avisar al
// comprador que hay competencia por esa prenda, en la web y en el POS.

// POST /api/web/carrito/reservas
// El carrito web vive en localStorage, así que el servidor solo se entera si el cliente
// se lo cuenta. Cada cambio del carrito llama acá y de paso renueva la vigencia.
export const sincronizarReservasWeb = async (req, res) => {
    try {
        const { cookieId, items } = req.body;
        if (!cookieId || typeof cookieId !== 'string') {
            return res.status(400).json({ success: false, message: 'Falta el identificador de visitante.' });
        }
        // Antes de registrar nada se recorta lo que ya no alcanza: si otro cliente o el POS
        // se llevó las últimas unidades, este carrito tiene que enterarse ahora y no al pagar.
        const { items: ajustados, ajustes } = await ajustarPorStock(Array.isArray(items) ? items : []);

        await sincronizarReservas({ origen: 'web', referencia: cookieId, items: ajustados });

        // Se responde la demanda ajena de lo que quedó cargado: el cliente ya puede
        // pintar el aviso sin una segunda petición.
        const demanda = await demandaDeOtrosJson(
            ajustados.map(i => i.idProducto),
            { origen: 'web', referencia: cookieId }
        );
        return res.json({ success: true, demanda, ajustes });
    } catch (e) {
        console.error('webApi.sincronizarReservasWeb:', e);
        return res.status(500).json({ success: false, message: 'Error al registrar el carrito.' });
    }
};

// GET /api/web/carrito/demanda?ids=a,b,c&cookieId=xxx
// Cuántas personas más tienen estos productos cargados ahora mismo.
export const demandaCarritoWeb = async (req, res) => {
    try {
        const ids = String(req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!ids.length) return res.json({ success: true, demanda: {} });
        const demanda = await demandaDeOtrosJson(ids, {
            origen: 'web',
            referencia: req.query.cookieId ? String(req.query.cookieId) : null
        });
        return res.json({ success: true, demanda });
    } catch (e) {
        console.error('webApi.demandaCarritoWeb:', e);
        return res.status(500).json({ success: false, message: 'Error al consultar la demanda.' });
    }
};
