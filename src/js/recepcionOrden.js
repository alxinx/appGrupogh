import { escaparHtml as esc } from './escaparHtml.js';
import { UNIDAD_ETIQUETA } from './modalLineaInsumo.js';
import { opcionesConfirmacion, cabeceraConfirmacion, interruptorHtml } from './modalConfirmacion.js';

// Ventana "Recibir orden" (views/components/modalRecepcionOrden.pug): cuánto llega de cada
// línea y, si su presentación no tiene conversión fija a la unidad de consumo (bolsa →
// unidades, kg → cm de resorte), cuánto trae cada una. La usan el detalle de una orden
// ("Recibir orden") y la creación de una orden con "La mercancía ya llegó" — una sola copia.
//
// `pedirRecepcion(lineas)` abre la ventana y resuelve con el arreglo para el servidor
// ([{ clave, cantidadLlega, contenido, rollos? }], en el orden de `lineas`) o con null si se
// cancela. Una línea con `porRollo` (tela comprada por rollo) NO pide metros (decidido con el
// dueño el 2026-12-01): muestra cada rollo que declaró el proveedor (`rollosDeclarados`:
// código impreso y kilos) con un interruptor para confirmar que llegó, y deja agregar los que
// no venían en el despacho con sus kilos. Devuelve `rollos`: [{ codigo }] o [{ pesoKg }].
// Un rollo declarado también se puede DEVOLVER (2026-12-02): "Devolver rollo" en su tarjeta
// pide el porqué (motivos rápidos + texto) y vuelve en `devueltos`: [{ codigo, motivo }]. No
// entra a bodega; el proveedor recibe el aviso y puede reemplazarlo por uno del mismo color.
// Entran sin medir: los metros se escriben al usarlos en un corte.
// Cada línea trae: clave, nombreMaterial, colorNombre, colorHex (opcional), cantidad, unidadCompra,
// cantidadRecibida, unidadConsumo, factorFijo (número o null), contenidoSugerido, valorUnitario.
// Una línea con valorUnitario null (materia prima con el precio por definir) pide el valor:
// de él sale el costo del inventario, que nunca entra en $0 (decidido con el dueño el
// 2026-12-01). Ese valor vuelve como `valorUnitario` y el servidor lo exige igual.
// Lo que se muestra es solo una ayuda: el servidor recalcula todo con decimal.js
// (ordenesCompraController.js recibirEnTransaccion).

const CONSUMO = { cm: 'cm', g: 'g', unidad: 'uds' };
const PRESENTACION_SINGULAR = { kg: 'kg', metro: 'metro', rollo: 'rollo', unidad: 'unidad', bolsa: 'bolsa', caja: 'caja' };
const dinero = (n) => `$${window.mostrarDecimal(Math.round(n * 100) / 100)}`;

/** Precio de la línea: el de la orden, o el que se escribe ahora si estaba por definir (null si falta). */
const precioDe = (fila, l) => {
    if (l.valorUnitario !== null && l.valorUnitario !== undefined) return l.valorUnitario;
    const n = parseInt(String(fila.querySelector('[data-valor-recibir]')?.value || '').replace(/[^0-9]/g, ''), 10);
    return n > 0 ? n : null;
};
const costoTexto = (texto) => (texto ? ` · ${texto}` : '');

// Los rollos que llegan de una línea por rollo: los declarados con el interruptor prendido y
// los agregados a mano (con sus kilos, null si no sirven). En el orden en que se ven.
const rollosQueLlegan = (fila, l) => [...fila.querySelectorAll('[data-rollo-llega]')].flatMap(el => {
    if (el.closest('[data-devuelto]')) return [];
    if (el.matches('[data-codigo]')) {
        return el.checked ? [{ codigo: el.dataset.codigo, kg: l.rollosDeclarados[Number(el.dataset.i)].pesoKg }] : [];
    }
    if (el.disabled) return [];   // rollo pendiente con su interruptor apagado: no llegó
    const kg = window.leerDecimal(el.value);
    return [{ inp: el, pesoKg: kg, kg: Number(kg) > 0 ? Number(kg) : 0 }];
});
const kgTexto = (kg) => `${window.mostrarDecimal(Math.round(kg * 1000) / 1000)} kg`;

// Los rollos declarados que se devuelven, con el motivo escrito (vacío si falta).
const rollosDevueltos = (fila) => [...fila.querySelectorAll('[data-devuelto]')].map(t => ({
    tarjeta: t, codigo: t.dataset.codigoDevolver, motivo: t.querySelector('[data-motivo-devolucion]').value.trim()
}));

