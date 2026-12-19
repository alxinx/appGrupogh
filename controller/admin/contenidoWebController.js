// Contenido de la tienda web desde el panel: categorías, banners, cenefas, secciones, popup, etiquetas y páginas.
// (Salió de controller/webAdminController.js, 2026-12-18.)
import { Op } from 'sequelize';
import { Categorias, BannersWeb, CenefasWeb, SeccionesWeb, PopupWeb, EtiquetasWeb, PaginasWeb } from '../../models/index.js';
import { leerEtiquetaWeb } from '../../helpers/etiquetasWeb.js';
import { sanitizarContenidoPagina } from '../../helpers/helpers.js';
import { revalidarTienda } from '../../helpers/revalidarTienda.js';
import { eliminarImagenR2, imagenWeb, subirImagenR2 } from '../../helpers/imagenesWeb.js';

// ─── CATEGORÍAS WEB ──────────────────────────────────────────────────────────

export const categoriasWeb = async (req, res) => {
    const currentPath = req.path;
    const categorias = await Categorias.findAll({
        where: { tipo: 'CATEGORIA' },
        include: [{ model: Categorias, as: 'Subcategorias', attributes: ['idCategoria', 'nombreCategoria', 'webActiva'] }],
        order: [['nombreCategoria', 'ASC']]
    });
    return res.render('./administrador/web/categorias', { currentPath, categorias });
};

export const toggleCategoriaWeb = async (req, res) => {
    const { idCategoria } = req.params;
    const cat = await Categorias.findByPk(idCategoria);
    if (!cat) return res.status(404).json({ success: false, mensaje: 'Categoría no encontrada.' });
    await cat.update({ webActiva: !cat.webActiva });
    return res.json({ success: true, webActiva: cat.webActiva });
};

// POST /admin/web/categorias/:idCategoria/imagen — portada de la categoría para el home web.
// Formato vertical (3:4) porque las tarjetas de "Comprá por estilo" son altas.
export const subirImagenCategoria = async (req, res) => {
    try {
        const { idCategoria } = req.params;
        const cat = await Categorias.findByPk(idCategoria);
        if (!cat) return res.status(404).json({ success: false, mensaje: 'Categoría no encontrada.' });
        if (!req.file) return res.status(400).json({ success: false, mensaje: 'No se recibió ninguna imagen.' });

        // Se decodifica de verdad el archivo: no basta con el mimetype que declara el navegador.
        const buffer = await imagenWeb(req.file, { calidad: 82, caja: { ancho: 800, alto: 1066, ajuste: 'cover', posicion: 'attention' } });

        const key = `web/categorias/${idCategoria}-${Date.now()}.webp`;
        const url = await subirImagenR2(buffer, key, 'image/webp');

        // La anterior se borra después de que la nueva ya subió, para no dejar la categoría
        // sin imagen si la subida falla.
        const keyAnterior = cat.imagenKey;
        await cat.update({ imagen: url, imagenKey: key });
        if (keyAnterior) await eliminarImagenR2(keyAnterior);

        return res.json({ success: true, imagen: url, mensaje: 'Imagen actualizada.' });
    } catch (e) {
        console.error('subirImagenCategoria:', e);
        const esImagenInvalida = Boolean(e.publico);
        return res.status(esImagenInvalida ? 400 : 500).json({
            success: false,
            mensaje: esImagenInvalida ? e.message : 'Error al subir la imagen.'
        });
    }
};

// DELETE lógico: quita la portada y vuelve al recuadro con degradado en la web.
export const quitarImagenCategoria = async (req, res) => {
    try {
        const { idCategoria } = req.params;
        const cat = await Categorias.findByPk(idCategoria);
        if (!cat) return res.status(404).json({ success: false, mensaje: 'Categoría no encontrada.' });

        const keyAnterior = cat.imagenKey;
        await cat.update({ imagen: null, imagenKey: null });
        if (keyAnterior) await eliminarImagenR2(keyAnterior);

        return res.json({ success: true, mensaje: 'Imagen eliminada.' });
    } catch (e) {
        console.error('quitarImagenCategoria:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al eliminar la imagen.' });
    }
};

