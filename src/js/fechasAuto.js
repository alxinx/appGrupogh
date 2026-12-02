import { initFechaInput } from './fechaInput.js';

// Todo campo de fecha del panel y de la tienda usa el calendario de la marca (Flatpickr, el de
// admin/insumos/compra). Se declara en la vista, sin JavaScript propio:
//
//     input(type="text" data-fecha name="fechaIngreso")              → día
//     input(type="text" data-fecha="hora" name="fecha" max=ahora)    → día y hora
//
// Lo carga el layout raíz (views/layout/index.pug) junto con la piel de
// views/components/fechaInput.pug, así que ninguna vista los vuelve a incluir.
//
// Lo que el <input type="date"> nativo hacía solo y Flatpickr no, se cubre acá una vez, para
// que el JavaScript de cada pantalla siga funcionando sin cambios:
//   - `input.value = '2026-12-01'` o `= ''` mueve el calendario (Flatpickr solo lee el valor
//     al crearse, y el campo visible quedaba mostrando la fecha vieja);
//   - `min`/`max` puestos después (`input.max = hoy`) acotan el calendario;
//   - las clases (un borde rojo de validación) y `disabled` pasan al campo visible;
//   - los campos que llegan después (pestañas cargadas por fetch, ventanas) se activan solos.
// El valor que viaja al servidor sigue siendo el del <input> original: Y-m-d, o Y-m-dTH:i con
// hora, igual que el nativo.

const SELECTOR = 'input[data-fecha]';
const nativo = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

const opcionesDe = (el) => {
    const conHora = el.dataset.fecha === 'hora';
    return {
        ...(conHora && { enableTime: true, dateFormat: 'Y-m-d\\TH:i', altFormat: 'd/m/Y h:i K', time_24hr: false }),
        minDate: el.getAttribute('min') || null,
        maxDate: el.getAttribute('max') || null,
        // Dentro de una ventana de SweetAlert, un calendario pegado al <body> cuenta como clic
        // afuera y cierra la ventana: ahí va pegado al campo.
        static: !!el.closest('.swal2-popup')
    };
};

/** Clases del campo visible: las del original (sin la marca de Flatpickr) + la de Flatpickr. */
const clasesVisibles = (el) => `${el.className.replace(/\bflatpickr-input\b/g, '').trim()} form-control input`;

const activar = (el) => {
    if (el._flatpickr || el.dataset.fechaActiva) return;
    el.dataset.fechaActiva = '1';
    const fp = initFechaInput(el, opcionesDe(el));
    if (!fp) return;

    // `value` por código → calendario. El guardia evita el rebote: Flatpickr también escribe
    // `input.value` cuando la persona elige una fecha.
    let sincronizando = false;
    Object.defineProperty(el, 'value', {
        configurable: true,
        get() { return nativo.get.call(this); },
        set(v) {
            nativo.set.call(this, v);
            if (sincronizando) return;
            sincronizando = true;
            try { v ? fp.setDate(v, false) : fp.clear(false); } finally { sincronizando = false; }
        }
    });

    // Un `label(for=id)` apunta al <input> original, que ahora está oculto: su clic abre el
    // calendario y su texto nombra al campo visible (lectores de pantalla).
    if (el.id && fp.altInput) {
        document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`).forEach((label) => {
            if (!fp.altInput.hasAttribute('aria-label')) fp.altInput.setAttribute('aria-label', label.textContent.trim());
            label.addEventListener('click', () => { fp.altInput.focus(); fp.open(); });
        });
    }

    new MutationObserver((cambios) => {
        for (const { attributeName } of cambios) {
            if (attributeName === 'min') fp.set('minDate', el.getAttribute('min') || null);
            else if (attributeName === 'max') fp.set('maxDate', el.getAttribute('max') || null);
            else if (attributeName === 'disabled' && fp.altInput) fp.altInput.disabled = el.disabled;
            else if (attributeName === 'class' && fp.altInput) fp.altInput.className = clasesVisibles(el);
        }
    }).observe(el, { attributes: true, attributeFilter: ['min', 'max', 'disabled', 'class'] });
};

/** Activa los campos de fecha dentro de `raiz` (por defecto, toda la página). */
export const activarFechas = (raiz = document) => {
    if (raiz.matches?.(SELECTOR)) activar(raiz);
    raiz.querySelectorAll?.(SELECTOR).forEach(activar);
};

window.activarFechas = activarFechas;

const iniciar = () => {
    activarFechas();
    // Pestañas que se cargan con fetch y ventanas que se pintan después.
    new MutationObserver((cambios) => {
        for (const { addedNodes } of cambios) addedNodes.forEach(n => n.nodeType === 1 && activarFechas(n));
    }).observe(document.body, { childList: true, subtree: true });
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
else iniciar();
