import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { esDesarrollo } from '../config/entorno.js';
import { Atributos, Familia, Imagenes } from '../models/index.js';
import { borrarObjetos } from './almacenamientoDocumentos.js';
import { urlProductosR2 } from './catalogoWeb.js';
import { errorPublico } from './helpers.js';
import { generarSlugDe } from './productos.js';
import { imagenAWebpSegura } from './imagenSegura.js';
import { subirImagenR2 } from './imagenesWeb.js';
import { conReintentoPorBloqueo } from './reintentoBloqueo.js';
import { revalidarTienda } from './revalidarTienda.js';

// Fotos de producto por familia y color (decidido con el dueño el 2026-12-25). Cada color y
// talla es un producto aparte, pero la foto de "Negro" sirve para todas las tallas de Negro:
// se sube UNA vez y las filas de IMAGENES de esos productos apuntan al mismo archivo. Por eso
// un archivo solo se borra de R2 cuando ningún producto lo usa (borrarFotosSinUso).

export const FOTO_PRODUCTO = { ancho: 1000, alto: 1000, ajuste: 'inside' };

/**
 * Nombre de archivo que dice qué se ve ("body-venecia-negro-<id>.webp"): los buscadores lo
 * leen. El id lo hace único; cabe en los 100 caracteres de IMAGENES.nombreImagen.
 */