const pintarResumen = (fila, l) => {
    if (l.porRollo) {
        const rollos = rollosQueLlegan(fila, l);
        const devueltos = rollosDevueltos(fila).length;
        const kg = rollos.reduce((t, r) => t + r.kg, 0);
        const total = l.rollosDeclarados.length - devueltos + fila.querySelectorAll('[data-rollo-nuevo]').length;
        fila.querySelector('[data-cuenta-rollos]').textContent = `${rollos.length} de ${total}`;
        const precio = precioDe(fila, l);
        const textoDevueltos = devueltos ? `Se devuelve${devueltos === 1 ? '' : 'n'} ${devueltos} rollo${devueltos === 1 ? '' : 's'} al proveedor` : '';
        fila.querySelector('[data-resumen-entrada]').textContent = [rollos.length
            ? `Entran ${rollos.length} rollo${rollos.length === 1 ? '' : 's'}${kg ? ` (${kgTexto(kg)})` : ''} sin medir: los metros se escriben al usarlos en un corte`
                + costoTexto(precio && `${dinero(precio)} por rollo`)
            : '', textoDevueltos].filter(Boolean).join(' · ');
        return;
    }
    const llega = Number(window.leerDecimal(fila.querySelector('[data-cantidad-llega]').value));
    const contenido = l.factorFijo ?? Number(window.leerDecimal(fila.querySelector('[data-contenido]')?.value));
    const el = fila.querySelector('[data-resumen-entrada]');
    if (!llega || !contenido) { el.textContent = ''; return; }
    const u = CONSUMO[l.unidadConsumo] || 'uds';
    const precio = precioDe(fila, l);
    el.textContent = `Entran ${window.mostrarDecimal(llega * contenido)} ${u} al inventario`
        + costoTexto(precio && `${dinero(precio / contenido)} por ${u === 'uds' ? 'unidad' : u}`);
};

// Cuando la presentación no se convierte sola a la unidad en que se gasta (bolsa → unidades,
// kg de resorte → cm), se pregunta cuánto trae cada una. Si se compra por metro o kilo y se
// gasta "por unidad", casi seguro el insumo está mal configurado: se avisa en la fila.
const EJEMPLO_CONTENIDO = { bolsa: 'una bolsa de 500 argollas', caja: 'una caja de 1.000 botones', rollo: 'un rollo de 50 m = 5.000 cm', kg: 'un kilo de resorte que rinde 92 m = 9.200 cm' };
const filaContenido = (l) => {
    const presentacion = PRESENTACION_SINGULAR[l.unidadCompra] || 'unidad';
    const consumo = CONSUMO[l.unidadConsumo] || 'uds';
    const medida = ['metro', 'kg'].includes(l.unidadCompra) && l.unidadConsumo === 'unidad';
    const sugerido = l.contenidoSugerido !== null && l.contenidoSugerido !== undefined ? window.mostrarDecimal(l.contenidoSugerido) : '';
    return `
            <label class="flex items-center justify-end gap-2 text-xs text-slate-500">
                ¿Cuántas ${esc(consumo)} trae cada ${esc(presentacion)}?
                <input type="text" inputmode="decimal" autocomplete="off" class="field-text text-sm text-right w-28" data-contenido value="${sugerido}" placeholder="0">
                ${esc(consumo)}
            </label>
            <p class="text-[11px] text-right ${medida ? 'text-amber-600 font-semibold' : 'text-slate-400'}">${medida
                ? `Este insumo se compra por ${esc(presentacion)} pero está configurado para gastarse por unidades. Si se gasta en cm o g, corrígelo en su perfil (Editar → "Se gasta en") antes de recibir.`
                : `Ej.: ${esc(EJEMPLO_CONTENIDO[l.unidadCompra] || 'cuánto trae cada una')}. Se recuerda para la próxima.`}</p>`;
};

