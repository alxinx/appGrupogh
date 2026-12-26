// "Fotos por familia" (menú "Más" del listado de inventario): una foto por color, para todas
// sus tallas. App de React frontend/src/apps/fotosFamilia; reglas en helpers/fotosProducto.js.
import { archivosApp } from '../../helpers/appsReact.js';
import { cambiarWebDeColor } from '../../helpers/publicacionWeb.js';
import { redactarTextosFamilia } from '../../helpers/redaccionIa.js';
import { LIMITES_TEXTOS, colorMasLargo, guardarTextosFamilia, resumenTextosFamilia } from '../../helpers/textosFamilia.js';
import { crearLimitador } from '../../middlewares/loginRateLimit.js';
import { errorPublico } from '../../helpers/helpers.js';
import { familiasConFotos, fotosDeFamilia, agregarFotoAColor, quitarFotoDeColor, elegirPrincipalDeColor, moverFotoDeColor, contarCompletables, completarFotosPorTalla } from '../../helpers/fotosProducto.js';

const responder = (respaldo, trabajo) => async (req, res) => {
    try {
        return res.json({ ok: true, ...(await trabajo(req)) });
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ ok: false, mensaje: e.message });
        console.error('fotosFamiliaController:', e);
        return res.status(500).json({ ok: false, mensaje: respaldo });
    }
};

// GET /admin/inventario/fotos
export const homeFotosFamilia = (req, res) => res.render('./administrador/inventarios/fotosFamilia', {
    pagina: 'Inventarios y Productos',
    subPagina: 'Fotos por familia',
    currentPath: '/inventario',
    appFotos: archivosApp('fotosFamilia')
});

// GET /admin/inventario/fotos/api
export const familiasFotosJson = responder('No se pudieron cargar las familias.', async () => {
    const [familias, completables] = await Promise.all([familiasConFotos(), contarCompletables()]);
    return { familias, completables };
});

// GET /admin/inventario/fotos/api/:idFamilia
export const fotosFamiliaJson = responder('No se pudo cargar la familia.', async (req) => {
    const [familia, textos] = await Promise.all([fotosDeFamilia(req.params.idFamilia), resumenTextosFamilia(req.params.idFamilia)]);
    return { familia: { ...familia, textos: { ...textos, limites: LIMITES_TEXTOS, colorMasLargo: colorMasLargo(familia.colores.map(c => c.nombre)) } } };
});

// POST /admin/inventario/fotos/api/:idFamilia — multipart: foto, idColor, idFoto, principal ('1')
export const subirFotoColor = responder('No se pudo guardar la foto. Intenta de nuevo.', (req) => agregarFotoAColor({
    idFamilia: req.params.idFamilia, idColor: req.body.idColor, idFoto: req.body.idFoto, buffer: req.file?.buffer,
    principal: req.body.principal === '1'
}));

// POST /admin/inventario/fotos/api/:idFamilia/quitar — { idColor, nombre }
export const quitarFotoColor = responder('No se pudo quitar la foto. Intenta de nuevo.', async (req) => {
    await quitarFotoDeColor({ idFamilia: req.params.idFamilia, idColor: req.body.idColor, nombreImagen: req.body.nombre });
    return {};
});

// POST /admin/inventario/fotos/api/:idFamilia/principal — { idColor, nombre }
export const elegirPrincipal = responder('No se pudo cambiar la principal. Intenta de nuevo.', async (req) => {
    await elegirPrincipalDeColor({ idFamilia: req.params.idFamilia, idColor: req.body.idColor, nombreImagen: req.body.nombre });
    return {};
});

// POST /admin/inventario/fotos/api/:idFamilia/mover — { idColor, idColorDestino, nombre }
export const moverFoto = responder('No se pudo mover la foto. Intenta de nuevo.', async (req) => {
    const { idColor, idColorDestino, nombre } = req.body;
    await moverFotoDeColor({ idFamilia: req.params.idFamilia, idColor, idColorDestino, nombreImagen: nombre });
    return {};
});

// POST /admin/inventario/fotos/api/:idFamilia/web — { idColor, publicar }
export const webColor = responder('No se pudo cambiar la publicación. Intenta de nuevo.', (req) =>
    cambiarWebDeColor({ idFamilia: req.params.idFamilia, idColor: req.body.idColor, publicar: req.body.publicar }));

// Cada redacción se paga: tope por usuario.
const limiteRedaccion = crearLimitador({ max: 40, ventanaMs: 60 * 60 * 1000, claves: (req) => [`ia:${req.usuario.idUsuario}`] });

// POST /admin/inventario/fotos/api/:idFamilia/redactar — { base }. No guarda: devuelve el borrador.
export const redactarTextos = responder('No se pudo redactar. Intenta de nuevo.', async (req) => {
    const espera = limiteRedaccion.segundosBloqueo(req);
    if (espera) throw errorPublico(`Llegaste al máximo de redacciones por hora. Intenta en ${Math.ceil(espera / 60)} min.`, 429);
    limiteRedaccion.registrar(req);
    return { borrador: await redactarTextosFamilia({ idFamilia: req.params.idFamilia, base: req.body.base }) };
});

// POST /admin/inventario/fotos/api/:idFamilia/textos — { descripcion, metaDescripcion, etiquetas, frases, reemplazar }
export const guardarTextos = responder('No se pudieron guardar los textos. Intenta de nuevo.', (req) => {
    const { descripcion, metaDescripcion, etiquetas, frases, reemplazar } = req.body;
    return guardarTextosFamilia({ idFamilia: req.params.idFamilia, descripcion, metaDescripcion, etiquetas, frases, reemplazar: reemplazar === true });
});

// POST /admin/inventario/fotos/api/completar-tallas
export const completarTallas = responder('No se pudieron completar las fotos. Intenta de nuevo.', async () => ({ productos: await completarFotosPorTalla() }));