export function nombreArchivoFoto(texto, id = randomUUID()) {
    const base = generarSlugDe(texto ?? '').slice(0, 58).replace(/^[-_]+|[-_]+$/g, '') || 'producto';
    return `${base}-${id}.webp`;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Productos de una familia con su talla, su color, cuántas fotos tienen y lo que hace falta
// para publicarlos en la web (helpers/publicacionWeb.js). idAtributos es
// "idTalla|idColor" (helpers/catalogoWeb.js, idsDeAtributos).
export const PRODUCTOS_CON_COLOR = `
    SELECT p.idProducto, p.idFamilia, p.slug, p.web, p.activo,
           (p.precioVentaPublicoFinal > 0 AND p.precioVentaMayorista > 0) conPrecio,
           (COALESCE(p.idCategoria, '') REGEXP '^[1-9]') conCategoria,
           CAST(SUBSTRING_INDEX(v.idAtributos, '|', 1) AS UNSIGNED) idTalla,
           CAST(SUBSTRING_INDEX(v.idAtributos, '|', -1) AS UNSIGNED) idColor,
           COALESCE(i.fotos, 0) fotos
    FROM PRODUCTOS p
    JOIN VARIACION_PRODUCTO v ON v.idProducto = p.idProducto AND v.idAtributos LIKE '%|%'
    LEFT JOIN (SELECT idProducto, COUNT(*) fotos FROM IMAGENES GROUP BY idProducto) i ON i.idProducto = p.idProducto
    WHERE p.idFamilia IS NOT NULL`;

export const consultar = (sql, replacements = {}, transaction = undefined) =>
    db.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/** Todo producto con fotos tiene una principal: si no la tiene, pasa a serlo la más antigua. */
export async function asegurarPrincipal(idsProductos, transaction) {
    if (!idsProductos.length) return;
    await db.query(`UPDATE IMAGENES i JOIN (
            SELECT MIN(idMultimedia) id FROM IMAGENES WHERE idProducto IN (:ids)
            GROUP BY idProducto HAVING SUM(tipo = 'principal') = 0
        ) x ON x.id = i.idMultimedia SET i.tipo = 'principal'`,
    { replacements: { ids: idsProductos }, transaction });
}

/** Deja esa foto como la única principal de esos productos (que ya la tienen). */
async function ponerPrincipal(idsProductos, nombreImagen, transaction) {
    await db.query("UPDATE IMAGENES SET tipo = IF(nombreImagen = :nombreImagen, 'principal', 'galeria') WHERE idProducto IN (:ids)",
        { replacements: { ids: idsProductos, nombreImagen }, transaction });
}

/** Agrega la foto a los productos que no la tengan; sin `medidas`, toma las de la que ya estaba. */
async function agregarFilas(ids, nombreImagen, transaction, medidas = null) {
    const yaEstan = await Imagenes.findAll({ where: { idProducto: ids, nombreImagen }, attributes: ['idProducto', 'ancho', 'alto'], raw: true, transaction });
    const { ancho = null, alto = null } = medidas ?? yaEstan[0] ?? {};
    const puestos = new Set(yaEstan.map(i => i.idProducto));
    await Imagenes.bulkCreate(ids.filter(id => !puestos.has(id)).map(idProducto => ({ idProducto, nombreImagen, ancho, alto, tipo: 'galeria' })), { transaction });
    return puestos.size;
}

/**
 * Borra de R2 los archivos que ya no usa ningún producto. Se llama después del commit y nunca
 * lanza. En desarrollo no borra: el bucket puede ser el mismo de producción, y ahí el archivo
 * sí se está usando.
 */
export async function borrarFotosSinUso(nombres) {
    const unicos = [...new Set(nombres)];
    if (!unicos.length || esDesarrollo()) return;
    try {
        const enUso = await Imagenes.findAll({ where: { nombreImagen: unicos }, attributes: ['nombreImagen'], raw: true });
        const usados = new Set(enUso.map(i => i.nombreImagen));
        await borrarObjetos(unicos.filter(n => !usados.has(n)).map(n => `productos/${n}`));
    } catch (e) {
        console.error('[fotos] no se pudieron limpiar archivos:', e.message);
    }
}

export const revalidar = (productos) => revalidarTienda('producto', ...productos.filter(p => p.web).map(p => p.slug));

// Un producto (alias x de PRODUCTOS_CON_COLOR) que cumple todo para salir en la web.
const LISTO_PARA_WEB = 'x.activo AND x.conPrecio AND x.conCategoria AND x.fotos > 0';

/** Qué le falta a esos productos para publicarse, en palabras del operador. */
export const faltaParaWeb = (productos) => [
    ['fotos', 'foto'], ['conPrecio', 'precio público y mayorista'], ['conCategoria', 'categoría']
].filter(([campo]) => productos.some(p => !Number(p[campo]))).map(([, nombre]) => nombre);

/** Las familias con cuántos de sus colores ya tienen foto en todas sus tallas. */
export async function familiasConFotos() {
    const filas = await consultar(`
        SELECT f.idFamilia, f.nombreFamilia nombre, COUNT(DISTINCT x.idProducto) productos, COUNT(DISTINCT x.idColor) colores,
               COUNT(DISTINCT CASE WHEN x.fotos = 0 THEN x.idColor END) pendientes,
               COUNT(DISTINCT CASE WHEN ${LISTO_PARA_WEB} AND NOT x.web THEN x.idColor END) porPublicar
        FROM (${PRODUCTOS_CON_COLOR}) x JOIN FAMILIA f ON f.idFamilia = x.idFamilia
        GROUP BY f.idFamilia, f.nombreFamilia ORDER BY f.nombreFamilia, f.idFamilia`);
    return filas.map(f => ({ ...f, productos: Number(f.productos), colores: Number(f.colores), pendientes: Number(f.pendientes), porPublicar: Number(f.porPublicar) }));
}

/** Una familia con sus colores: tallas, fotos que ya tiene y cuántos productos siguen sin foto. */
export async function fotosDeFamilia(idFamilia) {
    if (!UUID.test(String(idFamilia))) throw errorPublico('La familia no existe.', 404);
    const familia = await Familia.findByPk(idFamilia, { attributes: ['idFamilia', 'nombreFamilia'], raw: true });
    if (!familia) throw errorPublico('La familia no existe.', 404);
    const productos = await consultar(`${PRODUCTOS_CON_COLOR} AND p.idFamilia = :idFamilia ORDER BY idTalla, p.idProducto`, { idFamilia });
    const [atributos, imagenes] = await Promise.all([
        Atributos.findAll({ raw: true }),
        Imagenes.findAll({
            where: { idProducto: productos.map(p => p.idProducto) }, attributes: ['idProducto', 'nombreImagen', 'tipo'],
            order: [['tipo', 'ASC'], ['idMultimedia', 'ASC']], raw: true
        })
    ]);
    const atributo = new Map(atributos.map(a => [a.idAtributo, a]));
    const producto = new Map(productos.map(p => [p.idProducto, p]));
    const colores = new Map();
    for (const p of productos) {
        const a = atributo.get(p.idColor);
        if (!colores.has(p.idColor)) {
            colores.set(p.idColor, { idColor: p.idColor, nombre: a?.valor ?? 'Sin nombre', tonos: [a?.codigo1, a?.codigo2].filter(Boolean), tallas: [], productos: 0, sinFoto: 0, activos: [], enWeb: 0, fotos: new Map() });
        }
        const c = colores.get(p.idColor);
        c.productos++;
        if (!p.fotos) c.sinFoto++;
        if (p.activo) { c.activos.push(p); if (p.web) c.enWeb++; }
        c.tallas.push(atributo.get(p.idTalla)?.valor ?? '—');
    }
    for (const i of imagenes) {
        const p = producto.get(i.idProducto);
        const { fotos } = colores.get(p.idColor);
        if (!fotos.has(i.nombreImagen)) fotos.set(i.nombreImagen, { nombre: i.nombreImagen, url: `${urlProductosR2()}${i.nombreImagen}`, tallas: [], principal: true });
        // Principal = lo es en todas las tallas que la tienen.
        if (i.tipo !== 'principal') fotos.get(i.nombreImagen).principal = false;
        fotos.get(i.nombreImagen).tallas.push(atributo.get(p.idTalla)?.valor ?? '—');
    }
    return {
        idFamilia: familia.idFamilia,
        nombre: familia.nombreFamilia,
        // Los que no tienen foto, arriba: es lo que hay que hacer.
        colores: [...colores.values()].map(({ activos, ...c }) => ({ ...c, fotos: [...c.fotos.values()], activos: activos.length, faltaWeb: faltaParaWeb(activos) }))
            .sort((a, b) => (b.sinFoto > 0) - (a.sinFoto > 0) || a.nombre.localeCompare(b.nombre, 'es')),
        // Todos los nombres de color, para que "azul-rey.jpg" no se asigne al color "Azul".
        catalogoColores: atributos.filter(a => a.tipo === 'COLOR').map(a => a.valor)
    };
}

// Los productos de ese color, bloqueados: dos guardados a la vez no dejan dos principales.
export async function bloquearColor(idFamilia, idColor, transaction) {
    if (!UUID.test(String(idFamilia)) || !(Number(idColor) > 0)) throw errorPublico('Elige un color de la familia.', 400);
    const productos = await consultar(`SELECT p.idProducto, p.slug, p.web FROM PRODUCTOS p
        WHERE p.idFamilia = :idFamilia AND p.idProducto IN (
            SELECT idProducto FROM VARIACION_PRODUCTO WHERE idAtributos LIKE :patron)
        ORDER BY p.idProducto FOR UPDATE`, { idFamilia, patron: `%|${Number(idColor)}` }, transaction);
    if (!productos.length) throw errorPublico('Ese color no está en la familia.', 404);
    return productos;
}

/**
 * Sube una foto y la pone en todas las tallas de un color. Se agrega a las que haya; queda de
 * principal solo donde no había ninguna, salvo que se pida (`principal`). `idFoto` lo pone el
 * navegador: si reintenta una que ya se guardó (se cortó la respuesta), no se duplica.
 */
export async function agregarFotoAColor({ idFamilia, idColor, idFoto, buffer, principal = false }) {
    // Se revisa el color antes de gastar la conversión y la subida.
    await db.transaction(t => bloquearColor(idFamilia, idColor, t));
    const [familia, color] = await Promise.all([
        Familia.findByPk(idFamilia, { attributes: ['nombreFamilia'], raw: true }),
        Atributos.findByPk(Number(idColor), { attributes: ['valor'], raw: true })
    ]);
    const nombreImagen = nombreArchivoFoto(`${familia?.nombreFamilia ?? ''} ${color?.valor ?? ''}`,
        UUID.test(String(idFoto)) ? String(idFoto).toLowerCase() : undefined);
    const foto = await imagenAWebpSegura(buffer, { caja: FOTO_PRODUCTO });
    if (!foto.ok) throw errorPublico(foto.mensaje, 400);
    await subirImagenR2(foto.buffer, `productos/${nombreImagen}`);

    let productos;
    try {
        productos = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
            const filas = await bloquearColor(idFamilia, idColor, transaction);
            const ids = filas.map(p => p.idProducto);
            await agregarFilas(ids, nombreImagen, transaction, foto);
            if (principal) await ponerPrincipal(ids, nombreImagen, transaction);
            else await asegurarPrincipal(ids, transaction);
            return filas;
        }));
    } catch (e) {
        await borrarFotosSinUso([nombreImagen]);
        throw e;
    }
    revalidar(productos);
    return { productos: productos.length };
}

