import { escaparHtml as escHtml } from './escaparHtml.js';
// Select del panel con el estilo de admin/tiendas/new: un campo de texto con una lista
// desplegable propia (tarjeta blanca, fila elegida en rosa) en lugar del menú nativo del
// navegador, que no se puede estilizar y cambia de un sistema operativo a otro.
//
// El <select> real se queda dentro, oculto, con su name y su value: sigue siendo lo que viaja al
// servidor y lo que leen los scripts de cada pantalla, así que ninguno tiene que cambiar.
// Lo que antes no hacía solo se cubre acá, una vez:
//   - `select.value = x` y `select.selectedIndex = n` por código mueven el campo visible;
//   - cambiar las opciones, `disabled`, `hidden` o las clases del select se refleja solo;
//   - `form.reset()` vuelve el campo visible a su valor inicial;
//   - teclado: flechas, Enter, Escape (y Tab sale sin elegir).
//
// Lo activa solo src/js/selectsAuto.js en TODO select del panel y la tienda. Se llama a mano
// (window.enhanceSelectBuscable) únicamente para lo que no cabe en el HTML: miniaturas
// (`conImagen`) o una última fila fija tipo "Crear …" (`accion`).
//
// Los estilos .select-buscable-* viven en views/components/selectBuscable.pug, que carga el
// layout raíz una sola vez.
//
// Opcionales:
//   conImagen  cada opción muestra la miniatura de su `data-imagen` (una foto; si la opción
//              trae `data-sin-foto`, es un ícono de reemplazo y se pinta más chico).
//   accion     { etiqueta(termino), alElegir(termino) }: una última fila fija de la lista.
//   conVacia   la opción de valor '' ("Todas", "Sin unidad") también se ofrece en la lista;
//              sin esto, una vez elegida otra no habría cómo volver a "ninguna".
//   chevron    agrega la flecha del desplegable si el campo no trae ya su `.select-icon`.
//   auto       lo puso selectsAuto.js: una llamada manual posterior lo reemplaza.

const LISTA_CORTA = 8;   // hasta acá el campo es de solo lectura (no se filtra escribiendo)
const ACTIVO = 'select-buscable-item--activo';

const nativoValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
const nativoIndice = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

const sinTildes = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// El texto de una opción puede venir de un dato que escribió alguien (el nombre de un
// insumo): se escapa siempre antes de ir al innerHTML.