// Tela comprada por rollo: una tarjeta por cada rollo que declaró el proveedor (el código que
// se le imprimió y sus kilos) con un interruptor para confirmar que llegó. Arrancan apagados:
// se prenden al tener el rollo en la mano. Un rollo que no venía en el despacho se agrega con
// sus kilos. Sin despacho declarado (p. ej. "La mercancía ya llegó") arranca con una tarjeta
// por cada rollo pendiente, también APAGADA (2026-12-12): sus kilos se piden solo al prenderla,
// así un rollo que no llegó no frena la recepción. Lo mismo valida el servidor (validarRecepcionOrden).
const MAX_ROLLOS = 200;
// Motivos rápidos de una devolución: llenan el campo, que se puede completar a mano.
const MOTIVOS_DEVOLUCION = ['Manchado', 'Color distinto', 'Defecto en la tela', 'Ancho menor'];
const MOTIVO_MIN = 5;     // helpers/rollosTela.js MOTIVO_ROLLO_MIN
const MOTIVO_MAX = 300;   // helpers/rollosTela.js MOTIVO_ROLLO_MAX
const tarjetaDeclarado = (r, i) => `
               <div class="flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden transition-colors has-[[data-rollo-llega]:checked]:border-gh-primary/50 has-[[data-rollo-llega]:checked]:bg-gh-primarySoft/50 data-[devuelto]:!border-rose-300 data-[devuelto]:!bg-rose-50/70" data-tarjeta-declarado data-codigo-devolver="${esc(r.codigo)}">
                   <label class="flex items-center justify-between gap-3 px-3 py-2.5 cursor-pointer">
                       <span class="min-w-0">
                           <!-- El peso va primero y grande: es lo que el operador busca en la etiqueta del rollo. -->
                           <span class="block text-2xl font-black text-slate-900 tabular-nums leading-tight" data-peso-rollo>${esc(kgTexto(r.pesoKg))}</span>
                           <span class="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                               <span class="font-mono font-semibold text-slate-600 bg-slate-100 rounded px-1.5 py-0.5">${esc(r.codigo)}</span>
                               <span data-estado-rollo>según el proveedor</span>
                           </span>
                       </span>
                       ${interruptorHtml(`data-rollo-llega data-codigo="${esc(r.codigo)}" data-i="${i}" aria-label="Llegó ${esc(r.codigo)}"`)}
                   </label>
                   <button type="button" data-devolver class="self-start mx-3 mb-2.5 inline-flex [&[hidden]]:hidden items-center gap-1.5 text-xs font-bold text-rose-600 hover:underline cursor-pointer">
                       <i class="fi fi-rr-undo"></i> Devolver rollo</button>
                   <div data-devolucion class="hidden flex-col gap-2 px-3 pb-3 border-t border-rose-200 pt-2.5">
                       <span class="text-[11px] font-bold uppercase tracking-wide text-rose-700">¿Por qué se devuelve?</span>
                       <div class="flex flex-wrap gap-1.5">
                           ${MOTIVOS_DEVOLUCION.map(m => `<button type="button" data-motivo-rapido="${esc(m)}" class="rounded-full border border-rose-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer">${esc(m)}</button>`).join('')}
                       </div>
                       <textarea data-motivo-devolucion rows="2" maxlength="${MOTIVO_MAX}" class="field-text text-sm !h-auto py-2" placeholder="Cuéntale al proveedor qué pasó (le llega por correo)" aria-label="Motivo de la devolución de ${esc(r.codigo)}"></textarea>
                       <button type="button" data-cancelar-devolucion class="self-start text-xs font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer">No devolver</button>
                   </div>
               </div>`;

/** Marca o desmarca una tarjeta declarada como devuelta: el interruptor de "llegó" se apaga. */
const marcarDevuelto = (tarjeta, devolver) => {
    const llega = tarjeta.querySelector('[data-rollo-llega]');
    tarjeta.toggleAttribute('data-devuelto', devolver);
    if (devolver) llega.checked = false;
    llega.disabled = devolver;
    tarjeta.querySelector('[data-devolver]').hidden = devolver;   // `hidden` y no la clase: el botón es inline-flex
    tarjeta.querySelector('[data-devolucion]').classList.toggle('hidden', !devolver);
    tarjeta.querySelector('[data-devolucion]').classList.toggle('flex', devolver);
    tarjeta.querySelector('[data-peso-rollo]').classList.toggle('line-through', devolver);
    tarjeta.querySelector('[data-estado-rollo]').textContent = devolver ? 'se devuelve al proveedor' : 'según el proveedor';
    tarjeta.querySelector('[data-estado-rollo]').classList.toggle('text-rose-700', devolver);
    if (devolver) tarjeta.querySelector('[data-motivo-devolucion]').focus();
};
/**
 * Un rollo sin código todavía. `pendiente`: uno de los que faltan por llegar, con su interruptor
 * apagado y los kilos deshabilitados hasta prenderlo; sin él, uno agregado a mano (ya cuenta).
 */
