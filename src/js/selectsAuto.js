import { enhanceSelectBuscable } from './selectBuscable.js';

// Todo <select> del panel y de la tienda usa la lista de admin/tiendas/new (src/js/selectBuscable.js).
// No se declara nada en la vista: un select nuevo ya sale con ese estilo. Lo carga el layout
// raíz (views/layout/index.pug) junto con los estilos de views/components/selectBuscable.pug.
//
// Quedan con el select nativo, a propósito:
//   - los que lo piden con `data-nativo`;
//   - los de varias filas (`multiple`, `size`): no son un desplegable;
//   - los `required`: el navegador no puede mostrar su aviso sobre un campo oculto;
//   - los de las ventanas de SweetAlert (la lista se recortaría contra el borde de la ventana);
//   - los del formulario del POS (`cli-*`), que tienen su propio sistema visual y llaman a
//     window.enhanceSelectBuscable donde lo necesitan;
//   - los espejos ocultos (`aria-hidden`).
// Una pantalla que necesite miniaturas o una fila "Crear …" sigue llamando a
// window.enhanceSelectBuscable(select, { conImagen, accion }): esa llamada reemplaza la automática.

const EXCLUIDOS = 'select[multiple], select[size], select[required], select[data-nativo], select[aria-hidden="true"], select[tabindex="-1"], select[class*="cli-"]';

window.enhanceSelectBuscable = enhanceSelectBuscable;

/** Un select clonado (cloneNode de una fila que ya tenía el campo) trae el marcado del
 *  campo visible pero no su comportamiento: se limpia para volver a armarlo. */
const limpiarClon = (select) => {
    const wrap = select.parentElement;
    if (!wrap?.classList.contains('select-buscable-wrap') || select.buscable) return;
    wrap.querySelectorAll(':scope > .select-buscable-input, :scope > .select-buscable-lista, :scope > [data-buscable-chevron]').forEach(n => n.remove());
    wrap.parentNode.insertBefore(select, wrap);
    wrap.remove();
};

const activar = (select) => {
    if (select.buscable || select.closest('.swal2-popup, [data-nativo]') || select.matches(EXCLUIDOS)) return;
    limpiarClon(select);
    const vacia = Array.from(select.options).find(o => o.value === '');
    enhanceSelectBuscable(select, {
        placeholder: select.dataset.placeholder || vacia?.text || 'Elige una opción',
        conVacia: true,
        chevron: true,
        auto: true
    });
};

/** Activa los selects dentro de `raiz` (por defecto, toda la página). */
const activarSelects = (raiz = document) => {
    if (raiz.tagName === 'SELECT') activar(raiz);
    raiz.querySelectorAll?.('select').forEach(activar);
};

window.activarSelects = activarSelects;

const iniciar = () => {
    activarSelects();
    // Pestañas que se cargan con fetch, filas nuevas y ventanas que se pintan después.
    new MutationObserver((cambios) => {
        for (const { addedNodes } of cambios) addedNodes.forEach(n => n.nodeType === 1 && activarSelects(n));
    }).observe(document.body, { childList: true, subtree: true });
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
else iniciar();
