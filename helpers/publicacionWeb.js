import db from '../config/bd.js';
import { Productos } from '../models/index.js';
import { PRODUCTOS_CON_COLOR, bloquearColor, consultar, faltaParaWeb } from './fotosProducto.js';
import { errorPublico } from './helpers.js';
import { conReintentoPorBloqueo } from './reintentoBloqueo.js';
import { revalidarProductos } from './revalidarTienda.js';

/**
 * Publica o retira de la web TODAS las tallas de un color (decidido con el dueño el
 * 2026-12-25). Para publicar, cada producto activo del color necesita foto, precio público y
 * mayorista, y categoría; sin existencia sí se publica (la web lo muestra "Agotado"). Los
 * inactivos no se publican.
 */
export async function cambiarWebDeColor({ idFamilia, idColor, publicar }) {
    if (typeof publicar !== 'boolean') throw errorPublico('Di si el color se publica o se retira.', 400);
    const cambiados = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
        const ids = (await bloquearColor(idFamilia, idColor, transaction)).map(p => p.idProducto);
        const productos = await consultar(`${PRODUCTOS_CON_COLOR} AND p.idProducto IN (:ids)`, { ids }, transaction);
        const elegidos = publicar ? productos.filter(p => p.activo) : productos;
        if (publicar) {
            if (!elegidos.length) throw errorPublico('Este color no tiene productos activos.', 409);
            const falta = faltaParaWeb(elegidos);
            if (falta.length) throw errorPublico(`Para publicarlo falta: ${falta.join(', ')}.`, 409);
        }
        const porCambiar = elegidos.filter(p => Boolean(p.web) !== publicar);
        if (porCambiar.length) await Productos.update({ web: publicar }, { where: { idProducto: porCambiar.map(p => p.idProducto) }, transaction });
        return porCambiar;
    }));
    if (cambiados.length) await revalidarFamilia(idFamilia, cambiados);
    return { productos: cambiados.length };
}

// Las fichas de los demás colores muestran este en su selector: se regeneran también.
async function revalidarFamilia(idFamilia, cambiados) {
    try {
        const publicados = await Productos.findAll({ where: { idFamilia, web: true }, attributes: ['slug', 'web'], raw: true });
        revalidarProductos([...cambiados.map(p => ({ ...p, web: true })), ...publicados]);
    } catch (e) {
        console.error('[publicacionWeb] no se pudo avisar a la tienda:', e.message);
    }
}
