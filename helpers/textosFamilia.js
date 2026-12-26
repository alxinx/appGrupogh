import db from '../config/bd.js';
import { Atributos } from '../models/index.js';
import { PRODUCTOS_CON_COLOR, consultar, exigirFamilia } from './fotosProducto.js';
import { errorPublico, sanitizarHTML } from './helpers.js';
import { escaparHtml } from '../src/js/escaparHtml.js';
import { conReintentoPorBloqueo } from './reintentoBloqueo.js';
import { normalizarTexto } from './registroWeb.js';
import { revalidarProductos } from './revalidarTienda.js';

// Textos de la web por familia (decidido con el dueño el 2026-12-25): se escriben una vez y
// quedan en todos sus productos; `{color}` se cambia por el color de cada uno. Solo llenan lo
// que está vacío, salvo que se pida reemplazar.

export const LIMITES_TEXTOS = { base: 1500, descripcion: 3000, frase: 300, meta: 160, etiquetas: 255 };

const enTexto = (color) => color.toLowerCase().replace(/\s*\+\s*/g, ' y ');

/** El nombre de color más largo, como se escribe en un texto: con él se mide si la meta cabe. */
export const colorMasLargo = (nombres) => nombres.map(enTexto).reduce((a, b) => (b.length > a.length ? b : a), '');

/** Cambia `{color}` por el nombre del color, con mayúscula si abre el texto. */
export function conColor(texto, color) {
    const t = texto.replace(/\{color\}/gi, enTexto(color));
    return /^\{color\}/i.test(texto) ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

/** Los colores de la familia con sus productos: `[{ idColor, nombre, ids }]`. */
export async function coloresDeFamilia(idFamilia, transaction) {
    const familia = await exigirFamilia(idFamilia, transaction);
    const productos = await consultar(`${PRODUCTOS_CON_COLOR} AND p.idFamilia = :idFamilia ORDER BY p.idProducto`, { idFamilia }, transaction);
    const nombres = new Map((await Atributos.findAll({ where: { idAtributo: [...new Set(productos.map(p => p.idColor))] }, attributes: ['idAtributo', 'valor'], raw: true, transaction }))
        .map(a => [a.idAtributo, a.valor]));
    const colores = [...Map.groupBy(productos, p => p.idColor)].filter(([id]) => nombres.has(id))
        .map(([idColor, suyos]) => ({ idColor, nombre: nombres.get(idColor), ids: suyos.map(p => p.idProducto) }));
    if (!colores.length) throw errorPublico('La familia no tiene productos con color.', 409);
    return { nombre: familia.nombreFamilia, colores, productos };
}

const VACIO = (campo) => `TRIM(COALESCE(${campo}, '')) = ''`;

/** Cuántos productos de la familia siguen sin cada texto. */
export async function resumenTextosFamilia(idFamilia) {
    const [r] = await consultar(`SELECT COUNT(*) productos, SUM(${VACIO('p.descripcion')}) sinDescripcion,
        SUM(${VACIO('p.metaDescripcion')}) sinMeta, SUM(${VACIO('p.tags')}) sinEtiquetas
        FROM PRODUCTOS p JOIN (${PRODUCTOS_CON_COLOR} AND p.idFamilia = :idFamilia) x ON x.idProducto = p.idProducto`, { idFamilia });
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v) || 0]));
}

// Las etiquetas del producto: primero la suya ("Body Venecia negro") y luego las generales que quepan.
function etiquetasDe(generales, propia) {
    const salida = [];
    for (const e of [propia, ...generales]) {
        if (salida.some(x => x.toLowerCase() === e.toLowerCase())) continue;
        if ([...salida, e].join(', ').length > LIMITES_TEXTOS.etiquetas) break;
        salida.push(e);
    }
    return salida.join(', ');
}

/** Guarda los textos en todos los productos con color de la familia. */
export async function guardarTextosFamilia({ idFamilia, descripcion, metaDescripcion, etiquetas, frases, reemplazar = false }) {
    const parrafos = String(descripcion ?? '').split(/\n+/).map(normalizarTexto).filter(Boolean);
    const meta = normalizarTexto(metaDescripcion);
    const generales = String(etiquetas ?? '').split(',').map(normalizarTexto).filter(Boolean);
    const frase = (id) => normalizarTexto(frases?.[id]);
    if (!parrafos.length && !meta && !generales.length) throw errorPublico('Escribe al menos la descripción, la meta descripción o las etiquetas.', 400);
    if (parrafos.join('\n').length > LIMITES_TEXTOS.descripcion) throw errorPublico(`La descripción admite máximo ${LIMITES_TEXTOS.descripcion} caracteres.`, 400);

    const { cambiados, productos } = await conReintentoPorBloqueo(() => db.transaction(async (transaction) => {
        const { nombre, colores, productos } = await coloresDeFamilia(idFamilia, transaction);
        let cambiados = 0;
        for (const c of colores) {
            if (frase(c.idColor).length > LIMITES_TEXTOS.frase) throw errorPublico(`La frase de ${c.nombre} admite máximo ${LIMITES_TEXTOS.frase} caracteres.`, 400);
            const suMeta = conColor(meta, c.nombre);
            if (suMeta.length > LIMITES_TEXTOS.meta) throw errorPublico(`La meta descripción queda en ${suMeta.length} caracteres con el color ${c.nombre}. El máximo es ${LIMITES_TEXTOS.meta}.`, 400);
            const valores = {
                descripcion: parrafos.length && sanitizarHTML([...parrafos, frase(c.idColor)].filter(Boolean).map(p => `<p>${escaparHtml(conColor(p, c.nombre))}</p>`).join('')),
                metaDescripcion: suMeta,
                tags: generales.length && etiquetasDe(generales, `${nombre} ${enTexto(c.nombre)}`.toLowerCase())
            };
            const campos = Object.keys(valores).filter(k => valores[k]);
            // Un UPDATE por color (no por producto). Sin `reemplazar`, un campo con texto se queda como está.
            const [, r] = await db.query(`UPDATE PRODUCTOS SET ${campos.map(k => `${k} = ${reemplazar ? `:${k}` : `IF(${VACIO(k)}, :${k}, ${k})`}`).join(', ')}, updatedAt = UTC_TIMESTAMP()
                WHERE idProducto IN (:ids)${reemplazar ? '' : ` AND (${campos.map(VACIO).join(' OR ')})`}`,
            { replacements: { ...valores, ids: c.ids }, transaction });
            cambiados += r?.affectedRows ?? 0;
        }
        return { cambiados, productos };
    }));
    revalidarProductos(productos);
    return { productos: cambiados };
}