const tarjetaNueva = ({ pendiente = false } = {}) => `
               <div class="flex items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 transition-colors has-[[data-activar-rollo]:checked]:border-solid has-[[data-activar-rollo]:checked]:border-gh-primary/50 has-[[data-activar-rollo]:checked]:bg-gh-primarySoft/50" data-rollo-nuevo>
                   ${pendiente ? `<label class="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                       ${interruptorHtml('data-activar-rollo aria-label="Llegó este rollo"')}
                       <span class="min-w-0">
                           <span class="block text-xs font-bold text-slate-700">Rollo pendiente</span>
                           <span class="block text-[11px] text-slate-500" data-estado-pendiente>Préndelo si llegó</span>
                       </span>
                   </label>` : `<span class="min-w-0 flex-1">
                       <span class="block text-xs font-bold text-slate-700">Rollo nuevo</span>
                       <span class="block text-[11px] text-slate-500">Toma su código al recibir</span>
                   </span>`}
                   <span class="relative w-24">
                       <input type="text" inputmode="decimal" autocomplete="off" data-rollo-llega ${pendiente ? 'disabled' : ''} class="field-text text-sm text-right pr-8 disabled:opacity-50 disabled:cursor-not-allowed" placeholder="0" aria-label="Kilos del rollo">
                       <span class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-500">kg</span>
                   </span>
                   ${pendiente ? '' : '<button type="button" data-quitar-rollo class="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer" aria-label="Quitar este rollo"><i class="fi fi-rr-cross-small"></i></button>'}
               </div>`;
/** Prende o apaga un rollo pendiente: sus kilos se habilitan (y se piden) solo prendido. */
const activarPendiente = (tarjeta, activo, enfocar = true) => {
    const inp = tarjeta.querySelector('[data-rollo-llega]');
    tarjeta.querySelector('[data-activar-rollo]').checked = activo;
    inp.disabled = !activo;
    if (!activo) { inp.value = ''; inp.classList.remove('field-text-error'); }
    tarjeta.querySelector('[data-estado-pendiente]').textContent = activo ? 'Escribe sus kilos' : 'Préndelo si llegó';
    if (activo && enfocar) inp.focus();
};
const pintarRollos = (fila, l) => {
    const declarados = l.rollosDeclarados || [];
    const pendientes = Math.max(Math.round(l.cantidad - (l.cantidadRecibida || 0)), 0);
    const nuevas = declarados.length ? 0 : Math.min(pendientes, MAX_ROLLOS);
    fila.querySelector('[data-rollos]').innerHTML = `
           <div class="flex flex-wrap items-center justify-between gap-2">
               <p class="text-xs text-slate-500">${declarados.length
                   ? 'Prende cada rollo que llegó, con la etiqueta que se le imprimió.'
                   : 'El proveedor no declaró rollos: prende cada rollo que llegó y escribe sus kilos.'} Entran sin medir; los metros se escriben al usarlos en un corte.</p>
               ${declarados.length > 1 || nuevas > 1 ? '<button type="button" data-todos-rollos class="text-xs font-bold text-gh-primaryHover hover:underline cursor-pointer">Llegaron todos</button>' : ''}
           </div>
           <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 items-start" data-lista-rollos>
               ${declarados.map(tarjetaDeclarado).join('')}${tarjetaNueva({ pendiente: true }).repeat(nuevas)}
           </div>
           <button type="button" data-agregar-rollo class="self-start inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-gh-primaryHover cursor-pointer">
               <i class="fi fi-rr-add"></i> ${declarados.length ? 'Rollo que no venía en el despacho' : 'Otro rollo'}</button>`;
};

// Línea sin precio (materia prima por definir que el proveedor no cotizó): se escribe acá.
const filaPrecio = (l) => `
            <label class="flex items-center justify-end gap-2 text-xs text-slate-500">
                Valor unitario por ${esc(PRESENTACION_SINGULAR[l.unidadCompra] || 'unidad')}
                <span class="relative w-36">
                    <span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">$</span>
                    <input type="text" inputmode="numeric" autocomplete="off" class="field-text text-sm text-right pl-6" data-valor-recibir placeholder="0">
                </span>
            </label>
            <p class="text-[11px] text-right text-amber-600 font-semibold">Esta línea no tiene precio: escríbelo para que el inventario entre con su costo.</p>`;

