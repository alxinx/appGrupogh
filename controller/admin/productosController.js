// Productos: listado, ficha, alta, edición, búsquedas JSON y traslado desde la ficha.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { validationResult } from 'express-validator';
import { Upload } from '@aws-sdk/lib-storage';
import s3Client from '../../config/r2.js';
import db from '../../config/bd.js';
import { Atributos, Categorias, Productos, VariacionesProducto, Imagenes, Stock, Traslados, DetalleTraslados, Familia, DetallesFactura, DetallesFacturaProvedores, DetallesPedidoWeb, DetallesPack } from '../../models/index.js';
import { broadcast } from '../../helpers/sseManager.js';
import { montoNoNegativo, sanitizarHTML, normalizarFamilia, familiaDesdeNombre, prefijoFamilia, paginaPedida } from '../../helpers/helpers.js';
import { revalidarTienda } from '../../helpers/revalidarTienda.js';
import { generarSlugDe, slugUnico, resolverIdFamilia, obtenerAtributosOrdenadosPorUso, siguienteSkuInterno } from '../../helpers/productos.js';
import { Op, fn, col } from 'sequelize';
import { crearConCodigo } from '../../helpers/secuencias.js';
import { esDesarrollo } from '../../config/entorno.js';
import { imagenAWebpSegura } from '../../helpers/imagenSegura.js';
import { FOTO_PRODUCTO, asegurarPrincipal, borrarFotosSinUso, nombreArchivoFoto } from '../../helpers/fotosProducto.js';
import { CAMPOS_EXPORTAR_PRODUCTOS, condicionesListadoProductos } from '../../helpers/listadoProductos.js';

// Lo único que el listado manda al navegador. Lista cerrada a propósito: sin ella salía la
// fila completa, con el costo incluido, a cualquiera con permiso de lectura.
const COLUMNAS_LISTADO = ['idProducto', 'nombreProducto', 'sku', 'precioVentaPublicoFinal', 'precioVentaMayorista', 'activo', 'web', 'createdAt'];

const dashboardInventorys = async (req, res) => {

    //Obtengo los atributos (colores ordenados por uso real, ver helpers/productos.js)
    const atributos = await obtenerAtributosOrdenadosPorUso()
    const categorias = await Categorias.findAll()
    // Familias existentes para el datalist del formulario: escribir el nombre exacto de una
    // que ya existe es lo que hace que el producto caiga en ese grupo y no en uno nuevo.
    const familias = await Familia.findAll({ attributes: ['idFamilia', 'nombreFamilia'], order: [['nombreFamilia', 'ASC']] })

    return res.status(201).render('./administrador/inventarios/new', {
        pagina: "Inventarios y Productos",
        subPagina: "Nuevo Producto",
        currentPath: '/inventario',
        producto: {},
        categoriasSeleccionadas: [],
        atributosSeleccionados: [],
        atributos,
        categorias,
        familias,
        btnName: "Guardar Producto"

    })
}

const listaProductos = async (req, res) => {

    // Las familias alimentan el filtro buscable del listado. Van ordenadas por nombre
    // porque la lista se lee escribiendo o recorriéndola, no por antigüedad.
    const [categorias, familias] = await Promise.all([
        Categorias.findAll(),
        Familia.findAll({
            attributes: ['idFamilia', 'nombreFamilia'],
            order: [['nombreFamilia', 'ASC'], ['idFamilia', 'ASC']],
            raw: true
        })
    ]);

    return res.status(201).render('./administrador/inventarios/productList', {
        camposExportar: CAMPOS_EXPORTAR_PRODUCTOS,
        pagina: "Inventarios y Productos",
        subPagina: "Listado De Productos",
        currentPath: '/inventario',
        subPath: 'listado',

        categorias,
        familias,

    })
}

const verProducto = async (req, res) => {
    const { idProducto } = req.params;
    try {
        const [categorias, atributos, producto] = await Promise.all([
            Categorias.findAll(),
            Atributos.findAll(),
            Productos.findByPk(idProducto, {
                include: [{ association: 'imagenes' }]
            })
        ])

        if (!producto) return res.redirect('/admin/inventario/listado');

        return res.status(201).render('./administrador/inventarios/productView', {
            pagina: "Ver Producto",
            subPagina: "Producto",
            currentPath: '/inventario',
            subPath: process.env.R2_PUBLIC_URL,
            atributos,
            categorias,
            producto,
            esDesarrollo: esDesarrollo(),   // dibuja "Eliminar producto"
        })

    } catch (error) {
        console.error(error);
        //res.redirect('/admin/inventario');
    }

}

