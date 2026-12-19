// Las etiquetas de marketing de la tienda web (Google Tag Manager, Google Analytics, píxel de
// Meta…), que se cargan en admin/web/tracking. Se pegan tal como las entregan Google y Meta:
// `<script>`, `<script src>`, `<noscript>` y comentarios, o JavaScript suelto. El sitio
// (grupoghweb, src/components/EtiquetaMarketing.tsx) parte ese código en sus piezas.

const TIPOS = ['google', 'meta', 'otro'];
const POSICIONES = ['header', 'body', 'footer'];
const MAX_CODIGO = 20000;
// HTML que no es de seguimiento. Una lista y no cualquier `<`: el JavaScript suelto usa `i<n`.
const OTRO_HTML = /<\/?(html|head|body|div|span|p|a|img|iframe|link|meta|style|br|section|form|input|button)[\s>/]/i;

/** Lo que queda fuera de los `<script>`, `<noscript>` y comentarios: tiene que no ser HTML. */
function restoFueraDeBloques(codigo) {
    return codigo
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
        .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi, '');
}

/**
 * Lee y valida una etiqueta del formulario del panel (alta y edición, la misma regla).
 * Devuelve `{ datos }` listo para guardar o `{ error }` con el mensaje para el operador.
 */
export function leerEtiquetaWeb(body) {
    const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
    if (!nombre) return { error: 'El nombre es obligatorio.' };
    if (nombre.length > 120) return { error: 'El nombre admite hasta 120 caracteres.' };

    const codigo = typeof body.script === 'string' ? body.script.trim() : '';
    if (codigo.length > MAX_CODIGO) return { error: 'El código es demasiado largo.' };
    const tieneBloques = /<(script|noscript)\b/i.test(codigo);
    if (tieneBloques && OTRO_HTML.test(restoFueraDeBloques(codigo))) {
        return { error: 'Pega solo el código de seguimiento: fuera de <script> y <noscript> no puede quedar otro HTML.' };
    }
    if (!tieneBloques && OTRO_HTML.test(codigo)) {
        return { error: 'El código trae HTML que no es <script> ni <noscript>. Pega el código tal como te lo entregó Google o Meta.' };
    }

    return {
        datos: {
            nombre,
            tipo: TIPOS.includes(body.tipo) ? body.tipo : 'otro',
            script: codigo || null,
            activo: body.activo === 'true' || body.activo === true,
            posicion: POSICIONES.includes(body.posicion) ? body.posicion : 'body',
        },
    };
}