/** Elige la principal de un color, en todas sus tallas: la que no tenía esa foto la recibe. */
export async function elegirPrincipalDeColor({ idFamilia, idColor, nombreImagen }) {
    const nombre = String(nombreImagen ?? '');
    const productos = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
        const filas = await bloquearColor(idFamilia, idColor, transaction);
        const ids = filas.map(p => p.idProducto);
        // Solo una foto que ya es de este color; si no hay ninguna, el error deshace todo.
        if (!await agregarFilas(ids, nombre, transaction)) throw errorPublico('Esa foto ya no está en el color.', 404);
        await ponerPrincipal(ids, nombre, transaction);
        return filas;
    }));
    revalidar(productos);
}

/**
 * Pasa una foto de un color a otro de la misma familia, en todas sus tallas y en un solo paso.
 * En el destino es principal solo donde no había; en el origen toma su lugar la siguiente.
 */
export async function moverFotoDeColor({ idFamilia, idColor, idColorDestino, nombreImagen }) {
    if (Number(idColor) === Number(idColorDestino)) throw errorPublico('La foto ya está en ese color.', 400);
    const where = { nombreImagen: String(nombreImagen ?? '') };
    const productos = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
        const origen = await bloquearColor(idFamilia, idColor, transaction);
        const destino = await bloquearColor(idFamilia, idColorDestino, transaction);
        const [idsOrigen, idsDestino] = [origen, destino].map(filas => filas.map(p => p.idProducto));
        const foto = await Imagenes.findOne({ where: { ...where, idProducto: idsOrigen }, attributes: ['ancho', 'alto'], raw: true, transaction });
        if (!foto) throw errorPublico('Esa foto ya no está en el color.', 404);
        await agregarFilas(idsDestino, where.nombreImagen, transaction, foto);
        await Imagenes.destroy({ where: { ...where, idProducto: idsOrigen }, transaction });
        await asegurarPrincipal([...idsOrigen, ...idsDestino], transaction);
        return [...origen, ...destino];
    }));
    revalidar(productos);
}