// Muestra de color en círculo (hex del atributo; gris si no lo trae). La usan el encabezado
// de cada línea y el filtro por color.
const hexValido = (hex) => (/^#[0-9a-f]{3,8}$/i.test(hex || '') ? hex : null);
const muestraColor = (hex, tam = 'w-6 h-6') =>
    `<span class="${tam} rounded-full border-2 border-white ring-1 ring-slate-300 shadow-sm flex-shrink-0" style="background:${hexValido(hex) || '#e2e8f0'}" aria-hidden="true"></span>`;
const claveColor = (l) => l.colorNombre || '';

// Filtro por color: un botón por cada color que viene en la orden (y "Sin color" si hay
// líneas sin él). Al tocar uno solo se ven las líneas —y sus rollos— de ese color; lo ya
// marcado en las ocultas se conserva y se envía igual. Con un solo color no aparece.
const pintarFiltroColores = (barra, cont, lineas) => {
    const colores = [];
    for (const l of lineas) {
        const clave = claveColor(l);
        let c = colores.find(x => x.clave === clave);
        if (!c) colores.push(c = { clave, nombre: l.colorNombre || 'Sin color', hex: l.colorHex, lineas: 0 });
        c.lineas++;
    }
    if (colores.length < 2) { barra.innerHTML = ''; barra.classList.add('hidden'); return; }
    const boton = (clave, contenido) => `
        <button type="button" data-filtro-color="${esc(clave)}" aria-pressed="false"
            class="inline-flex items-center gap-2 h-10 pl-2 pr-3.5 rounded-full border border-slate-200 bg-white text-sm font-bold text-slate-700 cursor-pointer transition-colors hover:border-gh-primary aria-pressed:border-gh-primary aria-pressed:bg-gh-primarySoft aria-pressed:text-gh-primaryHover">
            ${contenido}</button>`;
    barra.classList.remove('hidden');
    barra.innerHTML = `
        <span class="text-[10px] font-bold uppercase tracking-wide text-slate-400 mr-1">Filtrar por color</span>
        ${boton('*', '<i class="fi fi-rr-apps text-xs ml-1.5"></i> Todos')}
        ${colores.map(c => boton(`=${c.clave}`, `${muestraColor(c.hex, 'w-6 h-6')} ${esc(c.nombre)} <span class="text-xs font-semibold text-slate-400 tabular-nums" data-cuenta-color="${esc(c.clave)}"></span>`)).join('')}`;
    const elegir = (filtro) => {
        barra.querySelectorAll('[data-filtro-color]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filtroColor === filtro)));
        cont.querySelectorAll('[data-fila-recibir]').forEach(f => {
            f.classList.toggle('hidden', filtro !== '*' && `=${f.dataset.colorClave}` !== filtro);
        });
    };
    barra.onclick = (e) => {
        const b = e.target.closest('[data-filtro-color]');
        if (b) elegir(b.dataset.filtroColor);
    };
    elegir('*');
    contarPorColor(barra, cont);
};

// Cuántos rollos van confirmados de cada color ("2/3"), o cuántos ítems si no son rollos.
const contarPorColor = (barra, cont) => {
    if (!barra || barra.classList.contains('hidden')) return;
    barra.querySelectorAll('[data-cuenta-color]').forEach(el => {
        const filas = [...cont.querySelectorAll('[data-fila-recibir]')].filter(f => f.dataset.colorClave === el.dataset.cuentaColor);
        const conRollos = filas.filter(f => f.querySelector('[data-rollos]'));
        if (!conRollos.length) { el.textContent = String(filas.length); return; }
        const total = conRollos.reduce((t, f) => t + f.querySelectorAll('[data-rollo-llega]').length, 0);
        const llegan = conRollos.reduce((t, f) => t + [...f.querySelectorAll('[data-rollo-llega]')].filter(i => (i.type === 'checkbox' ? i.checked : !i.disabled)).length, 0);
        el.textContent = `${llegan}/${total}`;
    });
};

const pintarFilas = (cont, lineas) => {
    cont.innerHTML = '';
    const barra = document.getElementById('filtro-colores-recibir');
    lineas.forEach((l, i) => {
        const unidad = UNIDAD_ETIQUETA[l.unidadCompra] || '';
        const recibido = l.cantidadRecibida || 0;
        const pendiente = Math.max(l.cantidad - recibido, 0);
        // Tela y color juntos, grandes y con la muestra: si un despacho trae varias telas del
        // mismo color, el operador confirma el rollo de la tela correcta y no solo el color.
        const titulo = `
                    <p class="flex items-center gap-2.5 min-w-0">
                        ${l.colorNombre ? muestraColor(l.colorHex) : ''}
                        <span class="text-lg font-bold leading-tight text-slate-900 min-w-0">
                            ${esc(l.nombreMaterial)}${l.colorNombre ? `<span class="text-slate-400 font-semibold"> · </span>${esc(l.colorNombre)}` : ''}
                        </span>
                    </p>`;
        const fila = document.createElement('div');
        fila.className = 'flex flex-col gap-2 p-3 rounded-xl bg-slate-50';
        fila.dataset.filaRecibir = i;
        fila.dataset.colorClave = claveColor(l);
        fila.innerHTML = `
            <div class="flex items-center gap-3">
                <div class="flex-1 min-w-0">
                    ${titulo}
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5">
                        <span class="text-sm font-semibold text-slate-600 tabular-nums">Pedido: ${window.mostrarDecimal(l.cantidad)} ${esc(unidad)}${recibido ? ` · Ya recibido: ${window.mostrarDecimal(recibido)} ${esc(unidad)}` : ''}</span>
                        ${[...new Set((l.rollosDeclarados || []).map(r => r.lote).filter(Boolean))].map(lote =>
                            `<span class="font-mono text-xs font-bold text-gh-primaryHover bg-gh-primarySoft border border-pink-200 rounded-md px-2 py-0.5">${esc(lote)}</span>`).join('')}
                    </div>
                </div>
                ${l.porRollo ? `
                <div class="flex flex-col items-end gap-0.5 flex-shrink-0">
                    <span class="text-[10px] font-bold text-slate-400 uppercase">Llegan</span>
                    <span class="text-sm font-bold text-slate-800 tabular-nums"><span data-cuenta-rollos></span> rollos</span>
                </div>` : `
                <label class="flex flex-col items-end gap-0.5 flex-shrink-0">
                    <span class="text-[10px] font-bold text-slate-400 uppercase">Llega ahora</span>
                    <span class="relative w-36">
                        <input type="text" inputmode="decimal" autocomplete="off" class="field-text text-sm text-right pr-14" data-cantidad-llega value="${window.mostrarDecimal(pendiente)}">
                        <span class="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">${esc(unidad)}</span>
                    </span>
                </label>`}
            </div>
            ${l.porRollo ? '<div data-rollos class="flex flex-col gap-2.5"></div>' : (l.factorFijo === null ? filaContenido(l) : '')}
            ${l.valorUnitario === null || l.valorUnitario === undefined ? filaPrecio(l) : ''}
            <p class="text-[11px] font-semibold text-emerald-600 text-right" data-resumen-entrada></p>`;
        cont.appendChild(fila);
        window.initMoneyInput?.(fila.querySelector('[data-valor-recibir]'));
        const alCambiar = () => { pintarResumen(fila, l); contarPorColor(barra, cont); };
        fila.addEventListener('input', alCambiar);
        fila.addEventListener('change', (e) => {
            if (e.target.matches('[data-activar-rollo]')) activarPendiente(e.target.closest('[data-rollo-nuevo]'), e.target.checked);
            alCambiar();
        });
        if (l.porRollo) {
            fila.addEventListener('click', (e) => {
                const lista = fila.querySelector('[data-lista-rollos]');
                if (e.target.closest('[data-agregar-rollo]')) {
                    if (lista.querySelectorAll('[data-rollo-llega]').length >= MAX_ROLLOS) return;
                    lista.insertAdjacentHTML('beforeend', tarjetaNueva());
                    lista.lastElementChild.querySelector('input').focus();
                } else if (e.target.closest('[data-quitar-rollo]')) {
                    e.target.closest('[data-rollo-nuevo]').remove();
                } else if (e.target.closest('[data-devolver]')) {
                    marcarDevuelto(e.target.closest('[data-tarjeta-declarado]'), true);
                } else if (e.target.closest('[data-cancelar-devolucion]')) {
                    marcarDevuelto(e.target.closest('[data-tarjeta-declarado]'), false);
                } else if (e.target.closest('[data-motivo-rapido]')) {
                    const boton = e.target.closest('[data-motivo-rapido]');
                    const campo = boton.closest('[data-tarjeta-declarado]').querySelector('[data-motivo-devolucion]');
                    campo.value = boton.dataset.motivoRapido;
                    campo.classList.remove('field-text-error');
                    campo.focus();
                } else if (e.target.closest('[data-todos-rollos]')) {
                    const todos = [...lista.querySelectorAll('[data-codigo]:not(:disabled), [data-activar-rollo]')];
                    const prender = todos.some(i => !i.checked);
                    todos.forEach(i => {
                        if (i.matches('[data-activar-rollo]')) activarPendiente(i.closest('[data-rollo-nuevo]'), prender, false);
                        else i.checked = prender;
                    });
                    if (prender) lista.querySelector('[data-rollo-llega]:not([data-codigo]):not(:disabled)')?.focus();
                } else return;
                alCambiar();
            });
        }
        if (l.porRollo) pintarRollos(fila, l);
        pintarResumen(fila, l);
    });
    if (barra) pintarFiltroColores(barra, cont, lineas);
};

// Lee y valida las filas; marca en rojo lo que falta. null si hay algo mal.
const leerFilas = (cont, lineas) => {
    let huboError = false;
    // El precio que se escribe en una línea sin precio: obligatorio solo si de ella llega algo.
    const precioLeido = (fila, l, cantidadLlega) => {
        const inp = fila.querySelector('[data-valor-recibir]');
        if (!inp) return {};
        const valorUnitario = precioDe(fila, l);
        const mal = Number(cantidadLlega) > 0 && valorUnitario === null;
        inp.classList.toggle('field-text-error', mal);
        if (mal) huboError = true;
        return { valorUnitario };
    };
    const datos = [...cont.querySelectorAll('[data-fila-recibir]')].map(fila => {
        const l = lineas[Number(fila.dataset.filaRecibir)];
        if (l.porRollo) {
            // Cada rollo nuevo con sus kilos (los declarados traen los del proveedor).
            const rollos = rollosQueLlegan(fila, l);
            for (const r of rollos.filter(x => x.inp)) {
                const mal = !(r.kg > 0);
                r.inp.classList.toggle('field-text-error', mal);
                if (mal) huboError = true;
            }
            // Cada devolución con su porqué (le llega al proveedor).
            const devueltos = rollosDevueltos(fila);
            for (const d of devueltos) {
                const mal = d.motivo.length < MOTIVO_MIN || d.motivo.length > MOTIVO_MAX;
                d.tarjeta.querySelector('[data-motivo-devolucion]').classList.toggle('field-text-error', mal);
                if (mal) huboError = true;
            }
            const cantidadLlega = String(rollos.length);
            return {
                clave: l.clave, cantidadLlega, contenido: null,
                rollos: rollos.map(r => (r.codigo ? { codigo: r.codigo } : { pesoKg: r.pesoKg })),
                devueltos: devueltos.map(d => ({ codigo: d.codigo, motivo: d.motivo })),
                ...precioLeido(fila, l, cantidadLlega)
            };
        }
        const inpLlega = fila.querySelector('[data-cantidad-llega]');
        const inpContenido = fila.querySelector('[data-contenido]');
        const cantidadLlega = window.leerDecimal(inpLlega.value);
        const contenido = inpContenido ? window.leerDecimal(inpContenido.value) : null;
        const llegaMal = cantidadLlega === null;
        // El contenido solo hace falta si de esa línea llega algo.
        const contenidoMal = Boolean(inpContenido) && Number(cantidadLlega) > 0 && !(Number(contenido) > 0);
        inpLlega.classList.toggle('field-text-error', llegaMal);
        inpContenido?.classList.toggle('field-text-error', contenidoMal);
        if (llegaMal || contenidoMal) huboError = true;
        return { clave: l.clave, cantidadLlega, contenido, ...precioLeido(fila, l, cantidadLlega) };
    });
    if (!huboError && !datos.some(d => Number(d.cantidadLlega) > 0 || d.devueltos?.length)) {
        cont.querySelectorAll('[data-cantidad-llega]').forEach(i => i.classList.add('field-text-error'));
        // Con rollos, el aviso va en el texto de la línea: no hay campo que marcar.
        cont.querySelectorAll('[data-cuenta-rollos]').forEach(el => el.closest('div').classList.add('text-rose-600'));
        huboError = true;
    }
    return huboError ? null : datos;
};

// Lo último que se pintó, para volver a abrir la ventana tal como quedó (botón "Revisar").
let pintadas = null;

/**
 * Abre la ventana de recepción. Con `conservar` (el operador tocó "Revisar" en la
 * confirmación) no se vuelve a pintar: reaparece con lo que ya había marcado, para corregir
 * sin volver a revisar todos los rollos.
 */
export function pedirRecepcion(lineasRecibidas, { conservar = false } = {}) {
    const modal = document.getElementById('modal-recibir-orden');
    const cont = document.getElementById('filas-recibir-orden');
    if (!modal || !cont) return Promise.resolve(null);

    const lineas = conservar && pintadas ? pintadas
        : lineasRecibidas.map(l => ({ ...l, rollosDeclarados: l.rollosDeclarados || [] }));
    if (lineas !== pintadas) { pintarFilas(cont, lineas); pintadas = lineas; }
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    return new Promise((resolve) => {
        const ctrl = new AbortController();
        const terminar = (valor) => {
            ctrl.abort();
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            resolve(valor);
        };
        const opts = { signal: ctrl.signal };
        document.getElementById('modal-recibir-orden-cerrar')?.addEventListener('click', () => terminar(null), opts);
        document.getElementById('btn-cancelar-recibir')?.addEventListener('click', () => terminar(null), opts);
        modal.addEventListener('click', (e) => { if (e.target === modal) terminar(null); }, opts);
        document.getElementById('btn-confirmar-recibir')?.addEventListener('click', () => {
            const datos = leerFilas(cont, lineas);
            if (datos) terminar(datos);
        }, opts);
    });
}

/**
 * Lo que sigue faltando de cada línea después de esta recepción (en su unidad de compra): lo
 * pedido − lo ya recibido − lo que llega ahora. Un rollo devuelto no llega, así que sigue
 * faltando (se espera su reemplazo). `recepcion` es lo que resolvió pedirRecepcion.
 * @returns [{ nombre, color, falta, unidad }]
 */
export function mercanciaPendiente(lineas, recepcion) {
    const llegaDe = new Map(recepcion.map(r => [r.clave, Number(r.cantidadLlega) || 0]));
    return lineas.flatMap(l => {
        const falta = Math.round((Number(l.cantidad) - Number(l.cantidadRecibida || 0) - (llegaDe.get(l.clave) || 0)) * 1000) / 1000;
        return falta > 0 ? [{ nombre: l.nombreMaterial, color: l.colorNombre || null, falta, unidad: UNIDAD_ETIQUETA[l.unidadCompra] || '' }] : [];
    });
}

/**
 * Advertencia de la ventana de confirmación cuando todavía falta mercancía (2026-12-12): qué
 * falta y que se puede recibir así. '' si llegó todo.
 */
export function avisoMercanciaPendiente(pendiente, { sinMargen = false } = {}) {
    if (!pendiente.length) return '';
    const MAX = 6;
    // "falta 1 rollo", no "faltan 1 rollos": las unidades contables van en singular con 1.
    const SINGULAR = { rollos: 'rollo', uds: 'ud', bolsas: 'bolsa', cajas: 'caja' };
    const faltaTexto = (p) => p.falta === 1
        ? `falta 1 ${SINGULAR[p.unidad] || p.unidad}`
        : `faltan ${window.mostrarDecimal(p.falta)} ${p.unidad}`;
    const filas = pendiente.slice(0, MAX).map(p => `<li><strong>${esc(p.nombre)}${p.color ? ` · ${esc(p.color)}` : ''}</strong>: ${esc(faltaTexto(p))}</li>`).join('');
    const mas = pendiente.length > MAX ? `<li>y ${pendiente.length - MAX} línea${pendiente.length - MAX === 1 ? '' : 's'} más</li>` : '';
    return `<div class="gh-conf-aviso gh-conf-aviso--alerta text-left ${sinMargen ? '" style="margin:0' : 'mb-2'}"><i class="fi fi-rr-triangle-warning"></i>
        <span><strong>Todavía falta mercancía.</strong>
            <ul class="mt-1 mb-1.5 list-disc pl-4">${filas}${mas}</ul>
            ¿Quieres recibir así? Entra solo lo que llegó; lo que falta se recibe después desde esta misma orden.</span></div>`;
}

/** Contenido fijo de una presentación en esa unidad de consumo (tabla del servidor), o null. */
export const factorFijoDe = (factores, presentacion, unidadConsumo) => factores?.[presentacion]?.[unidadConsumo] ?? null;

/** URL del PDF con las etiquetas de estos rollos (controller/rollosTelaController.js etiquetasRollos). */
const urlEtiquetasRollos = (rollos) => `/admin/insumos/rollos/etiquetas?ids=${rollos.map(r => encodeURIComponent(r.idRollo)).join(',')}`;

/**
 * Aviso de "recepción registrada". Si entraron rollos de tela, ofrece imprimir sus etiquetas
 * (PDF) o exportar sus códigos de barras (Excel, la planilla del listado de inventario)
 * (5,5 × 2,5 cm, la impresora del SKU). Va como enlace y no con window.open: después del
 * await el navegador ya no lo cuenta como un clic y puede bloquear la pestaña nueva.
 */
export const avisoRecepcion = ({ badge, contexto = '', rollos = [] }) => Swal.fire({
    ...opcionesConfirmacion({
        variante: 'ingreso',
        html: `<div class="gh-conf-html">${cabeceraConfirmacion({ icono: 'fi-rr-check', badge, contexto: esc(contexto) })}
            ${rollos.length ? `<div class="px-7 pb-5 flex flex-col items-center gap-2">
                <p class="text-xs text-slate-500">${rollos.length === 1 ? 'Entró 1 rollo' : `Entraron ${rollos.length} rollos`} sin tender: ${esc(rollos.map(r => r.codigo).join(', '))}. Imprime ${rollos.length === 1 ? 'su etiqueta' : 'sus etiquetas'}:</p>
                <div class="flex flex-wrap justify-center gap-2">
                    <a href="${urlEtiquetasRollos(rollos)}" target="_blank" rel="noopener" class="btn btn-secondary text-xs">
                        <i class="fi fi-rr-file-pdf text-red-500"></i> Lista en PDF</a>
                    <a href="${urlEtiquetasRollos(rollos)}&format=excel" download class="btn btn-secondary text-xs" title="Los códigos de barras en Excel">
                        <i class="fi fi-rr-file-excel text-[#217346]"></i> Código en Excel</a>
                </div>
            </div>` : ''}</div>`
    }),
    showCancelButton: false,
    confirmButtonText: 'Listo'
});