// ─── BANNERS ─────────────────────────────────────────────────────────────────

export const listaBanners = async (req, res) => {
    const currentPath = req.path;
    const banners = await BannersWeb.findAll({ order: [['orden', 'ASC'], ['createdAt', 'DESC']] });
    return res.render('./administrador/web/banners', { currentPath, banners });
};

// Convierte y sube a urlProductosR2 el archivo de un campo de multer (`.fields()`), validando primero
// que sea realmente una imagen decodificable — nunca confiar solo en el mimetype del cliente.
async function procesarImagenBanner(file, sufijo) {
    const buffer = await imagenWeb(file);
    const key = `web/banners/${Date.now()}-${sufijo}.webp`;
    const url = await subirImagenR2(buffer, key, 'image/webp');
    return { url, key };
}

export const crearBanner = async (req, res) => {
    try {
        const { titulo, subtitulo, textoBoton, linkBoton, orden } = req.body;
        let imagenUrl = null, imagenKey = null;
        let imagenMovilUrl = null, imagenMovilKey = null;

        const archivoDesktop = req.files?.imagen?.[0];
        const archivoMovil = req.files?.imagenMovil?.[0];

        if (archivoDesktop) {
            ({ url: imagenUrl, key: imagenKey } = await procesarImagenBanner(archivoDesktop, 'desktop'));
        }
        if (archivoMovil) {
            ({ url: imagenMovilUrl, key: imagenMovilKey } = await procesarImagenBanner(archivoMovil, 'movil'));
        }

        await BannersWeb.create({ titulo, subtitulo, textoBoton, linkBoton, orden: orden || 0, imagenUrl, imagenKey, imagenMovilUrl, imagenMovilKey });
        return res.json({ success: true, mensaje: 'Banner creado correctamente.' });
    } catch (e) {
        console.error('crearBanner:', e);
        return res.status(400).json({ success: false, mensaje: e.publico ? e.message : 'Error al crear el banner.' });
    }
};

export const actualizarBanner = async (req, res) => {
    try {
        const { idBanner } = req.params;
        const banner = await BannersWeb.findByPk(idBanner);
        if (!banner) return res.status(404).json({ success: false, mensaje: 'Banner no encontrado.' });

        const { titulo, subtitulo, textoBoton, linkBoton, orden, activo } = req.body;
        let imagenUrl = banner.imagenUrl, imagenKey = banner.imagenKey;
        let imagenMovilUrl = banner.imagenMovilUrl, imagenMovilKey = banner.imagenMovilKey;

        const archivoDesktop = req.files?.imagen?.[0];
        const archivoMovil = req.files?.imagenMovil?.[0];

        if (archivoDesktop) {
            ({ url: imagenUrl, key: imagenKey } = await procesarImagenBanner(archivoDesktop, 'desktop'));
            if (banner.imagenKey) await eliminarImagenR2(banner.imagenKey).catch(() => {});
        }
        if (archivoMovil) {
            ({ url: imagenMovilUrl, key: imagenMovilKey } = await procesarImagenBanner(archivoMovil, 'movil'));
            if (banner.imagenMovilKey) await eliminarImagenR2(banner.imagenMovilKey).catch(() => {});
        }

        await banner.update({
            titulo, subtitulo, textoBoton, linkBoton, orden: orden || 0,
            activo: activo === 'true' || activo === true,
            imagenUrl, imagenKey, imagenMovilUrl, imagenMovilKey
        });
        return res.json({ success: true, mensaje: 'Banner actualizado correctamente.' });
    } catch (e) {
        console.error('actualizarBanner:', e);
        return res.status(400).json({ success: false, mensaje: e.publico ? e.message : 'Error al actualizar el banner.' });
    }
};

export const eliminarBanner = async (req, res) => {
    const { idBanner } = req.params;
    const banner = await BannersWeb.findByPk(idBanner);
    if (!banner) return res.status(404).json({ success: false, mensaje: 'Banner no encontrado.' });
    if (banner.imagenKey) await eliminarImagenR2(banner.imagenKey).catch(() => {});
    if (banner.imagenMovilKey) await eliminarImagenR2(banner.imagenMovilKey).catch(() => {});
    await banner.destroy();
    return res.json({ success: true, mensaje: 'Banner eliminado.' });
};

