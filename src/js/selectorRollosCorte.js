import { escaparHtml as esc } from './escaparHtml.js';
import { adminSSE } from './sseCompartido.js';

// La tabla "Rollos y capas" de una orden de corte: elegir los rollos listos de la tela del
// trazo y cuántas capas salen de cada uno. Una sola copia para el corte nuevo
// (ordenCorteNueva.js) y para elegirle la tela a un borrador guardado sin ella
// (ordenCorteDetalle.js, 2026-12-11). Las reglas las vuelve a revisar el servidor
// (validarRollosCorte en helpers/ordenesCorte.js); lo de aquí es para que la pantalla no mienta.
//
// Un rollo sin medir (tela pedida por rollo) pide sus metros acá: de ellos salen las capas que
// le caben, y el servidor lo mide al guardar. Un rollo que termina su reposo (por la hora, o
// porque el cortador lo finalizó en el panel de corte) pasa solo a la tabla: se recarga cuando
// vence el reposo de alguno, con el aviso 'rollos_corte' (avisarPanelCorte) y al volver a la
// pestaña. Lo elegido se conserva; un rollo elegido que ya no está se quita y se avisa.
//
// crearSelectorRollos({ contenedor, titulo, capasMax, alCambiar, separar })
//   contenedor  elemento donde se pinta (se le delegan los eventos)
//   titulo      html del encabezado (el corte nuevo lo numera como paso 3)
//   alCambiar   se llama cuando cambia lo elegido o la lista de rollos
//   separar     solo el detalle de un corte sin tela (2026-12-11): { alSeparar(codigos), alSoltar(codigos) }.
//               Muestra arriba los rollos separados para el corte y deja apartar los en reposo
//               que le sirven (`separable`, la misma regla del servidor: motivoNoSeparable).
//   separarAlCrear  el corte nuevo (2026-12-16): los en reposo que sirven se marcan aquí y se
//               apartan al guardar el borrador sin rollos (`separados()` viaja en `separar`).
// → { cargar(datos), recargar(), hayTela(), elegidos(), separados(), capasPorColor(), pendiente(), paraServidor() }
//   datos = { tela, trazo, rollos, enReposo, rollosEnReposo, hayTela } (rollosDelTrazo del servidor)

const num = (n, d = 2) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: d });
const metros = (cm) => `${num(cm / 100)} m`;
export const chipColor = (hex, nombre) => `<span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded-full border border-slate-300 flex-shrink-0" style="background:${esc(hex || '#e2e8f0')}"></span>${esc(nombre || 'Sin color')}</span>`;