/** Quita una foto de todas las tallas de un color. Si era la principal, toma su lugar la siguiente. */
export async function quitarFotoDeColor({ idFamilia, idColor, nombreImagen }) {
    const productos = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
        const filas = await bloquearColor(idFamilia, idColor, transaction);
        const ids = filas.map(p => p.idProducto);
        const quitadas = await Imagenes.destroy({ where: { idProducto: ids, nombreImagen: String(nombreImagen ?? '') }, transaction });
        if (!quitadas) throw errorPublico('Esa foto ya no está en el color.', 404);
        await asegurarPrincipal(ids, transaction);
        return filas;
    }));
    await borrarFotosSinUso([nombreImagen]);
    revalidar(productos);
}

// Un producto sin foto cuyo color ya la tiene en otra talla. `donante` = la talla con más fotos.
const FALTAN_POR_TALLA = `
    WITH base AS (${PRODUCTOS_CON_COLOR}),
    donantes AS (SELECT idFamilia, idColor, idProducto,
        ROW_NUMBER() OVER (PARTITION BY idFamilia, idColor ORDER BY fotos DESC, idProducto) puesto FROM base WHERE fotos > 0)
    SELECT DISTINCT b.idProducto, b.slug, b.web, d.idProducto donante
    FROM base b JOIN donantes d ON d.idFamilia = b.idFamilia AND d.idColor = b.idColor AND d.puesto = 1
    WHERE b.fotos = 0`;

export const contarCompletables = async () => (await consultar(FALTAN_POR_TALLA)).length;

/** Copia a cada producto sin foto las de otra talla de su mismo color. No sube nada. */
export async function completarFotosPorTalla() {
    const productos = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
        // Se bloquea antes de leer lo que se copia: dos clics a la vez no duplican filas.
        const candidatos = await consultar(FALTAN_POR_TALLA, {}, transaction);
        if (!candidatos.length) return [];
        await consultar('SELECT idProducto FROM PRODUCTOS WHERE idProducto IN (:ids) ORDER BY idProducto FOR UPDATE',
            { ids: candidatos.map(p => p.idProducto) }, transaction);
        const yaTienen = new Set((await consultar('SELECT DISTINCT idProducto FROM IMAGENES WHERE idProducto IN (:ids) FOR SHARE',
            { ids: candidatos.map(p => p.idProducto) }, transaction)).map(i => i.idProducto));
        const faltan = candidatos.filter(p => !yaTienen.has(p.idProducto));
        if (!faltan.length) return [];
        const fotos = await Imagenes.findAll({
            where: { idProducto: [...new Set(faltan.map(p => p.donante))] },
            attributes: ['idProducto', 'nombreImagen', 'tipo', 'ancho', 'alto'], order: [['idMultimedia', 'ASC']], raw: true, transaction
        });
        const porDonante = Map.groupBy(fotos, f => f.idProducto);
        await Imagenes.bulkCreate(faltan.flatMap(p => (porDonante.get(p.donante) || [])
            .map(({ idProducto: _, ...foto }) => ({ ...foto, idProducto: p.idProducto }))), { transaction });
        await asegurarPrincipal(faltan.map(p => p.idProducto), transaction);
        return faltan;
    }));
    revalidar(productos);
    return productos.length;
}