// ─── CENEFAS ─────────────────────────────────────────────────────────────────

export const listaCenefas = async (req, res) => {
    const currentPath = req.path;
    const cenefas = await CenefasWeb.findAll({ order: [['createdAt', 'DESC']] });
    return res.render('./administrador/web/cenefas', { currentPath, cenefas });
};

export const crearCenefa = async (req, res) => {
    try {
        const { texto, link, colorFondo, colorTexto, animacion } = req.body;
        await CenefasWeb.create({ texto, link, colorFondo: colorFondo || '#EC5FA3', colorTexto: colorTexto || '#FFFFFF', animacion: animacion || 'ninguna' });
        return res.json({ success: true, mensaje: 'Cenefa creada correctamente.' });
    } catch (e) {
        console.error('crearCenefa:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al crear la cenefa.' });
    }
};

export const actualizarCenefa = async (req, res) => {
    try {
        const { idCenefa } = req.params;
        const cenefa = await CenefasWeb.findByPk(idCenefa);
        if (!cenefa) return res.status(404).json({ success: false, mensaje: 'Cenefa no encontrada.' });
        const { texto, link, colorFondo, colorTexto, animacion, activo } = req.body;
        await cenefa.update({ texto, link, colorFondo, colorTexto, animacion: animacion || 'ninguna', activo: activo === 'true' || activo === true });
        return res.json({ success: true, mensaje: 'Cenefa actualizada correctamente.' });
    } catch (e) {
        console.error('actualizarCenefa:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar la cenefa.' });
    }
};

export const eliminarCenefa = async (req, res) => {
    const { idCenefa } = req.params;
    const cenefa = await CenefasWeb.findByPk(idCenefa);
    if (!cenefa) return res.status(404).json({ success: false, mensaje: 'Cenefa no encontrada.' });
    await cenefa.destroy();
    return res.json({ success: true, mensaje: 'Cenefa eliminada.' });
};

// ─── SECCIONES ───────────────────────────────────────────────────────────────

export const listaSecciones = async (req, res) => {
    const currentPath = req.path;
    const [secciones, categorias] = await Promise.all([
        SeccionesWeb.findAll({
            include: [{ model: Categorias, as: 'categoria', attributes: ['idCategoria', 'nombreCategoria'] }],
            order: [['orden', 'ASC']]
        }),
        Categorias.findAll({ where: { webActiva: true }, order: [['nombreCategoria', 'ASC']] })
    ]);
    return res.render('./administrador/web/secciones', { currentPath, secciones, categorias });
};

export const crearSeccion = async (req, res) => {
    try {
        const { titulo, idCategoria, orden } = req.body;
        let imagenUrl = null, imagenKey = null;

        if (req.file) {
            const buffer = await imagenWeb(req.file, { caja: { ancho: 800, alto: 600, ajuste: 'cover' } });
            const key = `web/secciones/${Date.now()}.webp`;
            imagenUrl = await subirImagenR2(buffer, key, 'image/webp');
            imagenKey = key;
        }

        await SeccionesWeb.create({ titulo, idCategoria: idCategoria || null, orden: orden || 0, imagenUrl, imagenKey });
        return res.json({ success: true, mensaje: 'Sección creada correctamente.' });
    } catch (e) {
        if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
        console.error('crearSeccion:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al crear la sección.' });
    }
};