const trasladarProductoAdmin = async (req, res) => {
    const { idProducto } = req.params;
    const { idOrigen, idDestino, cantidad, notas } = req.body;
    const idAdmin = req.usuario?.idUsuario;

    if (!idOrigen || !idDestino || !cantidad || !idProducto) {
        return res.status(400).json({ success: false, mensaje: 'Datos incompletos.' });
    }
    if (idOrigen === idDestino) {
        return res.status(400).json({ success: false, mensaje: 'El origen y destino deben ser distintos.' });
    }
    const cant = parseInt(cantidad);
    if (isNaN(cant) || cant <= 0) {
        return res.status(400).json({ success: false, mensaje: 'Cantidad inválida.' });
    }

    const t = await db.transaction();
    let traslado;
    try {
        const stockRows = await Stock.findAll({
            where: { idProducto, idPuntoVenta: idOrigen, cantidadExistente: { [Op.gt]: 0 } },
            order: [['createdAt', 'ASC']],
            lock: t.LOCK.UPDATE,
            transaction: t
        });
        const totalDisp = stockRows.reduce((s, r) => s + parseFloat(r.cantidadExistente), 0);
        if (totalDisp < cant) {
            await t.rollback();
            return res.status(400).json({ success: false, mensaje: `Stock insuficiente. Disponible: ${totalDisp}, solicitado: ${cant}.` });
        }

        let restante = cant;
        for (const row of stockRows) {
            if (restante <= 0) break;
            const disp = parseFloat(row.cantidadExistente);
            if (disp <= restante) {
                await row.update({ cantidadExistente: 0 }, { transaction: t });
                restante -= disp;
            } else {
                await row.update({ cantidadExistente: disp - restante }, { transaction: t });
                restante = 0;
            }
        }

        traslado = await crearConCodigo(Traslados, 'codigoTraslado', 'TR-', 'traslado', {
            idOrigen,
            idDestino,
            idUsuarioDespacha: idAdmin,
            notas:             notas || null,
            estado:            'EN_TRANSITO'
        }, t);

        await DetalleTraslados.create({
            idTraslado: traslado.idTraslado,
            idPack:     null,
            idProducto,
            cantidad:   cant
        }, { transaction: t });

        await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        console.error('trasladarProductoAdmin:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }

    // ── Post-commit (CLAUDE.md §9) ────────────────────────────────────────────────
    // El traslado YA está guardado y el stock descontado. Antes esto vivía dentro del try y
    // usaba una variable `codigo` que no existía: el ReferenceError caía al catch, el
    // navegador mostraba "Error interno" y rehabilitaba el botón, y cada reintento creaba
    // OTRO traslado real descontando el stock de nuevo. Nada de acá puede cambiar la respuesta.
    const codigo = traslado.codigoTraslado;
    try {
        const pendientes = await Traslados.count({
            where: { idDestino, estado: { [Op.in]: ['EN_TRANSITO', 'PENDIENTE'] } }
        });
        broadcast(idDestino, 'new_traslado', { codigo, idTraslado: traslado.idTraslado, pendientes });
    } catch (e) {
        console.error('trasladarProductoAdmin [notificación post-commit]:', e);
    }

    return res.json({ success: true, idTraslado: traslado.idTraslado, codigo });
};

// Dónde deja rastro un producto. Con una sola fila en alguna de estas tablas no se borra:
// quedarían facturas, pedidos o bultos apuntando a un producto que ya no existe.
const HISTORIAL_PRODUCTO = [
    { modelo: DetallesFactura,           nombre: 'facturas de venta' },
    { modelo: DetallesFacturaProvedores, nombre: 'compras a proveedores' },
    { modelo: DetallesPedidoWeb,         nombre: 'pedidos web' },
    { modelo: DetalleTraslados,          nombre: 'traslados' },
    { modelo: DetallesPack,              nombre: 'packs' }
];

// Borrado físico de un producto. SOLO en desarrollo (middlewares/soloEnDesarrollo.js), para
// limpiar productos de prueba. Las variaciones y reservas caen por CASCADE.
//
// Las fotos NO se borran de R2: el ambiente local puede compartir el bucket con producción, y
// quitar el archivo dejaría sin foto al producto real.
const eliminarProductoDesarrollo = async (req, res) => {
    const { idProducto } = req.params;
    const t = await db.transaction();
    try {
        const producto = await Productos.findByPk(idProducto, { transaction: t, lock: t.LOCK.UPDATE });
        if (!producto) {
            await t.rollback();
            return res.status(404).json({ success: false, mensaje: 'Producto no encontrado.' });
        }

        const conteos = await Promise.all(HISTORIAL_PRODUCTO.map(({ modelo }) => modelo.count({ where: { idProducto }, transaction: t })));
        const usadoEn = HISTORIAL_PRODUCTO.filter((_, i) => conteos[i] > 0).map(h => h.nombre);
        if (usadoEn.length) {
            await t.rollback();
            return res.status(409).json({ success: false, mensaje: `No se puede eliminar: el producto aparece en ${usadoEn.join(', ')}.` });
        }

        await Stock.destroy({ where: { idProducto }, transaction: t });
        await Imagenes.destroy({ where: { idProducto }, transaction: t });
        await producto.destroy({ transaction: t });
        await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        console.error('eliminarProductoDesarrollo:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo eliminar el producto.' });
    }
    return res.json({ success: true, mensaje: 'Producto eliminado.' });
};

const editarProducto = async (req, res) => {

    const { idProducto } = req.params;

    try {
        const [categorias, atributos, familias, producto, variacionesDb] = await Promise.all([
            Categorias.findAll(),
            obtenerAtributosOrdenadosPorUso(),
            Familia.findAll({ attributes: ['idFamilia', 'nombreFamilia'], order: [['nombreFamilia', 'ASC']] }),
            Productos.findByPk(idProducto, {
                include: [
                    { association: 'imagenes' },
                    // El nombre de la familia vive en FAMILIA: sin este include el formulario
                    // no tiene qué mostrar en el campo al editar.
                    { association: 'familia' },
                ],
            },
            ),
            VariacionesProducto.findAll({ where: { idProducto } })
        ])

        //Selecciono las categorias a las que pertenece el producto
        const categoriasId = producto.idCategoria
            ? producto.idCategoria.split(/[,|]/).map(id => parseInt(id)) : []

        if (!producto) return res.redirect('/admin/inventario/listado/')
        const variantesMapa = {};
        variacionesDb.forEach(v => {
            // Separamos el "58|15" -> [58, 15]
            const partes = v.idAtributos.split('|');
            if (partes.length === 2) {
                const idTalla = partes[0];
                const idColor = partes[1];

                if (!variantesMapa[idTalla]) {
                    variantesMapa[idTalla] = [];
                }
                // Agregamos el color a esa talla
                variantesMapa[idTalla].push(idColor);
            }
        });

        const variantesJson = JSON.stringify(variantesMapa);
        // Convertimos "58|15" en [58, 15]
        const atributosIds = variacionesDb.flatMap(
            v => v.idAtributos.split('|').map(id => parseInt(id)));

        return res.status(201).render('./administrador/inventarios/edit', {
            pagina: "Editar Producto",
            subPagina: producto.nombreProducto,
            currentPath: '/inventario',
            subPath: 'Editar Producto',
            atributos,
            atributosSeleccionados: atributosIds,
            variantesJson: variantesJson,
            categorias,
            familias,
            categoriasSeleccionadas: categoriasId,
            producto,
            subPath: process.env.R2_PUBLIC_URL,
            btnName: 'Actualizar Producto  '
        })
    } catch (error) {
        return res.redirect('/admin/inventario/listado/')
    }
}

const saveProduct = async (req, res, next) => {
    const errores = validationResult(req);
    if (!errores.isEmpty()) {
        return res.status(400).json({
            errores: errores.array().reduce((acc, err) => ({ ...acc, [err.path]: err.msg }), {})
        });
    }

    try {
        const { idProducto, categorias, variantes_finales, imagenes_borrar, imagenes_color_nuevas, imagenes_color_existentes } = req.body;

        // 1. Sanitización de Datos
        const idCategoriaParaDB = Array.isArray(categorias) ? categorias.join('|') : categorias;
        // El formulario manda "$8.000" con separadores, así que hay que limpiarlo antes de
        // guardarlo como DECIMAL. `montoNoNegativo` y no `limpiarPrecio` a secas porque
        // éste borra el signo: un "-8.000" se guardaba como 8.000 (ver helpers/helpers.js).
        // Devuelve null para un negativo o para algo que no es un número.
        const precioVentaPublicoFinal     = montoNoNegativo(req.body.precioVentaPublicoFinal);
        const precioVentaMayorista        = montoNoNegativo(req.body.precioVentaMayorista);
        const precioVentaMayoristaSurtido = montoNoNegativo(req.body.precioVentaMayoristaSurtido);
        const costo                       = montoNoNegativo(req.body.costo);

        // Los precios no se validaban en el servidor: la única comprobación vivía en
        // src/js/productDataForm.js, y el cliente no es una validación (CLAUDE.md §5.3).
        // Un POST directo podía crear un producto con precio NaN o negativo.
        const erroresPrecio = {};
        if (precioVentaPublicoFinal === null || precioVentaPublicoFinal <= 0)
            erroresPrecio.precioVentaPublicoFinal = 'El precio al público debe ser mayor a $0.';
        if (precioVentaMayorista === null || precioVentaMayorista <= 0)
            erroresPrecio.precioVentaMayorista = 'El precio mayorista debe ser mayor a $0.';
        if (precioVentaMayoristaSurtido === null)
            erroresPrecio.precioVentaMayoristaSurtido = 'El precio mayorista surtido no puede ser negativo.';
        if (costo === null)
            erroresPrecio.costo = 'El costo no puede ser negativo.';
        if (Object.keys(erroresPrecio).length) {
            return res.status(400).json({ errores: erroresPrecio });
        }

        // Fotos: se verifican por su contenido y se convierten a WebP ANTES de tocar la base
        // (helpers/imagenSegura.js). Antes se convertían después de crear el producto, y una
        // foto inválida dejaba el producto guardado sin sus fotos.
        const fotosWebp = [];
        for (const [i, file] of (req.files || []).entries()) {
            const foto = await imagenAWebpSegura(file.buffer, { caja: FOTO_PRODUCTO });
            if (!foto.ok) {
                const mensaje = `Imagen ${i + 1} (${file.originalname}): ${foto.mensaje}`;
                return res.status(400).json({ mensaje, errores: { imagenes: mensaje } });
            }
            fotosWebp[i] = foto;
        }

        // La categoría/subcategoría tampoco se validaba en el servidor: idCategoria es un
        // STRING(50) libre sin FK (ver models/Productos.js), y un POST directo podía dejarlo
        // vacío o "0". CATEGORIA y SUBCATEGORIA son la misma tabla (Categorias.tipo), así
        // que hay que resolver el tipo de cada id enviado contra la tabla para exigir al
        // menos una de cada tipo — el string persistido no distingue una de otra.
        const idsCategoriasSeleccionadas = (Array.isArray(categorias) ? categorias : (categorias ? [categorias] : []))
            .map(id => parseInt(id))
            .filter(id => !Number.isNaN(id));

        const erroresCategoria = {};
        if (idsCategoriasSeleccionadas.length === 0) {
            erroresCategoria.categorias = 'Selecciona al menos una categoría y una subcategoría.';
        } else {
            const filasCategorias = await Categorias.findAll({
                where: { idCategoria: idsCategoriasSeleccionadas },
                attributes: ['idCategoria', 'tipo']
            });
            const hayCategoria = filasCategorias.some(c => c.tipo === 'CATEGORIA');
            const haySubcategoria = filasCategorias.some(c => c.tipo === 'SUBCATEGORIA');
            if (!hayCategoria || !haySubcategoria) {
                erroresCategoria.categorias = 'El producto debe tener al menos una categoría y una subcategoría.';
            }
        }
        if (Object.keys(erroresCategoria).length) {
            return res.status(400).json({ errores: erroresCategoria });
        }

        const descripcionLimpia = sanitizarHTML(req.body.descripcion); // Usamos el name="descripcion" del pug
        const metaDescripcion = String(req.body.metaDescripcion ?? '').replace(/\s+/g, ' ').trim() || null;
        if (metaDescripcion?.length > 160) {
            const mensaje = 'La meta descripción admite máximo 160 caracteres.';
            return res.status(400).json({ mensaje, errores: { metaDescripcion: mensaje } });
        }
        const activo = req.body.activo === 'on' || req.body.activo === true;
        const web = req.body.web === 'on' || req.body.web === true;
        const slug = req.body.slug?.trim() ||
            req.body.nombreProducto.toString().toLowerCase().trim()
                .normalize('NFD').replace(/[̀-ͯ]/g, '')
                .replace(/\s+/g, '-').replace(/[^\w\-]+/g, '').replace(/\-\-+/g, '-');

        const nombreProducto = req.body.nombreProducto
            .trim()
            .toLowerCase()
            .replace(/\b\w/g, c => c.toUpperCase());

        // 1.1 Si hay más de una combinación talla+color, cada una es un PRODUCTO
        // independiente (su propio SKU, nombre y fotos) — no una variante de un mismo producto.
        const variacionesSeleccionadas = JSON.parse(variantes_finales || '{}');
        const combos = [];
        Object.entries(variacionesSeleccionadas).forEach(([talla, colores]) => {
            (colores || []).forEach(idColor => combos.push({ idTalla: talla, idColor, idAtributos: `${talla}|${idColor}` }));
        });

        // Regla: TODO producto queda en una familia. El formulario manda el NOMBRE; acá se
        // resuelve a la fila de FAMILIA (se crea si no existe) y se guarda la FK.
        //
        // Si el campo viene vacío se deduce del nombre del producto, y de dónde se saca
        // depende del tipo de alta:
        //   · varias combinaciones talla×color → el nombre tecleado ES el artículo
        //     ("Blusa Greicy"), porque el color se le agrega después a cada variante.
        //   · producto único → el nombre ya incluye la variante ("Blusa Greicy - Rojo"),
        //     así que se toma el prefijo; usarlo entero daría una familia por producto.
        //
        // En ambos casos findOrCreate hace que caiga en la familia existente si ya la hay.
        const nombreFamilia = normalizarFamilia(req.body.familia)
            || (combos.length > 1 ? familiaDesdeNombre(nombreProducto) : prefijoFamilia(nombreProducto));
        const idFamiliaParaDB = await resolverIdFamilia(nombreFamilia);

        if (combos.length > 1) {
            const mapaColorNuevas = JSON.parse(imagenes_color_nuevas || '{}'); // fileIndex -> idColor
            const indicesPorColor = {};
            Object.entries(mapaColorNuevas).forEach(([idx, idColor]) => {
                if (!indicesPorColor[idColor]) indicesPorColor[idColor] = [];
                indicesPorColor[idColor].push(parseInt(idx));
            });

            const idsAtributos = [...new Set(combos.flatMap(c => [c.idTalla, c.idColor]))];
            const atributos = await Atributos.findAll({ where: { idAtributo: idsAtributos } });
            const nombrePorAtributo = Object.fromEntries(atributos.map(a => [String(a.idAtributo), a.valor]));

            const t = await db.transaction();
            const idsCreados = [];
            try {
                for (const combo of combos) {
                    // El código lo asigna el servidor desde SECUENCIAS: el navegador ya no
                    // propone SKU ni puede escribirlos (ver helpers/productos.js).
                    const skuCombo = await siguienteSkuInterno(t);

                    const nombreColor = nombrePorAtributo[combo.idColor] || '';
                    const nombreTalla = nombrePorAtributo[combo.idTalla] || '';
                    const partesNombre = [nombreProducto, nombreColor];
                    if (nombreTalla && nombreTalla.toLowerCase() !== 'unica') partesNombre.push(nombreTalla);
                    const nombreFinal = partesNombre.filter(Boolean).join(' ');

                    const nuevoProducto = await Productos.create({
                        nombreProducto: nombreFinal,
                        slug: await slugUnico(generarSlugDe(nombreFinal), { transaction: t }),
                        sku: skuCombo,
                        ean: null,
                        // Todas las combinaciones de esta alta son el mismo artículo, así que
                        // comparten familia. Si el usuario no puso una, se propone el nombre
                        // base del producto — que es exactamente lo que las agrupa.
                        idFamilia: idFamiliaParaDB,
                        idCategoria: idCategoriaParaDB,
                        precioVentaPublicoFinal,
                        precioVentaMayorista,
                        precioVentaMayoristaSurtido,
                        costo,
                        descripcion: descripcionLimpia,
                        metaDescripcion,
                        activo,
                        web,
                        tags: req.body.tags
                    }, { transaction: t });

                    await VariacionesProducto.create({
                        idProducto: nuevoProducto.idProducto,
                        idAtributos: combo.idAtributos,
                        valor: 0
                    }, { transaction: t });

                    idsCreados.push({ idProducto: nuevoProducto.idProducto, nombre: nombreFinal, idColor: combo.idColor });
                }
                await t.commit();
            } catch (errorTransaccion) {
                await t.rollback();
                throw errorTransaccion;
            }

            // Subida de imágenes por producto (fuera de la transacción: son llamadas a R2, no a la BD)
            if (req.files && req.files.length > 0) {
                for (const creado of idsCreados) {
                    const indices = indicesPorColor[creado.idColor] || [];
                    let esPrimera = true;
                    for (const idx of indices) {
                        const file = req.files[idx];
                        if (!file) continue;
                        const nombreArchivo = nombreArchivoFoto(creado.nombre);
                        const { buffer: bufferOptimizado, ancho, alto } = fotosWebp[idx];
                        await new Upload({
                            client: s3Client,
                            params: { Bucket: process.env.R2_BUCKET_NAME, Key: `productos/${nombreArchivo}`, Body: bufferOptimizado, ContentType: 'image/webp' }
                        }).done();
                        await Imagenes.create({
                            idProducto: creado.idProducto,
                            nombreImagen: nombreArchivo,
                            ancho, alto,
                            tipo: esPrimera ? 'principal' : 'galeria'
                        });
                        esPrimera = false;
                    }
                }
            }

            return res.json({
                success: true,
                mensaje: `${idsCreados.length} productos creados correctamente`,
                idProducto: idsCreados[0]?.idProducto,
                idsProductos: idsCreados.map(c => c.idProducto)
            });
        }

        let producto;
        let slugAnterior = null; // para revalidar también la ficha vieja si el slug cambia
        // También acá: el slug viene del formulario y puede repetir el de otro producto.
        // Al editar se excluye el propio, para que conservar su slug no cuente como choque.
        const slugLibre = await slugUnico(slug, { idProductoActual: idProducto || null });
        const datosParaDB = {
            nombreProducto,
            slug: slugLibre,
            // El SKU no viaja en el formulario: al crear lo asigna el servidor (abajo) y al
            // editar se conserva el que ya tiene el producto — renumerarlo dejaría inservibles
            // las etiquetas impresas.
            ean: req.body.ean,
            idFamilia: idFamiliaParaDB,
            idCategoria: idCategoriaParaDB,
            precioVentaPublicoFinal,
            precioVentaMayorista,
            precioVentaMayoristaSurtido,
            costo,
            descripcion: descripcionLimpia,
            metaDescripcion,
            activo,
            web,
            tags: req.body.tags
        };

        // 2. Upsert
        if (idProducto && idProducto !== "" && idProducto !== "undefined") {

            producto = await Productos.findByPk(idProducto);

            if (!producto) {
                return res.status(404).json({ mensaje: 'Producto no encontrado' });
            }
            slugAnterior = producto.slug;

            // Una ficha publicada conserva su dirección aunque cambie de nombre: los enlaces
            // compartidos y los de Google apuntan ahí, y la web no redirige desde la vieja.
            if (producto.web && producto.slug) datosParaDB.slug = producto.slug;

            // Actualizamos usando el objeto limpio
            await producto.update(datosParaDB);
        } else {
            // El código y el producto se confirman juntos: si la creación falla, el número
            // del contador vuelve atrás con ella y no se salta un correlativo.
            producto = await db.transaction(async (t) => Productos.create(
                { ...datosParaDB, sku: await siguienteSkuInterno(t) },
                { transaction: t }
            ));
        }

        const idReal = producto.idProducto;

        // 3. Reconstrucción de Variaciones (aquí combos.length es 0 o 1: producto único, sin split)
        await VariacionesProducto.destroy({ where: { idProducto: idReal } });
        const variacionesFinales = [];

        Object.entries(variacionesSeleccionadas).forEach(([talla, colores]) => {
            colores.forEach(idColor => {
                const idAtributos = `${talla}|${idColor}`;
                variacionesFinales.push({
                    idProducto: idReal,
                    idAtributos,
                    sku: null,   // el código vive en el producto, no en la variación
                    valor: 0
                });
            });
        });
        if (variacionesFinales.length > 0) await VariacionesProducto.bulkCreate(variacionesFinales);

        // 3.1 Emparejar imágenes ya existentes con su color (modo edición)
        const mapaColorExistentes = JSON.parse(imagenes_color_existentes || '{}');
        for (const [idMultimedia, idColor] of Object.entries(mapaColorExistentes)) {
            await Imagenes.update({ idAtributoColor: idColor }, { where: { idMultimedia } });
        }

        // 4. Borrado de Imágenes (Bloque Independiente)
        if (imagenes_borrar) {
            const idsBorrar = Array.isArray(imagenes_borrar) ? imagenes_borrar : [imagenes_borrar];
            // Solo fotos de ESTE producto. El archivo puede ser el mismo de otras tallas del
            // color: se borra de R2 únicamente si ya nadie lo usa.
            const deEsteProducto = { idMultimedia: idsBorrar, idProducto: idReal };
            const imagenesAEliminar = await Imagenes.findAll({ where: deEsteProducto, attributes: ['nombreImagen'], raw: true });
            await Imagenes.destroy({ where: deEsteProducto });
            await borrarFotosSinUso(imagenesAEliminar.map(i => i.nombreImagen));
        } // <--- AQUÍ SE CIERRA EL IF DE BORRADO

        // 5. Subida de Nuevas Imágenes (Bloque Independiente)
        if (req.files && req.files.length > 0) {
            const tienePrincipal = await Imagenes.findOne({
                where: { idProducto: idReal, tipo: 'principal' }
            });
            const mapaColorNuevas = JSON.parse(imagenes_color_nuevas || '{}');

            const uploadPromises = req.files.map(async (file, index) => {
                const nombreArchivo = nombreArchivoFoto(producto.nombreProducto);
                const { buffer: bufferOptimizado, ancho, alto } = fotosWebp[index];

                const parallelUploads3 = new Upload({
                    client: s3Client,
                    params: {
                        Bucket: process.env.R2_BUCKET_NAME,
                        Key: `productos/${nombreArchivo}`,
                        Body: bufferOptimizado,
                        ContentType: "image/webp",
                    },
                });

                await parallelUploads3.done();
                return {
                    idProducto: idReal,
                    nombreImagen: nombreArchivo,
                    ancho, alto,
                    idAtributoColor: mapaColorNuevas[index] || null,
                    tipo: (!tienePrincipal && index === 0) ? 'principal' : 'galeria'
                };
            });
            const imagenesData = await Promise.all(uploadPromises);
            await Imagenes.bulkCreate(imagenesData);
        }

        // Si se quitó la principal, la siguiente foto toma su lugar.
        await asegurarPrincipal([idReal]);

        // 6. Respuesta final (Fuera de los bloques condicionales)
        res.json({ success: true, mensaje: 'Producto procesado con éxito', idProducto: idReal });

        // La tienda regenera esta ficha ya (y la del slug anterior si cambió). Después de
        // responder y sin await: un fallo de la revalidación no afecta lo que ya se guardó.
        revalidarTienda('producto', slugAnterior, producto.slug);

    } catch (error) {
        // Sin esto el 500 de abajo no dejaba rastro: el operador veía "Error interno del
        // servidor" y en el log del servidor no había nada que buscar.
        console.error('saveProduct:', error);

        if (error.name === 'SequelizeUniqueConstraintError') {
            // Nombrar el campo: con "un valor único ya está en uso" el usuario no sabe cuál
            // corregir. Ojo con el `path`: es el nombre del ÍNDICE que rechazó MySQL, no el
            // del campo — coincide con la columna solo cuando el índice es autogenerado.
            // (`familia` no aparece acá: su índice no es único, varios productos la comparten.)
            const ETIQUETA_CAMPO_UNICO = {
                sku: 'Uno de los SKU de las variantes',
                ean: 'El EAN'
            };
            const campo = ETIQUETA_CAMPO_UNICO[error.errors?.[0]?.path] || 'Un valor único';
            return res.status(400).json({ mensaje: `${campo} ya está en uso por otro producto o variante.` });
        }

        res.status(500).json({ mensaje: 'Error interno del servidor' });
    }
};

const skuJson = async (req, res) => {
    try {
        const { checkSku } = req.params;
        const sku = await Productos.findOne({
            where: { sku: checkSku },
            attributes: ['idProducto', 'nombreProducto', 'sku', 'ean'],
            raw: true
        });

        if (!sku) {
            return res.status(404).json({ msg: 'Producto no encontrado' });
        }

        return res.json(sku);
    } catch (error) {
        console.error(error);
        return res.status(500).json({ msg: 'Error en el servidor' });
    }
}

// Sugerencia de familia a partir del nombre que se está escribiendo.
//
// Los nombres del catálogo comparten prefijo y se diferencian al final por el color o la
// talla ("Blusa Greicy - Rojo", "Blusa Greicy - Negro"), así que el prefijo de las primeras
// palabras es lo que identifica al artículo. Con dos palabras alcanza para separar
// "Blusa Greicy" de "Blusa Polo Ny" sin dejar afuera a los hermanos.
const familiaSugerenciasJson = async (req, res) => {
    try {
        const nombre = normalizarFamilia(req.query.nombre);
        // Sin al menos dos palabras el prefijo sería tan corto que traería medio catálogo.
        if (!nombre) return res.json({ success: true, prefijo: null, familias: [], parecidos: 0 });

        const prefijo = prefijoFamilia(nombre);
        if (!prefijo || prefijo.length < 3) return res.json({ success: true, prefijo: null, familias: [], parecidos: 0 });

        // `escape` de los comodines: un nombre con % o _ buscaría cualquier cosa.
        const patron = prefijo.replace(/[%_\\]/g, c => `\\${c}`) + '%';

        // El LIMIT acota el trabajo aunque el prefijo sea muy común; para sugerir alcanza.
        // La colación por defecto de MySQL es case-insensitive, así que no hace falta UPPER().
        // El include trae el nombre de la familia en la MISMA consulta (sin N+1).
        const parecidos = await Productos.findAll({
            where: {
                nombreProducto: { [Op.like]: patron },
                // Al editar, el propio producto no es un "parecido" de sí mismo.
                ...(req.query.idProducto ? { idProducto: { [Op.ne]: req.query.idProducto } } : {})
            },
            attributes: ['idProducto', 'nombreProducto', 'idFamilia'],
            include: [{ model: Familia, as: 'familia', attributes: ['idFamilia', 'nombreFamilia'], required: false }],
            limit: 50
        });

        // Se agrupa en memoria sobre un máximo de 50 filas ya traídas: una consulta, sin N+1.
        const conteo = new Map();
        parecidos.forEach(p => {
            if (!p.familia) return;
            const clave = p.familia.idFamilia;
            const actual = conteo.get(clave) || { idFamilia: clave, familia: p.familia.nombreFamilia, productos: 0 };
            actual.productos += 1;
            conteo.set(clave, actual);
        });

        const familias = [...conteo.values()].sort((a, b) => b.productos - a.productos);

        return res.json({
            success:   true,
            prefijo,                      // familia propuesta si todavía no existe ninguna
            familias,                     // familias ya usadas por productos parecidos
            parecidos: parecidos.length,
            ejemplos:  parecidos.slice(0, 5).map(p => p.nombreProducto)

        });
    } catch (error) {
        console.error('[familiaSugerencias]', error);
        return res.status(500).json({ success: false, mensaje: 'Error en el servidor' });
    }
};

const filterProductListJson = async (req, res) => {
    try {
        // 1. Capturamos la página y aseguramos que sea un número
        const { pagina = 1 } = req.query;
        const numPagina = paginaPedida(pagina);

        const limite = parseInt(process.env.LIMIT_PER_PAGE) || 10;
        const offset = (numPagina - 1) * limite;

        const condiciones = condicionesListadoProductos(req.query);

        // 2. Usamos findAndCountAll para obtener 'count' (total) y 'rows' (productos de la página)
        const { count, rows: productosInstancias } = await Productos.findAndCountAll({
            where: condiciones,
            attributes: COLUMNAS_LISTADO,
            include: [{ association: 'imagenes', attributes: ['nombreImagen', 'tipo'], required: false }],
            // createdAt solo no alcanza como orden: una importación masiva (u otro alta por
            // lote) deja muchos productos con el mismo segundo exacto — 423 productos de esta
            // tabla comparten un único valor de createdAt ahora mismo. Sin un desempate único
            // MySQL no garantiza el mismo orden entre páginas, y un producto puede repetirse
            // en dos páginas o saltarse una.
            order: [['createdAt', 'DESC'], ['idProducto', 'ASC']],
            limit: limite,   // <--- VITAL: Aplicar el límite
            offset: offset,  // <--- VITAL: Aplicar el salto de registros
            distinct: true   // Evita conteos duplicados cuando hay joins
        });

        const totalPaginas = Math.ceil(count / limite);

        const ids = productosInstancias.map(p => p.idProducto);
        const stockRows = await Stock.findAll({
            where: { idProducto: { [Op.in]: ids } },
            attributes: ['idProducto', [fn('SUM', col('cantidadExistente')), 'stockGlobal']],
            group: ['idProducto'],
            raw: true
        });
        const mapStock = Object.fromEntries(stockRows.map(r => [r.idProducto, parseInt(r.stockGlobal) || 0]));

        const productos = productosInstancias.map(p => ({
            ...p.toJSON(),
            stockGlobal: mapStock[p.idProducto] || 0
        }));

        // 5. Respuesta JSON
        res.json({
            success: true,
            productos,
            totalPaginas,
            paginaActual: numPagina,
            totalRegistros: count
        });

    } catch (error) {
        res.status(500).json({ success: false, mensaje: 'Error al procesar productos' });
    }
}

//jsonImageProduct

const jsonImageProduct = async (req, res) => {
    try {
        const { idProducto } = req.params;

        if (!idProducto) {
            return res.status(400).json({
                success: false,
                mensaje: 'idProducto es obligatorio'
            });
        }

        const imagen = await Imagenes.findOne({
            where: {
                idProducto,
                tipo: 'principal'
            }
        });

        res.json({
            success: true,
            imagen
        });

    } catch (error) {
        console.error('jsonImageProduct:', error);
        res.status(500).json({
            success: false,
            mensaje: 'Error al obtener imagen'
        });
    }
};

//Valido si un sku o un ean existen en un registro distinto al que estoy editando.
const jsonUnicidad = async (req, res) => {
    const { tipo, valor } = req.params; // tipo = 'sku' o 'ean'
    const { idProductoActual } = req.query; // Para ignorar el propio producto en edición

    try {
        const query = { [tipo]: valor };

        // Si estamos editando, buscamos otro producto que tenga ese código, excluyendo al actual
        const donde = idProductoActual
            ? { ...query, idProducto: { [Op.ne]: idProductoActual } }
            : query;

        const producto = await Productos.findOne({
            where: donde,
            attributes: ['idProducto', 'nombreProducto']
        });

        res.json(producto);
    } catch (error) {
        res.status(500).json({ error: 'Error al validar código' });
    }
};

export {
    dashboardInventorys,
    listaProductos,
    verProducto,
    trasladarProductoAdmin,
    eliminarProductoDesarrollo,
    editarProducto,
    saveProduct,
    skuJson,
    familiaSugerenciasJson,
    filterProductListJson,
    jsonImageProduct,
    jsonUnicidad
};
