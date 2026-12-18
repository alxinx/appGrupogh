/**
 * El HTML con formato que guarda el panel (descripciones de producto), saneado en el
 * navegador con las mismas reglas que `sanitizarHTML` del servidor. Lo usan la vista previa
 * del editor (editorMetaDescripcion.js) y el detalle de producto del punto de venta.
 *
 * No es la garantía: el servidor ya sanea al guardar. Esto evita pintar con innerHTML algo
 * que no pasó por ahí (un dato viejo, uno importado) y que la vista previa mienta.
 */

// Espejo exacto de helpers/helpers.js -> sanitizarHTML. Si allá cambia, acá también.
const ETIQUETAS = ['b', 'i', 'em', 'strong', 'p', 'br', 'ul', 'ol', 'li', 'h3', 'h4', 'a'];
const ATRIBUTOS = { a: ['href', 'target', 'rel'] };
const ESQUEMAS  = ['http:', 'https:', 'mailto:'];

/** Deja solo lo que el servidor va a aceptar. Devuelve HTML seguro para pintar con innerHTML. */
export function sanearHtml(html) {
    const doc = new DOMParser().parseFromString(`<div id="raiz">${html}</div>`, 'text/html');
    const raiz = doc.getElementById('raiz');

    const limpiar = (nodo) => {
        [...nodo.children].forEach(el => {
            const tag = el.tagName.toLowerCase();
            if (!ETIQUETAS.includes(tag)) {
                // Se conserva el texto interior, igual que hace sanitize-html por defecto.
                el.replaceWith(...el.childNodes);
                return;
            }
            const permitidos = ATRIBUTOS[tag] || [];
            [...el.attributes].forEach(at => {
                if (!permitidos.includes(at.name)) { el.removeAttribute(at.name); return; }
                if (at.name === 'href') {
                    // Bloquea javascript: y data:; solo pasan los esquemas de la lista.
                    try {
                        const u = new URL(at.value, window.location.origin);
                        if (!ESQUEMAS.includes(u.protocol)) el.removeAttribute('href');
                    } catch { el.removeAttribute('href'); }
                }
            });
            limpiar(el);
        });
    };
    limpiar(raiz);
    return raiz.innerHTML;
}

/** Texto plano: es lo que termina en la etiqueta <meta name="description">. */
export const aTextoPlano = (html) => {
    const d = new DOMParser().parseFromString(html, 'text/html');
    return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
};