export function crearSelectorRollos({ contenedor, titulo, capasMax = 500, alCambiar = () => {}, separar = null, separarAlCrear = false }) {
    const sel = {
        datos: null,
        apartados: new Set(),  // separarAlCrear: códigos en reposo que se apartan al guardar
        rollos: new Map(),    // idRollo → capas
        metros: new Map(),    // idRollo → metros escritos de un rollo sin medir
        capasManual: new Set(), // idRollo cuyas capas escribió el operador: el largo ya no se las cambia (salvo que pasen del máximo)
        pestana: null,        // listos | reposo | bloqueados (null: la primera que tenga rollos)
        colores: new Set(),   // filtro de colores (claves de colorClave); vacío = todos
        escaneo: null
    };
    const recienListos = new Set();
    const $ = (sufijo) => contenedor.querySelector(`[data-sel="${sufijo}"]`);
    /** El color de un rollo para el filtro (el mismo id con que se agrupan las capas). */
    const colorClave = (r) => String(r.idAtributoColor ?? 'sin');
    const pasaFiltro = (r) => !sel.colores.size || sel.colores.has(colorClave(r));

    const metrosLeidos = (r) => {
        const m = Number(window.leerDecimal(sel.metros.get(r.idRollo) || ''));
        return m > 0 ? m : null;
    };
    const capasMaxDe = (r) => {
        if (!r.sinMedir) return r.capasMax;
        const m = metrosLeidos(r);
        return m === null ? null : Math.floor(m * 100 / sel.datos.trazo.largoCm);
    };
    const textoCaben = (r) => {
        const max = capasMaxDe(r);
        return max === null ? '—' : max < 1 ? '<span class="text-rose-600 text-xs font-semibold">No le cabe una capa</span>' : String(max);
    };
    /** Capas que el servidor acepta para ese rollo: entero de 1 a lo que le cabe. */
    const capasValidas = (rollo, capas) => {
        const max = capasMaxDe(rollo);
        return max !== null && Number.isInteger(capas) && capas >= 1 && capas <= Math.min(max, capasMax);
    };
    const ayudaCapas = (rollo) => {
        const max = capasMaxDe(rollo);
        return max === null ? 'Escribe primero los metros del rollo' : `Entre 1 y ${max}`;
    };
    // El ancho medido al tender, contra el del trazo (2026-12-02): más angosto no se usa; sin
    // medir se puede usar, con su nota. El servidor revisa lo mismo (anchoMasAngosto).
    const GRILLA = 'grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] items-start gap-2.5';
    /** Por qué un rollo listo no se puede usar ('' si sirve). La misma regla de siempre. */
    const motivoNoSirve = (r) => (!r.idAtributoColor ? 'Sin color' : r.anchoCorto ? 'Más angosto que el trazo' : !r.sinMedir && r.capasMax < 1 ? 'No le cabe una capa' : '');
    const insignia = (texto, clases) => `<span class="text-[10px] font-bold uppercase tracking-wide rounded-full px-1.5 py-0.5 ${clases}">${texto}</span>`;

    /**
     * Un rollo listo en una tarjeta (2026-12-17): código, color, medidas y, abajo, lo que cabe o,
     * si se eligió, sus capas (y los metros si entró sin medir). Toda la parte de arriba es la
     * casilla: tocarla elige o quita el rollo. Los ganchos data-* son los que usan los eventos.
     */
    const tarjeta = (r) => {
        const elegido = sel.rollos.has(r.idRollo);
        const capas = sel.rollos.get(r.idRollo);
        const motivo = motivoNoSirve(r);
        const invalido = elegido && !capasValidas(r, capas);
        const medidas = [
            r.anchoCm === null || r.anchoCm === undefined ? 'Ancho sin medir' : `Ancho ${metros(r.anchoCm)}`,
            r.sinMedir ? `Sin medir${r.pesoKg ? ` · ${num(r.pesoKg, 3)} kg` : ''}` : `Largo ${metros(r.metrajeCm)}`
        ];
        const clase = motivo ? 'border-slate-200 bg-slate-50 text-slate-500'
            : elegido ? 'border-gh-primary bg-gh-primarySoft/50' : 'border-slate-200 bg-white hover:border-slate-400';
        // Elegido, el fondo es rosa: el texto secundario va en un rosa oscuro, no en gris.
        const suave = elegido ? 'text-pink-900' : 'text-slate-600';
        return `
            <li class="rounded-xl border-2 px-3 py-2.5 flex flex-col gap-2 transition-colors ${clase}" data-rollo="${esc(r.idRollo)}" data-codigo="${esc(r.codigo)}" data-color="${esc(colorClave(r))}">
                <label class="flex flex-col gap-1 ${motivo ? 'cursor-not-allowed' : 'cursor-pointer'}">
                    <span class="flex items-center gap-2 min-w-0">
                        <input type="checkbox" data-elegir ${elegido ? 'checked' : ''} ${motivo ? 'disabled' : ''} aria-label="Usar ${esc(r.codigo)}" class="accent-[#E24C95] w-4 h-4 flex-shrink-0">
                        <b class="font-mono text-base ${motivo ? '' : 'text-slate-900'}">${esc(r.codigo)}</b>
                        <span class="text-sm ${motivo ? '' : suave} truncate">${chipColor(r.colorHex, r.color)}</span>
                        <span class="ml-auto flex gap-1 flex-shrink-0">
                            ${recienListos.has(r.idRollo) ? insignia('Recién listo', 'text-emerald-800 bg-emerald-100') : ''}${r.separado ? insignia('Separado', 'text-pink-800 bg-gh-primarySoft') : ''}
                        </span>
                    </span>
                    <span class="text-[12px] tabular-nums pl-6 ${r.anchoCorto && !motivo ? 'text-rose-700 font-semibold' : motivo ? '' : suave}">${medidas.join(' · ')}</span>
                </label>
                ${motivo ? `<p class="pl-6 text-xs font-semibold text-rose-700">${motivo}</p>`
                : elegido ? `
                <div class="flex flex-wrap items-end gap-2 pt-2 border-t border-gh-primary/25">
                    ${r.sinMedir ? `
                    <label class="flex flex-col gap-0.5 text-[11px] font-semibold ${suave}">Largo
                        <span class="relative">
                            <input type="text" inputmode="decimal" autocomplete="off" data-metros value="${esc(sel.metros.get(r.idRollo) || '')}" placeholder="Ej. 69,3"
                                class="field-text !w-24 !h-10 text-right tabular-nums text-base font-bold pr-6" aria-label="Metros que mide ${esc(r.codigo)}">
                            <span class="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">m</span>
                        </span>
                    </label>` : ''}
                    <label class="flex flex-col gap-0.5 text-[11px] font-semibold ${suave}">Capas
                        <input type="number" inputmode="numeric" min="1" max="${capasMaxDe(r) ?? ''}" step="1" data-capas value="${Number.isFinite(capas) ? capas : ''}"
                            ${invalido ? 'aria-invalid="true"' : ''} aria-describedby="capas-ayuda-${esc(r.idRollo)}"
                            class="field-text !w-20 !h-10 text-right tabular-nums text-base font-bold ${invalido ? '!border-rose-400 !ring-rose-200' : ''}" aria-label="Capas de ${esc(r.codigo)}">
                    </label>
                    <span class="ml-auto pb-2.5 text-[12px] ${suave}">Caben <b class="tabular-nums" data-caben>${textoCaben(r)}</b></span>
                    <span id="capas-ayuda-${esc(r.idRollo)}" data-capas-ayuda class="basis-full text-[11px] text-rose-700 font-semibold ${invalido ? '' : 'hidden'}">${ayudaCapas(r)}</span>
                </div>`
                : `<p class="pl-6 text-xs text-emerald-800 font-semibold">${r.sinMedir ? 'Mídelo al elegirlo' : `Caben ${textoCaben(r)} capas`}</p>`}
            </li>`;
    };

    // Los tendidos que todavía reposan: no se eligen; se ve cuánto les falta y a qué hora
    // quedan listos. Se refresca solo (repintarReposo), sin tocar la tabla.
    const faltaPara = (iso) => {
        const min = Math.max(0, Math.ceil((new Date(iso) - Date.now()) / 60000));
        const h = Math.floor(min / 60);
        return h ? `${h} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`;
    };
    const horaListo = (iso) => new Date(iso).toLocaleString('es-CO', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const cuandoListo = (r) => `
        <span class="text-right flex-shrink-0">
            <span class="block text-sm font-bold text-amber-700 tabular-nums">Falta ${faltaPara(r.listoDesde)}</span>
            <span class="block text-[11px] text-slate-500">Listo ${horaListo(r.listoDesde)}</span>
        </span>`;
    // Por qué un rollo en reposo no se puede separar (lo decide el servidor; esto solo lo explica).
    const porQueNoSirve = (r) => (r.anchoCm === null || r.anchoCm === undefined ? 'Ancho sin medir'
        : r.anchoCm < sel.datos.trazo.anchoCm ? `Ancho ${metros(r.anchoCm)}: no cabe` : 'Sin color');
    // Primero los que sirven para este trazo (por ancho y color), los que reposan menos antes; al final
    // los que no sirven, con el ícono de prohibido (2026-12-17). `separable` lo decide el servidor.
    const ordenarReposo = (lista) => [...lista].sort((a, b) => Number(!!b.separable) - Number(!!a.separable) || new Date(a.listoDesde) - new Date(b.listoDesde));
    const prohibido = (r) => (r.separable ? '' : '<i class="fi fi-rr-ban text-rose-700 text-base leading-none flex-shrink-0" title="No sirve para este trazo" aria-label="No sirve para este trazo"></i>');
    const claseReposo = (r, apartado = false) => (!r.separable ? 'border-slate-200 bg-slate-50' : apartado ? 'border-gh-primary/60 bg-gh-primarySoft/60' : 'border-amber-200 bg-amber-50/60');
    const listaReposo = () => {
        // Con `separar`, los separados van arriba (listaSeparados), no aquí.
        const lista = ordenarReposo((sel.datos?.enReposo || []).filter(r => !(separar && r.separado)));
        if (!lista.length) return '';
        const separables = separar ? lista.filter(r => r.separable) : [];
        if (separarAlCrear) return listaReposoAlCrear(lista);
        return `
            <div>
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <p class="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5"><i class="fi fi-rr-hourglass-end" aria-hidden="true"></i> En reposo · ${separar ? 'se separan los que caben en el ancho del trazo' : 'todavía no se pueden cortar'}</p>
                    ${separables.length > 1 ? `<button type="button" data-separar="${esc(separables.map(r => r.codigo).join(','))}" class="btn btn-secondary btn-sm text-xs !text-gh-primaryHover"><i class="fi fi-rr-bookmark text-xs" aria-hidden="true"></i> Separar los ${separables.length} que sirven</button>` : ''}
                </div>
                <ul class="${GRILLA}">
                    ${lista.map(r => `
                        <li class="rounded-xl border ${claseReposo(r)} px-3 py-2" data-color="${esc(colorClave(r))}">
                            <div class="flex items-center justify-between gap-3">
                                <span class="flex items-center gap-2 min-w-0">${prohibido(r)}<b class="font-mono text-slate-800 whitespace-nowrap">${esc(r.codigo)}</b> <span class="text-slate-600 truncate">${chipColor(r.colorHex, r.color)}</span>${r.separado ? '<span class="text-[10px] font-bold uppercase tracking-wide text-gh-primaryHover bg-gh-primarySoft rounded-full px-1.5 py-0.5">Separado</span>' : ''}</span>
                                ${cuandoListo(r)}
                            </div>
                            ${separar ? `
                            <div class="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-amber-200/70">
                                ${r.separable
                                    ? `<span class="text-[11px] text-slate-500">Ancho ${metros(r.anchoCm)}</span>
                                       <button type="button" data-separar="${esc(r.codigo)}" class="text-xs font-bold text-gh-primaryHover hover:underline inline-flex items-center gap-1"><i class="fi fi-rr-bookmark" aria-hidden="true"></i> Separar para este corte</button>`
                                    : `<span class="text-[11px] font-semibold text-rose-700">${porQueNoSirve(r)}</span>`}
                            </div>` : ''}
                        </li>`).join('')}
                </ul>
            </div>`;
    };
    // Corte nuevo: marcar los en reposo que sirven; se apartan al guardar el borrador sin rollos.
    // Un corte con rollos elegidos no espera los que reposan (lo mismo valida el servidor).
    const listaReposoAlCrear = (lista) => {
        lista = ordenarReposo(lista);
        const conRollos = elegidos().length > 0;
        const libres = lista.filter(r => r.separable && !sel.apartados.has(r.codigo));
        return `
            <div>
                <div class="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <p class="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5"><i class="fi fi-rr-hourglass-end" aria-hidden="true"></i> En reposo · todavía no se pueden cortar</p>
                    ${!conRollos && libres.length > 1 ? `<button type="button" data-apartar="${esc(libres.map(r => r.codigo).join(','))}" class="btn btn-secondary btn-sm text-xs !text-gh-primaryHover"><i class="fi fi-rr-bookmark text-xs" aria-hidden="true"></i> Separar los ${libres.length} que sirven</button>` : ''}
                </div>
                <p class="text-xs text-slate-500 mb-2">${conRollos
                    ? 'Para separar rollos en reposo, quita los rollos elegidos arriba: el corte se guarda sin tela y los espera.'
                    : 'Sepáralos para este corte: ninguna otra orden los podrá usar y, al terminar el reposo, aparecen ya elegidos en su detalle.'}</p>
                <ul class="${GRILLA}">
                    ${lista.map(r => {
                        const apartado = sel.apartados.has(r.codigo);
                        return `
                        <li class="rounded-xl border ${claseReposo(r, apartado)} px-3 py-2" data-color="${esc(colorClave(r))}">
                            <div class="flex items-center justify-between gap-3">
                                <span class="flex items-center gap-2 min-w-0">${prohibido(r)}<b class="font-mono text-slate-800 whitespace-nowrap">${esc(r.codigo)}</b> <span class="text-slate-600 truncate">${chipColor(r.colorHex, r.color)}</span>${apartado ? '<span class="text-[10px] font-bold uppercase tracking-wide text-gh-primaryHover bg-white rounded-full px-1.5 py-0.5">Separado</span>' : ''}</span>
                                ${cuandoListo(r)}
                            </div>
                            <div class="flex items-center justify-between gap-2 mt-2 pt-2 border-t ${apartado ? 'border-gh-primary/30' : 'border-amber-200/70'}">
                                ${!r.separable
                                    ? `<span class="text-[11px] font-semibold text-rose-700">${porQueNoSirve(r)}</span>`
                                    : `<span class="text-[11px] ${apartado ? 'text-pink-800' : 'text-amber-800'}">Ancho ${metros(r.anchoCm)}</span>
                                       ${apartado
                                           ? `<button type="button" data-desapartar="${esc(r.codigo)}" class="text-xs font-semibold text-pink-800 hover:text-rose-700 hover:underline">Quitar</button>`
                                           : `<button type="button" data-apartar="${esc(r.codigo)}" ${conRollos ? 'disabled title="Quita primero los rollos elegidos"' : ''} class="text-xs font-bold text-gh-primaryHover hover:underline inline-flex items-center gap-1 disabled:text-slate-300 disabled:no-underline disabled:cursor-not-allowed"><i class="fi fi-rr-bookmark" aria-hidden="true"></i> Separar para este corte</button>`}`}
                            </div>
                        </li>`;
                    }).join('')}
                </ul>
            </div>`;
    };
    // Los rollos apartados para este corte: en reposo (cuánto les falta) o ya listos (elegidos en la tabla).
    const listaSeparados = () => {
        if (!separar || !sel.datos) return '';
        const enReposo = (sel.datos.enReposo || []).filter(r => r.separado);
        const listos = (sel.datos.rollos || []).filter(r => r.separado);
        if (!enReposo.length && !listos.length) return '';
        const n = enReposo.length + listos.length;
        const fila = (r, estado) => `
            <li class="rounded-xl border border-gh-primary/40 bg-white px-3 py-2 flex items-center justify-between gap-3">
                <span class="flex items-center gap-2 min-w-0"><b class="font-mono text-slate-800 whitespace-nowrap">${esc(r.codigo)}</b> <span class="text-slate-600 truncate">${chipColor(r.colorHex, r.color)}</span></span>
                <span class="flex items-center gap-3 flex-shrink-0">${estado}
                    <button type="button" data-soltar="${esc(r.codigo)}" class="text-xs font-semibold text-slate-500 hover:text-rose-600 hover:underline">Soltar</button>
                </span>
            </li>`;
        return `
            <div class="rounded-2xl bg-gh-primarySoft/60 border border-gh-primary/40 p-4 mb-5">
                <p class="text-sm font-bold text-slate-800 flex items-center gap-1.5"><i class="fi fi-rr-bookmark text-gh-primaryHover" aria-hidden="true"></i> ${n === 1 ? '1 rollo separado' : `${n} rollos separados`} para este corte</p>
                <p class="text-xs text-slate-500 mt-0.5 mb-3">Ninguna otra orden los puede usar. Al terminar el reposo aparecen ya elegidos en la tabla.</p>
                <ul class="grid grid-cols-1 lg:grid-cols-2 gap-2">
                    ${listos.map(r => fila(r, '<span class="text-xs font-bold text-emerald-700">Listo · elegido abajo</span>')).join('')}
                    ${enReposo.map(r => fila(r, `<span class="text-xs font-bold text-amber-700 tabular-nums">Falta ${faltaPara(r.listoDesde)}</span>`)).join('')}
                </ul>
            </div>`;
    };
    const repintarReposo = () => {
        const c = $('reposo'); if (c) c.innerHTML = listaReposo();
        const s = $('separados'); if (s) s.innerHTML = listaSeparados();
        pintarFiltroColores();
    };

    const elegidos = () => (sel.datos?.rollos || [])
        .filter(r => sel.rollos.has(r.idRollo) && capasValidas(r, sel.rollos.get(r.idRollo)))
        .map(r => ({ ...r, capas: sel.rollos.get(r.idRollo) }));
    const conCapasMal = () => (sel.datos?.rollos || [])
        .filter(r => sel.rollos.has(r.idRollo) && !capasValidas(r, sel.rollos.get(r.idRollo)));

    function capasPorColor() {
        const colores = new Map();
        for (const r of elegidos()) {
            if (!colores.has(r.idAtributoColor)) colores.set(r.idAtributoColor, { idAtributoColor: r.idAtributoColor, nombre: r.color, hex: r.colorHex, capas: 0 });
            colores.get(r.idAtributoColor).capas += r.capas;
        }
        return [...colores.values()];
    }

    function pintarTotales() {
        const cont = $('totales');
        if (!cont) return;
        const capas = elegidos().reduce((s, r) => s + r.capas, 0);
        cont.innerHTML = capas
            ? `<div class="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-white border border-slate-200 shadow-[0_8px_24px_-12px_rgb(15_23_42/0.35)] px-4 py-3 text-sm">
                    <span><span class="text-slate-500">Capas:</span> <b class="tabular-nums">${capas}</b></span>
                    <span><span class="text-slate-500">Tela:</span> <b class="tabular-nums">${metros(capas * sel.datos.trazo.largoCm)}</b></span>
                    ${capasPorColor().map(c => `<span>${chipColor(c.hex, c.nombre)} <b class="tabular-nums">${c.capas}</b></span>`).join('')}
               </div>`
            : '<p class="text-xs text-slate-500 rounded-xl bg-white/90 px-1 py-1">Elige los rollos que se tienden en este corte.</p>';
    }

    // Las tres pestañas (2026-12-17): lo que se puede cortar ya, lo que reposa y lo que no sirve.
    // Un rollo vive en una sola; así nada se amontona y la pantalla no crece con cada rollo.
    const grupos = () => {
        const rollos = (sel.datos?.rollos || []).filter(pasaFiltro);
        const reposoN = (sel.datos?.enReposo || []).filter(r => !(separar && r.separado) && pasaFiltro(r)).length;
        return [
            { id: 'listos', texto: 'Listos para cortar', n: rollos.filter(r => !motivoNoSirve(r)).length, punto: 'bg-emerald-500', cuenta: 'bg-emerald-100 text-emerald-900' },
            { id: 'reposo', texto: 'En reposo', n: reposoN, punto: 'bg-amber-400', cuenta: 'bg-amber-100 text-amber-900' },
            { id: 'bloqueados', texto: 'No se pueden usar', n: rollos.filter(r => motivoNoSirve(r)).length, punto: 'bg-rose-500', cuenta: 'bg-rose-100 text-rose-900' }
        ];
    };
    /** La pestaña a la vista: la elegida si todavía tiene rollos; si no, la primera que tenga. */
    const pestanaActiva = () => {
        const g = grupos();
        const elegida = g.find(x => x.id === sel.pestana && x.n > 0);
        return (elegida || g.find(x => x.n > 0) || g[0]).id;
    };
    function pintarPestanas() {
        const barra = $('pestanas');
        if (!barra) return;
        const activa = pestanaActiva();
        barra.innerHTML = grupos().filter(g => g.n > 0).map(g => `
            <button type="button" role="tab" data-pestana="${g.id}" aria-selected="${g.id === activa}"
                class="inline-flex items-center gap-2 h-10 px-3.5 rounded-full border text-sm font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 active:scale-[0.97]
                    ${g.id === activa ? 'border-gh-primary bg-gh-primarySoft text-slate-900' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}">
                <span class="w-2 h-2 rounded-full ${g.punto}" aria-hidden="true"></span>${g.texto}
                <span class="rounded-full px-1.5 min-w-5 text-center text-xs tabular-nums ${g.cuenta}">${g.n}</span>
            </button>`).join('');
        contenedor.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== activa));
        pintarFiltroColores();
    }

    // ── Filtro de colores: oculta las tarjetas de los otros colores sin volver a pintarlas (no se
    // pierde lo escrito ni lo elegido). Un rollo elegido sigue contando en el resumen aunque su
    // color no esté a la vista. Se pueden prender varios colores; "Todos" los apaga.
    function coloresDisponibles() {
        const todos = [...(sel.datos?.rollos || []), ...(sel.datos?.enReposo || []).filter(r => !(separar && r.separado))];
        const porClave = new Map();
        for (const r of todos) {
            const k = colorClave(r);
            const c = porClave.get(k) || porClave.set(k, { clave: k, nombre: r.color || 'Sin color', hex: r.colorHex, n: 0 }).get(k);
            c.n++;
        }
        return [...porClave.values()].sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'));
    }
    function pintarFiltroColores() {
        const barra = $('colores');
        if (!barra) return;
        const colores = coloresDisponibles();
        // Un color que ya no tiene rollos sale del filtro.
        for (const k of [...sel.colores]) if (!colores.some(c => c.clave === k)) sel.colores.delete(k);
        contenedor.querySelectorAll('[data-color]').forEach(li => li.classList.toggle('hidden', sel.colores.size > 0 && !sel.colores.has(li.dataset.color)));
        if (colores.length < 2) { barra.innerHTML = ''; return; }
        const chip = (activo) => `inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 active:scale-[0.97]
            ${activo ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`;
        barra.innerHTML = `
            <span class="text-xs font-semibold text-slate-500 mr-1">Color</span>
            <button type="button" data-filtro-color="" aria-pressed="${!sel.colores.size}" class="${chip(!sel.colores.size)}">Todos</button>
            ${colores.map(c => {
                const activo = sel.colores.has(c.clave);
                return `<button type="button" data-filtro-color="${esc(c.clave)}" aria-pressed="${activo}" class="${chip(activo)}">
                    <span class="w-3 h-3 rounded-full border ${activo ? 'border-white/70' : 'border-slate-300'}" style="background:${esc(c.hex || '#e2e8f0')}" aria-hidden="true"></span>${esc(c.nombre)}
                    <span class="tabular-nums ${activo ? 'text-white/80' : 'text-slate-400'}">${c.n}</span>
                </button>`;
            }).join('')}`;
    }

    function pintar() {
        contenedor.classList.remove('hidden');
        const { rollos, tela, trazo, rollosEnReposo } = sel.datos;
        const listos = rollos.filter(r => !motivoNoSirve(r));
        const bloqueados = rollos.filter(r => motivoNoSirve(r));
        const hayAlgo = rollos.length || (sel.datos.enReposo || []).length;
        // Solo la lista de la pestaña con scroll propio y acotado: con muchos rollos no crece la página.
        const panel = 'max-h-[26rem] overflow-y-auto overscroll-contain p-1 -m-1';
        // Volver a pintar no debe devolver cada lista al principio: se recuerda hasta dónde estaba.
        const scrolls = Object.fromEntries([...contenedor.querySelectorAll('[data-panel]')].map(p => [p.dataset.panel, p.scrollTop]));
        contenedor.innerHTML = `
            <div data-sel="separados">${listaSeparados()}</div>
            <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                    ${titulo}
                    <p class="text-xs text-slate-500">Rollos de ${esc(tela.nombre)}. Cada capa gasta ${metros(trazo.largoCm)}; las prendas salen del color del rollo.</p>
                </div>
                ${rollos.length ? `
                <div class="flex flex-col gap-1 w-full sm:w-auto">
                    <label class="flex items-center gap-2 text-xs font-semibold text-slate-500">
                        <i class="fi fi-rr-barcode-read" aria-hidden="true"></i>
                        <input data-sel="escanear" class="field-text w-full sm:!w-56 text-sm" placeholder="Escanea la etiqueta del rollo" autocomplete="off" maxlength="40" aria-label="Escanea la etiqueta del rollo">
                    </label>
                    <p data-sel="escaneo" class="text-[11px] font-semibold min-h-4 sm:text-right ${esc(sel.escaneo?.clase || '')}" role="status">${esc(sel.escaneo?.texto || '')}</p>
                </div>` : ''}
            </div>
            ${listos.length ? '' : `<div class="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 mb-3 text-sm text-amber-900">
                    <p class="font-semibold">No hay rollos de ${esc(tela.nombre)} listos para cortar.</p>
                    <p class="text-xs mt-0.5">${rollosEnReposo ? `${rollosEnReposo} rollo(s) siguen en reposo o sin tender.` : 'No hay rollos en bodega.'} <a class="font-bold underline" href="/admin/insumos/${encodeURIComponent(tela.idMaterial)}">Ir a la tela</a></p>
               </div>`}
            ${hayAlgo ? `
            <div data-sel="pestanas" role="tablist" aria-label="Estado de los rollos" class="flex flex-wrap gap-2 mb-3"></div>
            <div data-sel="colores" role="group" aria-label="Filtrar por color" class="flex flex-wrap items-center gap-1.5 mb-3"></div>
            <div data-panel="listos" role="tabpanel" class="${panel}"><ul class="${GRILLA}">${listos.map(tarjeta).join('')}</ul></div>
            <div data-panel="reposo" data-sel="reposo" role="tabpanel" class="${panel}">${listaReposo()}</div>
            <div data-panel="bloqueados" role="tabpanel" class="${panel}">
                <p class="text-xs text-slate-500 mb-2">Estos rollos ya reposaron pero no sirven para este trazo.</p>
                <ul class="${GRILLA}">${bloqueados.map(tarjeta).join('')}</ul>
            </div>
            <div data-sel="totales" class="sticky bottom-3 z-10 mt-4"></div>` : ''}`;
        pintarPestanas();
        pintarTotales();
        contenedor.querySelectorAll('[data-panel]').forEach(p => { p.scrollTop = scrolls[p.dataset.panel] || 0; });
    }

    // ── Eventos (delegados en el contenedor: la tabla se vuelve a pintar) ──
    contenedor.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.target.matches('[data-sel="escanear"]')) return;
        e.preventDefault();
        const codigo = e.target.value.trim().toUpperCase();
        e.target.value = '';
        if (!codigo) return;
        const rollo = sel.datos.rollos.find(r => r.codigo.toUpperCase() === codigo);
        const aviso = (texto, clase) => { sel.escaneo = { texto, clase }; };
        if (!rollo) aviso(`${codigo} no está entre los rollos listos para cortar de esta tela.`, 'text-rose-600');
        else if (!rollo.idAtributoColor) aviso(`${rollo.codigo} no tiene color: no se puede usar.`, 'text-rose-600');
        else if (rollo.anchoCorto) aviso(`${rollo.codigo} es más angosto que el trazo: no se puede usar.`, 'text-rose-600');
        else if (!rollo.sinMedir && rollo.capasMax < 1) aviso(`A ${rollo.codigo} no le cabe ni una capa del trazo.`, 'text-rose-600');
        else if (sel.rollos.has(rollo.idRollo)) aviso(`${rollo.codigo} ya estaba en el tendido.`, 'text-slate-500');
        else if (rollo.sinMedir) {
            sel.rollos.set(rollo.idRollo, capasMaxDe(rollo));
            aviso(`${rollo.codigo} agregado: escribe los metros que mide.`, 'text-amber-600');
        } else {
            sel.rollos.set(rollo.idRollo, rollo.capasMax);
            aviso(`${rollo.codigo} agregado con ${rollo.capasMax} capa(s).`, 'text-emerald-700');
        }
        if (rollo && sel.rollos.has(rollo.idRollo)) sel.pestana = 'listos';   // el escaneado se ve donde está
        if (rollo && !pasaFiltro(rollo)) sel.colores.clear();                  // aunque el filtro lo ocultara
        pintar();
        alCambiar();
        const porMedir = rollo?.sinMedir && sel.rollos.has(rollo.idRollo)
            ? contenedor.querySelector(`[data-rollo="${CSS.escape(rollo.idRollo)}"] [data-metros]`) : null;
        (porMedir && !porMedir.value ? porMedir : $('escanear')).focus();
    });

    // Cambiar de pestaña no vuelve a pintar las tarjetas (no se pierde lo que se escribe).
    contenedor.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pestana]');
        if (!b) return;
        sel.pestana = b.dataset.pestana;
        pintarPestanas();
    });

    // Filtrar por color, igual: solo oculta tarjetas.
    contenedor.addEventListener('click', (e) => {
        const b = e.target.closest('[data-filtro-color]');
        if (!b) return;
        const k = b.dataset.filtroColor;
        if (!k) sel.colores.clear();
        else if (sel.colores.has(k)) sel.colores.delete(k);
        else sel.colores.add(k);
        pintarPestanas();
    });

    // Separar / soltar (solo el detalle de un corte sin tela): lo hace quien llamó, con su ventana.
    contenedor.addEventListener('click', (e) => {
        if (separarAlCrear) {
            const b = e.target.closest('[data-apartar], [data-desapartar]');
            if (!b || b.disabled) return;
            if (b.dataset.apartar) b.dataset.apartar.split(',').forEach(c => sel.apartados.add(c));
            else sel.apartados.delete(b.dataset.desapartar);
            repintarReposo();
            alCambiar();
            return;
        }
        if (!separar) return;
        const b = e.target.closest('[data-separar], [data-soltar]');
        if (!b) return;
        if (b.dataset.separar) separar.alSeparar(b.dataset.separar.split(','));
        else separar.alSoltar([b.dataset.soltar]);
    });

    contenedor.addEventListener('change', (e) => {
        const fila = e.target.closest('[data-rollo]');
        if (!fila || !e.target.matches('[data-elegir]')) return;
        const rollo = sel.datos.rollos.find(r => r.idRollo === fila.dataset.rollo);
        if (e.target.checked) sel.rollos.set(rollo.idRollo, capasMaxDe(rollo));
        else { sel.rollos.delete(rollo.idRollo); sel.capasManual.delete(rollo.idRollo); }
        pintar();
        alCambiar();
    });

    // Las capas se escriben: solo se actualizan los totales, sin volver a pintar la tabla. El
    // valor se guarda tal cual (aunque esté mal) para marcarlo: corregirlo en silencio
    // escondería un error de digitación. Mismo rango que valida el servidor.
    contenedor.addEventListener('input', (e) => {
        if (!e.target.matches('[data-capas], [data-metros]')) return;
        const fila = e.target.closest('[data-rollo]');
        const rollo = sel.datos.rollos.find(r => r.idRollo === fila.dataset.rollo);
        const inpCapas = fila.querySelector('[data-capas]');
        if (e.target.matches('[data-metros]')) {
            // Al escribir los metros cambia lo que le cabe: las capas se ponen solas con todas las
            // que caben (2026-12-18). Si el operador ya escribió las suyas, solo se bajan cuando
            // pasan del nuevo máximo.
            const antes = sel.rollos.get(rollo.idRollo);
            // La coma va sola (misma regla que el portal del operador): "693" → "69,3".
            e.target.value = window.largoMientrasSeEscribe(e.target.value);
            sel.metros.set(rollo.idRollo, e.target.value);
            const max = capasMaxDe(rollo);
            fila.querySelector('[data-caben]').innerHTML = textoCaben(rollo);
            inpCapas.max = max ?? '';
            if (max >= 1 && (!sel.capasManual.has(rollo.idRollo) || !Number.isInteger(antes) || antes > max)) inpCapas.value = String(max);
            else if (max === null || max < 1) { inpCapas.value = ''; sel.capasManual.delete(rollo.idRollo); }
            fila.querySelector('[data-capas-ayuda]').textContent = ayudaCapas(rollo);
        }
        if (e.target.matches('[data-capas]')) sel.capasManual.add(rollo.idRollo);
        const n = inpCapas.value === '' ? null : Number(inpCapas.value);
        sel.rollos.set(rollo.idRollo, n);
        const invalido = !capasValidas(rollo, n);
        inpCapas.toggleAttribute('aria-invalid', invalido);
        inpCapas.classList.toggle('!border-rose-400', invalido);
        inpCapas.classList.toggle('!ring-rose-200', invalido);
        fila.querySelector('[data-capas-ayuda]').classList.toggle('hidden', !invalido);
        pintarTotales();
        alCambiar();
    });

    // ── Rollos en vivo ──
    let recargando = null;
    let otraVez = false;
    function recargar() {
        const d = sel.datos;
        if (!d) return;
        if (recargando) { otraVez = true; return; }
        const q = new URLSearchParams({ tela: d.tela.idMaterial, largo: d.trazo.largoCm, ancho: d.trazo.anchoCm, ...(d.corte ? { corte: d.corte } : {}) });
        recargando = fetch(`/admin/procesos/cortes/rollos?${q}`, { headers: { Accept: 'application/json' } })
            .then(r => (r.ok ? r.json() : null))
            .then(res => { if (res?.success && sel.datos === d) aplicar(res); })
            .catch(() => {})  // sin red: el próximo vencimiento o aviso lo vuelve a intentar
            .finally(() => { recargando = null; if (otraVez) { otraVez = false; recargar(); } });
    }
    function aplicar({ rollos, enReposo, rollosEnReposo, hayTela }) {
        const d = sel.datos;
        const firma = (x) => JSON.stringify([x.rollos, x.enReposo, x.rollosEnReposo, x.hayTela]);
        if (firma(d) === firma({ rollos, enReposo, rollosEnReposo, hayTela })) return;
        const antes = new Set(d.rollos.map(r => r.idRollo));
        const nuevos = rollos.filter(r => !antes.has(r.idRollo));
        nuevos.forEach(r => recienListos.add(r.idRollo));
        nuevos.filter(r => r.separado).forEach(r => sel.rollos.set(r.idRollo, capasMaxDe(r)));
        const ahora = new Set(rollos.map(r => r.idRollo));
        const perdidos = d.rollos.filter(r => !ahora.has(r.idRollo) && sel.rollos.has(r.idRollo));
        perdidos.forEach(r => { sel.rollos.delete(r.idRollo); sel.metros.delete(r.idRollo); sel.capasManual.delete(r.idRollo); });
        if (perdidos.length) {
            sel.escaneo = { texto: `${perdidos.map(r => r.codigo).join(', ')} ya no está${perdidos.length > 1 ? 'n' : ''} disponible${perdidos.length > 1 ? 's' : ''}: se quit${perdidos.length > 1 ? 'aron' : 'ó'} del tendido.`, clase: 'text-rose-600' };
        } else if (nuevos.length) {
            sel.escaneo = { texto: `${nuevos.map(r => r.codigo).join(', ')} ya ${nuevos.length > 1 ? 'están listos' : 'está listo'} para cortar.`, clase: 'text-emerald-700' };
        }
        Object.assign(d, { rollos, enReposo, rollosEnReposo, hayTela });
        // Un marcado para separar que ya no reposa (quedó listo) o ya no sirve, se quita y se avisa.
        const siguenSeparables = new Set(enReposo.filter(r => r.separable).map(r => r.codigo));
        const sueltos = [...sel.apartados].filter(c => !siguenSeparables.has(c));
        sueltos.forEach(c => sel.apartados.delete(c));
        if (sueltos.length) {
            sel.escaneo = { texto: `${sueltos.join(', ')} ya no ${sueltos.length > 1 ? 'están' : 'está'} en reposo: elígelo en la tabla si ya está listo.`, clase: 'text-amber-700' };
        }

        // Volver a pintar la tabla sin sacar al operador del campo que estaba escribiendo.
        const activo = document.activeElement;
        const fila = activo?.closest?.('[data-rollo]');
        const foco = fila && contenedor.contains(activo)
            ? { idRollo: fila.dataset.rollo, campo: activo.matches('[data-metros]') ? '[data-metros]' : activo.matches('[data-capas]') ? '[data-capas]' : null, inicio: activo.selectionStart, fin: activo.selectionEnd }
            : activo?.matches?.('[data-sel="escanear"]') ? { escaner: true } : null;
        pintar();
        alCambiar();
        if (foco?.escaner) $('escanear')?.focus();
        else if (foco?.campo) {
            const el = contenedor.querySelector(`[data-rollo="${CSS.escape(foco.idRollo)}"] ${foco.campo}`);
            if (el) { el.focus(); try { el.setSelectionRange(foco.inicio, foco.fin); } catch { /* type=number */ } }
        }
    }
    // Cada 15 s: el reloj de "Falta…" y, si algún reposo ya venció, la recarga.
    setInterval(() => {
        repintarReposo();
        if ((sel.datos?.enReposo || []).some(r => new Date(r.listoDesde) <= Date.now())) recargar();
    }, 15000);
    const sse = adminSSE();
    sse.on('rollos_corte', () => recargar());
    sse.connect();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) recargar(); });

    return {
        /** Datos nuevos (un trazo recién leído): borra lo elegido. */
        cargar(datos) {
            sel.datos = { ...datos };
            sel.rollos = new Map();
            sel.metros = new Map();
            sel.escaneo = null;
            sel.pestana = null;
            sel.colores.clear();
            sel.apartados.clear();
            recienListos.clear();
            // Los que el cortador separó para este corte (portal del operador) llegan elegidos.
            (datos.rollos || []).filter(r => r.separado).forEach(r => sel.rollos.set(r.idRollo, capasMaxDe(r)));
            pintar();
        },
        /** Vuelve a pedir los rollos (después de separar o soltar). */
        recargar,
        /** ¿Hay algún rollo listo que sirva para el trazo? (lo decide el servidor: rolloElegible) */
        hayTela: () => Boolean(sel.datos?.hayTela),
        elegidos,
        /** separarAlCrear: códigos en reposo marcados para apartar al guardar. */
        separados: () => [...sel.apartados],
        capasPorColor,
        /** Lo primero que falta en los rollos, o null. Mismo orden que valida el servidor. */
        pendiente() {
            const mal = conCapasMal();
            const sinMetros = mal.filter(r => r.sinMedir && metrosLeidos(r) === null);
            if (sinMetros.length) return `Escribe los metros que mide ${sinMetros.map(r => r.codigo).join(', ')}: entró sin medir.`;
            if (mal.length) return `Revisa las capas de ${mal.map(r => r.codigo).join(', ')}: entre 1 y lo que le cabe a cada rollo.`;
            if (!elegidos().length) return 'Elige al menos un rollo y sus capas.';
            return null;
        },
        /** Lo que viaja al servidor: solo ids, capas y los metros de un rollo sin medir. */
        paraServidor: () => elegidos().map(r => ({
            idRollo: r.idRollo, capas: r.capas,
            ...(r.sinMedir && { metros: window.leerDecimal(sel.metros.get(r.idRollo) || '') })
        }))
    };
}
