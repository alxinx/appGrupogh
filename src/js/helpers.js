import { adminSSE } from './sseCompartido.js';
import { enhanceSelectBuscable } from './selectBuscable.js';
import { pesos } from './pesos.js';

// Intercepta todas las respuestas fetch: si el servidor devuelve logout:true
// (límite de intentos fallidos de código de empleado), muestra aviso y cierra sesión.
(function () {
    const _origFetch = window.fetch.bind(window);
    window.fetch = async function (...args) {
        const res = await _origFetch(...args);
        if (res.status === 401) {
            try {
                const data = await res.clone().json();
                if (data?.logout === true) {
                    const msg = data.mensaje || 'Tu sesión ha sido cerrada por seguridad.';
                    if (typeof Swal !== 'undefined') {
                        await Swal.fire({
                            icon: 'error',
                            title: 'Sesión cerrada',
                            text: msg,
                            confirmButtonColor: '#EC5FA3',
                            allowOutsideClick: false,
                            allowEscapeKey: false
                        });
                    } else {
                        alert(msg);
                    }
                    window.location.href = '/';
                    return res;
                }
            } catch (_) { /* respuesta no-JSON, ignorar */ }
        }
        return res;
    };
})();

window.fmtCOP = pesos;

window.fmtFecha = (iso) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

window.fmtFechaLarga = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    const local = new Date(d.getTime() + d.getTimezoneOffset() * 60000);
    return local.toLocaleDateString('es-CO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
};

window.formatMoney = (n, decimals = 0) => {
    return Number(n).toLocaleString('es-CO', {
        style: 'currency',
        currency: 'COP',
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    });
};

// Enlaza formato de miles (es-CO) a un <input type="text"> de dinero.
// Úsalo en cualquier campo donde el usuario ingrese valores en pesos.
// Cantidad con decimales escrita como en Colombia ("2,5", "18.400", "1.250,75") → el string
// que espera el servidor ("2.5", "18400", "1250.75"), o null si no es un número. Con coma, los
// puntos son de miles; sin coma, un punto seguido de exactamente 3 dígitos también es de
// miles ("18.400") y cualquier otro punto es el decimal ("2.5"). Hasta 4 decimales, como las
// columnas DECIMAL(15,4) del inventario de insumos (helpers/unidadesInsumo.js).
window.leerDecimal = (texto) => {
    let t = String(texto ?? '').replace(/\s/g, '');
    if (!t) return null;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    return /^\d{1,11}(\.\d{1,4})?$/.test(t) ? String(Number(t)) : null;
};
// El largo de un rollo en metros mientras se escribe (2026-12-18): la misma regla del portal del
// operador (frontend/src/compartido/numeros.ts) y del portal del proveedor, porque el panel se
// empaqueta aparte y no puede importar el TypeScript. La coma va sola después de los DOS primeros
// dígitos ("693" → "69,3", "6935" → "69,35", hasta 2 decimales); un retazo de menos de 10 m se
// escribe con su coma ("9,5"): una coma escrita después de un solo dígito se respeta.
window.largoMientrasSeEscribe = (texto) => {
    const t = String(texto ?? '');
    const coma = t.indexOf(',');
    if (coma >= 0) {
        const entero = t.slice(0, coma).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
        if (entero.length === 1) return `${entero},${t.slice(coma + 1).replace(/\D/g, '').slice(0, 2)}`;
    }
    const digitos = t.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 4);
    return digitos.length <= 2 ? digitos : `${digitos.slice(0, 2)},${digitos.slice(2)}`;
};
// Y al revés, para mostrar: 18400 → "18.400", 2.5 → "2,5".
window.mostrarDecimal = (n) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: 4 });

window.initMoneyInput = (el) => {
    if (!el) return;
    el.addEventListener('input', function (e) {
        const cursor    = e.target.selectionStart;
        const original  = e.target.value;
        const digits    = original.replace(/\D/g, '');
        const formatted = digits ? new Intl.NumberFormat('es-CO').format(digits) : '';
        const diff      = formatted.length - original.length;
        e.target.value  = formatted;
        e.target.setSelectionRange(cursor + diff, cursor + diff);
    });
};