export const enhanceSelectBuscable = (select, { placeholder = 'Buscar...', conImagen = false, accion = null, conVacia = false, chevron = false, auto = false } = {}) => {
    if (!select) return { refresh() {} };
    if (select.buscable) {
        if (!select.buscable.auto || auto) return select.buscable;
        select.buscable.destruir();   // la llamada manual (con miniaturas o acción) manda sobre la automática
    }

    const wrap = document.createElement('div');
    // Las clases que ubican al select en su fila (ancho, flex, columnas de la grilla) pasan
    // también al contenedor: ahora es él quien ocupa ese lugar.
    const claseDeLugar = /^(?:[a-z]+:)?(?:w-|min-w-|max-w-|flex-|shrink|grow|basis-|col-span-|col-start-|row-span-|self-|justify-self-|order-)/;
    wrap.className = ['select-buscable-wrap', ...select.className.split(/\s+/).filter(c => claseDeLugar.test(c))].join(' ');
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);

    // Hereda las clases del propio <select> (field-text acá, field-text-error si venía con un
    // error de validación, etc.) en vez de una clase fija — así el campo se ve igual que el
    // select que reemplaza sin importar en qué formulario se use.
    const input = document.createElement('input');
    input.type = 'text';
    // Sin el autocompletado del navegador: la lista propia es la única que debe aparecer.
    // Chrome ignora autocomplete="off" en campos que su heurística toma por dirección (lo
    // deduce de la etiqueta "Departamento"/"Ciudad" y del placeholder) y encima de la lista
    // despliega las direcciones guardadas. Un valor que no está en su lista de tokens sí lo
    // desactiva. data-1p-ignore / data-lpignore hacen lo mismo con los gestores de contraseñas.
    input.setAttribute('autocomplete', 'buscable-sin-autocompletar');
    input.setAttribute('data-1p-ignore', '');
    input.setAttribute('data-lpignore', 'true');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.spellcheck = false;
    const clasesDelSelect = () => `${select.className} select-buscable-input`.trim();
    input.className = clasesDelSelect();
    input.placeholder = placeholder;
    if (select.id) input.dataset.selectDe = select.id;
    const rotulo = select.id && document.querySelector(`label[for="${CSS.escape(select.id)}"]`);
    if (rotulo) input.setAttribute('aria-label', rotulo.textContent.trim());
    wrap.appendChild(input);

    const lista = document.createElement('ul');
    lista.className = 'select-buscable-lista hidden';
    lista.setAttribute('role', 'listbox');
    wrap.appendChild(lista);

    // Flecha del desplegable. Los campos que ya traen su `.select-icon` (la mayoría del panel)
    // la conservan: solo se agrega donde faltaba.
    if (chevron && !wrap.parentNode.querySelector(':scope > .select-icon')) {
        const flecha = document.createElement('span');
        flecha.className = 'select-icon';
        flecha.dataset.buscableChevron = '';
        flecha.innerHTML = '<i class="fi-rr-chevron-double-down"></i>';
        wrap.appendChild(flecha);
        wrap.classList.add('select-buscable-wrap--chevron');
    }

    // Las opciones ocultas o deshabilitadas no se ofrecen: así un select filtrado desde
    // afuera (bancos acotados por tipo, entidadFinanciera.js) sigue filtrado en la lista.
    const opciones = () => Array.from(select.options).filter(o => (conVacia || o.value !== '') && !o.hidden && !o.disabled);

    // La opción vacía ("Selecciona...") nunca se muestra en el input como si fuera texto
    // escrito — si no hay nada elegido de verdad, el input queda vacío y el placeholder
    // hace de prompt.
    const sync = () => {
        const opt = select.options[select.selectedIndex];
        input.value    = (opt && opt.value !== '') ? opt.text : '';
        input.disabled = select.disabled;
        input.hidden   = select.hidden;
    };

    const cerrar = () => { lista.classList.add('hidden'); lista.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); };
    const abierta = () => !lista.classList.contains('hidden');

    const miniatura = (o) => !conImagen ? ''
        : o.dataset.imagen
            ? `<img src="${escHtml(o.dataset.imagen)}" alt="" loading="lazy" class="select-buscable-img${o.dataset.sinFoto !== undefined ? ' select-buscable-img--icono' : ''}">`
            : '<span class="select-buscable-img select-buscable-img--vacia"></span>';

    const abrir = (filtro = '') => {
        if (select.disabled) return;
        const termino   = sinTildes(filtro.trim());
        const filtradas = opciones().filter(o => sinTildes(o.text).includes(termino));
        lista.innerHTML = (filtradas.length
            ? filtradas.map(o => `<li role="option" data-value="${escHtml(o.value)}" class="select-buscable-item${conImagen ? ' select-buscable-item--img' : ''}${o.value === select.value ? ` ${ACTIVO}` : ''}">${miniatura(o)}<span>${escHtml(o.text)}</span></li>`).join('')
            : '<li class="select-buscable-vacio">Sin resultados</li>')
            + (accion ? `<li data-accion class="select-buscable-accion">${escHtml(accion.etiqueta(filtro.trim()))}</li>` : '');
        lista.classList.remove('hidden');
        input.setAttribute('aria-expanded', 'true');
        lista.querySelector(`.${ACTIVO}`)?.scrollIntoView({ block: 'nearest' });
    };

    const elegir = (value) => {
        select.value = value;   // dispara sync() por la propiedad interceptada
        cerrar();
        select.dispatchEvent(new Event('change', { bubbles: true }));
    };

    // Una lista corta no se filtra escribiendo: el campo se comporta como un select de siempre
    // (clic y elegir). Con `accion` sí se escribe, porque lo escrito alimenta "Crear …".
    const soloLectura = () => !accion && opciones().length <= LISTA_CORTA;

    // Clic o foco: siempre se ve la lista completa (no filtrada por lo que ya estaba
    // escrito), y se selecciona el texto actual para poder sobreescribir tecleando de una.
    input.addEventListener('focus', () => {
        input.readOnly = soloLectura();
        if (!input.readOnly) input.select();
        abrir('');
    });
    // Con el campo ya enfocado y la lista cerrada (después de elegir), otro clic la reabre.
    input.addEventListener('click', () => { if (!abierta()) abrir(''); });
    input.addEventListener('input', () => abrir(input.value));
    input.addEventListener('blur', () => {
        // El timeout deja que el mousedown de la lista se procese antes de cerrar — si el
        // blur cierra primero, el click nunca llega a disparar.
        setTimeout(() => {
            const coincide = opciones().find(o => o.text === input.value);
            if (!coincide) sync();
            cerrar();
        }, 150);
    });

    // Teclado. Las filas se marcan con la misma clase de la fila elegida.
    const filas = () => Array.from(lista.querySelectorAll('li[data-value]'));
    const mover = (paso) => {
        const items = filas();
        if (!items.length) return;
        const actual = items.findIndex(li => li.classList.contains(ACTIVO));
        items.forEach(li => li.classList.remove(ACTIVO));
        const destino = items[(actual + paso + items.length) % items.length];
        destino.classList.add(ACTIVO);
        destino.scrollIntoView({ block: 'nearest' });
    };
    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!abierta()) abrir('');
            else mover(e.key === 'ArrowDown' ? 1 : -1);
        } else if (e.key === 'Enter' && abierta()) {
            // Escribiendo, Enter toma la primera coincidencia; sin escribir, la fila marcada.
            const items = filas();
            const li = items.find(f => f.classList.contains(ACTIVO)) || (!input.readOnly && input.value ? items[0] : null);
            if (li) { e.preventDefault(); elegir(li.dataset.value); }
        } else if (e.key === 'Escape' && abierta()) {
            e.preventDefault();
            e.stopPropagation();   // no cierra también la ventana que contiene al campo
            cerrar();
            sync();
        }
    });

    lista.addEventListener('mousedown', (e) => {
        if (accion && e.target.closest('li[data-accion]')) {
            e.preventDefault();
            const termino = input.value.trim();
            cerrar();
            sync();
            accion.alElegir(termino);
            return;
        }
        const li = e.target.closest('li[data-value]');
        if (!li) return;
        e.preventDefault();
        elegir(li.dataset.value);
    });

    // `select.value = x` y `select.selectedIndex = n` por código no disparan ningún evento:
    // se interceptan en este select para que el campo visible no se quede con el valor viejo.
    Object.defineProperty(select, 'value', {
        configurable: true,
        get() { return nativoValue.get.call(this); },
        set(v) { nativoValue.set.call(this, v); sync(); }
    });
    Object.defineProperty(select, 'selectedIndex', {
        configurable: true,
        get() { return nativoIndice.get.call(this); },
        set(v) { nativoIndice.set.call(this, v); sync(); }
    });

    // Opciones nuevas (un select de ciudades que se rellena), `disabled`, `hidden` y clases
    // (un borde rojo de validación) pasan al campo visible. Mientras se escribe en él no se
    // pisa lo que la persona tiene a medias.
    const vigia = new MutationObserver((cambios) => {
        if (cambios.some(c => c.attributeName === 'class')) input.className = clasesDelSelect();
        if (document.activeElement !== input) sync();
        else input.disabled = select.disabled;
    });
    vigia.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'hidden', 'selected'] });

    // form.reset() cambia el valor sin eventos: se relee cuando el navegador ya lo restauró.
    const alResetear = () => setTimeout(sync);
    select.form?.addEventListener('reset', alResetear);

    sync();

    // Quien cambie el value por código ya no necesita avisar; refresh() queda por compatibilidad.
    const api = {
        auto,
        refresh: sync,
        destruir() {
            vigia.disconnect();
            select.form?.removeEventListener('reset', alResetear);
            delete select.value;
            delete select.selectedIndex;
            wrap.parentNode?.insertBefore(select, wrap);
            wrap.remove();
            delete select.buscable;
        }
    };
    select.buscable = api;
    return api;
};
