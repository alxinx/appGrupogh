import { WEB_STORE_URL } from '../config/marca.js';

// Avisa a la tienda (grupoghweb) que una ficha de producto o una página de contenido cambió,
// para que regenere SOLO esa ruta en vez de esperar a que venza su caché (POST /api/revalidar).
//
// Dispara y olvida: el llamador NO hace await y esta función nunca lanza. Un fallo de la
// revalidación (tienda caída, secreto mal puesto, timeout) se loguea y ya: jamás puede impedir
// que se guarde un producto o una página. El secreto va en el header y no se imprime nunca.

const TIMEOUT_MS = 4000;
// Mismo criterio que valida la tienda: un slug es un identificador simple, nada de "/" ni "..".
const SLUG_VALIDO = /^[a-z0-9_][a-z0-9_-]{0,150}$/i;

const TIPOS = { producto: 'producto', pagina: 'pagina' };

const avisarUno = async (tipo, slug, secreto) => {
    try {
        const url = `${WEB_STORE_URL}/api/revalidar?${tipo}=${encodeURIComponent(slug)}`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'x-revalidate-secret': secreto },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) console.warn(`[revalidar] ${tipo} "${slug}": la tienda respondió ${res.status}`);
    } catch (e) {
        console.warn(`[revalidar] ${tipo} "${slug}": ${e.name === 'TimeoutError' ? 'sin respuesta a tiempo' : e.message}`);
    }
};

/**
 * @param {'producto'|'pagina'} tipo
 * @param {...(string|null|undefined)} slugs  El anterior y el nuevo si el slug cambió; repetidos y vacíos se descartan.
 */
export const revalidarTienda = (tipo, ...slugs) => {
    if (!TIPOS[tipo]) return;
    const secreto = process.env.REVALIDATE_SECRET;
    if (!secreto) return; // sin configurar (p. ej. en local): no hay nada que avisar

    const unicos = [...new Set(slugs.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()))];
    for (const slug of unicos) {
        if (!SLUG_VALIDO.test(slug)) {
            console.warn(`[revalidar] ${tipo}: slug no válido para revalidar, se omite`);
            continue;
        }
        // Sin await a propósito; avisarUno atrapa todo su error.
        avisarUno(tipo, slug, secreto);
    }
};

/** Regenera las fichas de los productos publicados (`{ slug, web }`); los demás no tienen ficha. */
export const revalidarProductos = (productos) => revalidarTienda('producto', ...productos.filter(p => p.web).map(p => p.slug));