export const actualizarSeccion = async (req, res) => {
    try {
        const { idSeccion } = req.params;
        const seccion = await SeccionesWeb.findByPk(idSeccion);
        if (!seccion) return res.status(404).json({ success: false, mensaje: 'Sección no encontrada.' });

        const { titulo, idCategoria, orden, activo } = req.body;
        let imagenUrl = seccion.imagenUrl, imagenKey = seccion.imagenKey;

        if (req.file) {
            if (seccion.imagenKey) await eliminarImagenR2(seccion.imagenKey).catch(() => {});
            const buffer = await imagenWeb(req.file, { caja: { ancho: 800, alto: 600, ajuste: 'cover' } });
            const key = `web/secciones/${Date.now()}.webp`;
            imagenUrl = await subirImagenR2(buffer, key, 'image/webp');
            imagenKey = key;
        }

        await seccion.update({ titulo, idCategoria: idCategoria || null, orden: orden || 0, activo: activo === 'true' || activo === true, imagenUrl, imagenKey });
        return res.json({ success: true, mensaje: 'Sección actualizada correctamente.' });
    } catch (e) {
        if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
        console.error('actualizarSeccion:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar la sección.' });
    }
};

export const eliminarSeccion = async (req, res) => {
    const { idSeccion } = req.params;
    const seccion = await SeccionesWeb.findByPk(idSeccion);
    if (!seccion) return res.status(404).json({ success: false, mensaje: 'Sección no encontrada.' });
    if (seccion.imagenKey) await eliminarImagenR2(seccion.imagenKey).catch(() => {});
    await seccion.destroy();
    return res.json({ success: true, mensaje: 'Sección eliminada.' });
};

// ─── POPUP ───────────────────────────────────────────────────────────────────

export const gestionPopup = async (req, res) => {
    const currentPath = req.path;
    const popup = await PopupWeb.findOne({ order: [['createdAt', 'DESC']] }) || await PopupWeb.create({ activo: false });
    return res.render('./administrador/web/popup', { currentPath, popup });
};

export const actualizarPopup = async (req, res) => {
    try {
        const { idPopup } = req.params;
        const popup = await PopupWeb.findByPk(idPopup);
        if (!popup) return res.status(404).json({ success: false, mensaje: 'Popup no encontrado.' });

        const { titulo, link, delaySegundos, activo } = req.body;
        let imagenUrl = popup.imagenUrl, imagenKey = popup.imagenKey;

        if (req.file) {
            if (popup.imagenKey) await eliminarImagenR2(popup.imagenKey).catch(() => {});
            const buffer = await imagenWeb(req.file, { caja: { ancho: 600, alto: 600, ajuste: 'inside' } });
            const key = `web/popup/${Date.now()}.webp`;
            imagenUrl = await subirImagenR2(buffer, key, 'image/webp');
            imagenKey = key;
        }

        await popup.update({ titulo, link, delaySegundos: delaySegundos || 3, activo: activo === 'true' || activo === true, imagenUrl, imagenKey });
        return res.json({ success: true, mensaje: 'Popup actualizado correctamente.' });
    } catch (e) {
        if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
        console.error('actualizarPopup:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar el popup.' });
    }
};

// ─── TRACKING Y ETIQUETAS ─────────────────────────────────────────────────────

export const listaEtiquetas = async (req, res) => {
    const currentPath = req.path;
    const etiquetas = await EtiquetasWeb.findAll({ order: [['createdAt', 'DESC']] });
    return res.render('./administrador/web/tracking', { currentPath, etiquetas });
};

export const crearEtiqueta = async (req, res) => {
    try {
        const { datos, error } = leerEtiquetaWeb(req.body);
        if (error) return res.status(400).json({ success: false, mensaje: error });
        await EtiquetasWeb.create(datos);
        return res.json({ success: true, mensaje: 'Etiqueta creada correctamente.' });
    } catch (e) {
        console.error('crearEtiqueta:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al crear la etiqueta.' });
    }
};

export const actualizarEtiqueta = async (req, res) => {
    try {
        const { idEtiqueta } = req.params;
        const etiqueta = await EtiquetasWeb.findByPk(idEtiqueta);
        if (!etiqueta) return res.status(404).json({ success: false, mensaje: 'Etiqueta no encontrada.' });
        const { datos, error } = leerEtiquetaWeb(req.body);
        if (error) return res.status(400).json({ success: false, mensaje: error });
        await etiqueta.update(datos);
        return res.json({ success: true, mensaje: 'Etiqueta actualizada correctamente.' });
    } catch (e) {
        console.error('actualizarEtiqueta:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar la etiqueta.' });
    }
};