// Primera letra de cada palabra en mayúscula, el resto en minúscula: "BODY CELESTE" →
// "Body Celeste". Para mostrar valores que se guardan normalizados en mayúscula (las
// familias de producto, por ejemplo) sin gritarle al operador en la interfaz.
//
// Global acá, junto a los demás helpers de presentación, para que no vuelva a escribirse
// en cada pantalla — en el servidor la misma transformación ya vive suelta como
// `toPascal` dentro de saveCliente y como un replace inline en saveProduct.
window.tituloCase = (texto) => String(texto ?? '')
    .trim()
    .replace(/\S+/g, palabra => palabra.charAt(0).toUpperCase() + palabra.slice(1).toLowerCase());

// Convierte un valor formateado ("78.000") o numérico a entero sin decimales.
window.parseMoney = (val) => parseInt(String(val).replace(/\D/g, ''), 10) || 0;

// window.enhanceSelectBuscable: ver src/js/selectBuscable.js. Todo select del panel ya se activa
// solo (src/js/selectsAuto.js); esto queda para pedir miniaturas (`conImagen`) o una fila fija
// "Crear …" (`accion`).
window.enhanceSelectBuscable = enhanceSelectBuscable;

// Ícono (Flaticon) de un documento según su formato. `conColor` agrega el color de cada
// tipo, que es como lo muestran las fichas de cliente; sin él, quien llama pone el suyo.
// Antes las fichas de cliente tenían su propia copia con colores, y ésta no reconocía
// `webp`: el formato en que se guarda TODA imagen subida (CLAUDE.md §5.9).
window.iconoDoc = (fmt, { conColor = false } = {}) => {
    const f = (fmt || '').toLowerCase();
    const [icono, color] =
        f === 'pdf'                                        ? ['fi-rr-file-pdf',         'text-red-400'] :
        ['doc', 'docx'].includes(f)                        ? ['fi-rr-file-word',        'text-blue-400'] :
        ['xls', 'xlsx'].includes(f)                        ? ['fi-rr-file-spreadsheet', 'text-emerald-500'] :
        ['ppt', 'pptx'].includes(f)                        ? ['fi-rr-file-powerpoint',  'text-orange-400'] :
        ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(f)  ? ['fi-rr-picture',          'text-purple-400'] :
                                                             ['fi-rr-document',         'text-slate-400'];
    return conColor ? `${icono} ${color}` : icono;
};

// ─── SSE ADMIN: una conexión para todas las pestañas ─────────────────────────
// Ver src/js/sseCompartido.js: la comparten todas las pestañas del navegador, no solo
// las pantallas de una misma pestaña.
adminSSE();

window.crearItemDocTienda = (a) => {
    const li = document.createElement('li');
    li.className = 'flex items-center gap-2 bg-slate-50 border border-slate-100 rounded-xl px-3 py-2.5';
    li.dataset.id = a.idDocumento;
    li.innerHTML = `
        <i class="fi ${window.iconoDoc(a.formato)} text-base flex-shrink-0 text-slate-500"></i>
        <a href="${a.url}" target="_blank"
           class="text-xs font-medium truncate flex-1 hover:underline"
           style="color:#EC5FA3">${a.nombreDocumento}</a>
        <span class="text-[10px] text-slate-400 uppercase flex-shrink-0">${a.formato}</span>
        <button type="button"
                data-id="${a.idDocumento}" data-nombre="${a.nombreDocumento}"
                class="btn-del-doc-tienda flex-shrink-0 w-6 h-6 rounded-lg bg-red-50 hover:bg-red-100 flex items-center justify-center transition-colors"
                title="Eliminar">
            <i class="fi fi-rr-trash text-red-400 text-xs pointer-events-none"></i>
        </button>`;
    return li;
};