export const eliminarEtiqueta = async (req, res) => {
    const { idEtiqueta } = req.params;
    const etiqueta = await EtiquetasWeb.findByPk(idEtiqueta);
    if (!etiqueta) return res.status(404).json({ success: false, mensaje: 'Etiqueta no encontrada.' });
    await etiqueta.destroy();
    return res.json({ success: true, mensaje: 'Etiqueta eliminada.' });
};

// ─── PÁGINAS SECUNDARIAS ─────────────────────────────────────────────────────

export const listaPaginas = async (req, res) => {
    const currentPath = req.path;
    const paginas = await PaginasWeb.findAll({ order: [['nombrePagina', 'ASC']] });
    return res.render('./administrador/web/paginas', { currentPath, paginas });
};

export const nuevaPaginaForm = async (req, res) => {
    return res.render('./administrador/web/paginas-form', {
        pagina: null, accion: 'crear'
    });
};

export const editarPaginaForm = async (req, res) => {
    const pagina = await PaginasWeb.findByPk(req.params.idPagina);
    if (!pagina) return res.redirect('/admin/web/paginas');
    return res.render('./administrador/web/paginas-form', {
        pagina: pagina.toJSON(), accion: 'editar'
    });
};

export const crearPagina = async (req, res) => {
    try {
        const { nombrePagina, slug, contenido, tags, activa } = req.body;
        const slugClean = slug.trim().toLowerCase();
        const existente = await PaginasWeb.findOne({ where: { slug: slugClean } });
        if (existente) return res.status(400).json({ success: false, mensaje: 'Ya existe una página con ese slug.' });
        await PaginasWeb.create({
            nombrePagina: nombrePagina.trim(),
            slug: slugClean,
            // El cuerpo se limpia ANTES de guardar, no al mostrarlo: si se guarda sucio,
            // basta con que una sola pantalla lo pinte sin escapar para que el script
            // corra. Sanear en la entrada deja la base con contenido en el que se puede
            // confiar.
            contenido: sanitizarContenidoPagina(contenido),
            tags: tags?.trim() || null,
            activa: activa === 'true' || activa === true
        });
        res.json({ success: true, mensaje: 'Página creada correctamente.' });
        revalidarTienda('pagina', slugClean);
        return;
    } catch (e) {
        console.error('crearPagina:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al crear la página.' });
    }
};

export const actualizarPagina = async (req, res) => {
    try {
        const { idPagina } = req.params;
        const { nombrePagina, slug, contenido, tags, activa } = req.body;
        const pagina = await PaginasWeb.findByPk(idPagina);
        if (!pagina) return res.status(404).json({ success: false, mensaje: 'Página no encontrada.' });
        const slugClean = slug.trim().toLowerCase();
        const existente = await PaginasWeb.findOne({ where: { slug: slugClean, idPagina: { [Op.ne]: idPagina } } });
        if (existente) return res.status(400).json({ success: false, mensaje: 'Ya existe una página con ese slug.' });
        const slugAnterior = pagina.slug;
        await pagina.update({
            nombrePagina: nombrePagina.trim(),
            slug: slugClean,
            contenido: sanitizarContenidoPagina(contenido),
            tags: tags?.trim() || null,
            activa: activa === 'true' || activa === true
        });
        res.json({ success: true, mensaje: 'Página actualizada correctamente.' });
        revalidarTienda('pagina', slugAnterior, slugClean);
        return;
    } catch (e) {
        console.error('actualizarPagina:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar la página.' });
    }
};

export const eliminarPagina = async (req, res) => {
    try {
        const pagina = await PaginasWeb.findByPk(req.params.idPagina);
        if (!pagina) return res.status(404).json({ success: false, mensaje: 'Página no encontrada.' });
        await pagina.destroy();
        res.json({ success: true, mensaje: 'Página eliminada.' });
        revalidarTienda('pagina', pagina.slug);
        return;
    } catch (e) {
        console.error('eliminarPagina:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al eliminar la página.' });
    }
};
