import { escaparHtml as esc } from './escaparHtml.js';
import { activarFormularioInsumo } from './formularioInsumo.js';
import { crearModalColores } from './modalColores.js';
import { opcionesConfirmacion, cabeceraConfirmacion } from './modalConfirmacion.js';
import { pesos } from './pesos.js';

// Modal "Agregar insumo" de una orden de compra (también edita: mismo formulario, con los
// datos de la línea precargados). Lo usan la orden nueva (ordenCompra.js) y el detalle de
// una orden ya creada (ordenCompraDetalle.js): antes cada una tenía su copia de ~390 líneas
// —colores, sub-modal de colores con alta de color nuevo, características, validación— y
// solo se diferenciaban en dos cosas, que es lo que recibe esta función:
//
//   buscarLinea(uid)  → la línea que abre el lápiz de una fila (cada pantalla las guarda
//                       distinto: la nueva en un arreglo, el detalle separa existentes y nuevas).
//   lineasActuales()  → las líneas que ya tiene la orden, cada una con su `uid`. Con eso el
//                       modal reconoce un insumo + color que ya está y lo suma ahí (con la
//                       misma regla del servidor, claveLineaOrden en helpers/ordenesCompra.js).
//   alConfirmar({ filas, editandoUid, sumas }) → qué hacer con lo que salió del formulario.
//                       `filas` es una línea nueva por color elegido (o una sola, sin color),
//                       todas con el mismo insumo y características; `sumas` son las que ya
//                       estaban y crecen: [{ uid, cantidad, valorUnitario, valorTotal }];
//                       `editandoUid` es el uid de la línea que se está reemplazando, o null.
//
// Editar es, por dentro, quitar la línea original y agregar la(s) que salga(n) del
// formulario: si una edición pasa de un color a dos, la línea se parte en dos sin un caso
// especial aparte.

export const UNIDAD_ETIQUETA = { kg: 'kg', metro: 'm', rollo: 'rollos', unidad: 'uds', bolsa: 'bolsas', caja: 'cajas' };

// Lo que viaja al servidor de una línea (nueva orden o línea nueva de una cotización). Una
// sola copia: las dos pantallas la tenían escrita igual, y a las dos les faltaba la
// presentación elegida en la línea (`unidadCompra`), así que siempre se guardaba la del
// insumo. Nombre y código no viajan: el servidor los toma del catálogo (validarLineaOrden).
export const aPayloadLinea = (l) => ({
    idMaterial: l.idMaterial,
    cantidad: l.cantidad,
    unidadCompra: l.unidadCompra,
    valorUnitario: l.valorUnitario,
    idAtributoColor: l.idAtributoColor,
    caracteristicas: l.caracteristicas
});

// Mismo patrón que round2 de helpers/formatMoney.js.
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Precio de una línea que puede faltar (materia prima, lo pone el proveedor): el mismo texto
// que el servidor (PRECIO_POR_DEFINIR, helpers/formatMoney.js). Lo usan las dos pantallas de
// la orden; nunca se muestra $0.
const PRECIO_POR_DEFINIR = 'Por definir';
export const textoPrecio = (n, formato = pesos) => (n === null || n === undefined ? PRECIO_POR_DEFINIR : formato(n));

/** Muestra cuántas líneas tienen el precio por definir (views/components/notaPrecioPorDefinir.pug). */
/**
 * Las celdas de una línea en la tabla de insumos de la orden de compra: una sola copia para
 * la orden nueva (ordenCompra.js) y las líneas agregadas en el detalle (ordenCompraDetalle.js).
 * `numero` va en la primera celda (el detalle la renumera después); `nueva` agrega la marca "Nuevo".
 */
export const celdasLineaOrden = (l, { numero = '', nueva = false } = {}) => {
    const caracTexto = [
        l.colorNombre ? `Color: ${l.colorNombre}` : null,
        ...Object.entries(l.caracteristicas || {}).map(([k, v]) => `${k}: ${v}`)
    ].filter(Boolean).map(esc).join('<br>') || '<span class="text-slate-400">—</span>';
    const marcaNuevo = nueva
        ? '\n                    <span class="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-600 align-middle">Nuevo</span>'
        : '';
    return `
            <td class="py-3 pr-3 text-slate-400 tabular-nums">${numero}</td>
            <td class="py-3 pr-3">
                <p class="font-semibold text-slate-800">${esc(l.nombreMaterial)}${marcaNuevo}</p>
                <p class="text-xs text-slate-400">código ${esc(String(l.codigoMaterialDxf))}</p>
            </td>
            <td class="py-3 pr-3 text-center tabular-nums">${l.cantidad.toLocaleString('es-CO')} ${esc(UNIDAD_ETIQUETA[l.unidadCompra] || '')}</td>
            <td class="py-3 pr-3 text-xs text-slate-600 leading-relaxed">${caracTexto}</td>
            <td class="py-3 pr-3 text-right tabular-nums">${textoPrecio(l.valorUnitario)}</td>
            <td class="py-3 pr-3 text-right font-semibold tabular-nums">${textoPrecio(l.valorTotal)}</td>
            <td class="py-3 text-right">
                <div class="flex items-center justify-end gap-2.5">
                    <button type="button" data-editar-linea="${l.uid}" class="text-slate-300 hover:text-gh-primaryHover transition-colors cursor-pointer">
                        <i class="fi fi-rr-pencil"></i>
                    </button>
                    <button type="button" data-quitar-linea="${l.uid}" class="text-slate-300 hover:text-rose-500 transition-colors cursor-pointer">
                        <i class="fi fi-rr-trash"></i>
                    </button>
                </div>
            </td>`;
};

export const pintarSinPrecio = (n) => {
    const nota = document.getElementById('resumen-sin-precio');
    if (!nota) return;
    nota.hidden = !n;
    const num = document.getElementById('resumen-sin-precio-n');
    if (num) num.textContent = String(n);
};

/** Total de una línea: null si el precio falta. */
const totalLinea = (cantidad, valorUnitario) => (valorUnitario === null ? null : round2(cantidad * valorUnitario));

// Qué hace que dos líneas sean "lo mismo": insumo, color, presentación y características.
// La misma regla que claveLineaOrden (helpers/ordenesCompra.js), que la revisa en el servidor.
const claveLinea = (l) => JSON.stringify([
    String(l.idMaterial),
    l.idAtributoColor ? String(l.idAtributoColor) : null,
    l.unidadCompra || null,
    Object.entries(l.caracteristicas || {}).sort(([a], [b]) => a.localeCompare(b))
]);

// El insumo + color ya está en la orden con otro precio: ¿con cuál quedan todos? null = volver.
async function precioAlSumar({ nombre, cantidadAntes, cantidadSuma, unidad, precioAntes, precioNuevo }) {
    const total = cantidadAntes + cantidadSuma;
    const r = await Swal.fire(opcionesConfirmacion({
        variante: 'neutro',
        html: `
            <div class="gh-conf-html">
                ${cabeceraConfirmacion({ icono: 'fi-rr-layer-plus', badge: 'Ya está en la orden', contexto: esc(nombre) })}
                <div class="px-7 pt-1 pb-5 text-sm text-slate-600 leading-relaxed">
                    <p>Se suma a la misma línea: <strong class="text-slate-800 tabular-nums">${cantidadAntes.toLocaleString('es-CO')} + ${cantidadSuma.toLocaleString('es-CO')} = ${total.toLocaleString('es-CO')} ${esc(unidad)}</strong>.</p>
                    <p class="mt-2">Tenía un valor unitario de <strong class="tabular-nums">${pesos(precioAntes)}</strong> y escribiste <strong class="tabular-nums">${pesos(precioNuevo)}</strong>. ¿Cuál queda para las ${total.toLocaleString('es-CO')}?</p>
                </div>
            </div>`,
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: `Usar ${pesos(precioNuevo)}`,
        denyButtonText: `Dejar ${pesos(precioAntes)}`,
        cancelButtonText: 'Volver',
        customClass: { denyButton: 'gh-conf-btn gh-conf-cancelar' }
    }));
    if (r.isConfirmed) return precioNuevo;
    if (r.isDenied) return precioAntes;
    return null;
}

export function iniciarModalLineaInsumo({ tabla, buscarLinea, lineasActuales = () => [], alConfirmar }) {
    const modal = document.getElementById('modal-agregar-insumo');
    if (!modal) return;
    const tituloModal    = document.getElementById('modal-agregar-insumo-titulo');
    const subtituloModal = document.getElementById('modal-agregar-insumo-subtitulo');
    const btnConfirmarLi = document.getElementById('btn-confirmar-li');
    const abrir  = () => { modal.classList.remove('hidden'); modal.classList.add('flex'); };
    const cerrar = () => { modal.classList.add('hidden'); modal.classList.remove('flex'); };
    document.getElementById('btn-agregar-insumo')?.addEventListener('click', abrir);
    document.getElementById('modal-agregar-insumo-cerrar')?.addEventListener('click', cerrar);
    modal.addEventListener('click', (e) => { if (e.target === modal) cerrar(); });

    // uid de la línea que se está editando, o null cuando el modal agrega una nueva.
    // limpiarModal() lo vuelve a null siempre (se llama tanto al abrir "Agregar insumo" como
    // al dar "Limpiar"), así que abrirParaEditar lo pisa después de limpiar, no antes.
    let editandoUid = null;

    const selMaterial = document.getElementById('li-material');
    // Buscable como departamento/municipio (window.enhanceSelectBuscable, helpers.js): el
    // <select> real sigue mandando el idMaterial tal cual, esto solo agrega un input de
    // texto + lista filtrable encima.
    // Cada opción con la foto del material (o el ícono de su tipo). Si la vista dibujó el modal
    // "Nuevo insumo" (components/modalNuevoInsumo.pug, solo con permiso Insumos CREATE), la
    // lista termina con "Crear insumo «…»" para el que no existe.
    const modalAlta = document.getElementById('modal-nuevo-insumo');
    const abrirAltaInsumo = (termino) => {
        document.getElementById('btn-limpiar-insumo')?.click();   // formulario en blanco
        const nombre = document.getElementById('nombre');
        if (nombre) { nombre.value = termino; nombre.dispatchEvent(new Event('input')); }
        modalAlta.classList.remove('hidden');
        modalAlta.classList.add('flex');
        nombre?.focus();
    };
    const materialBuscable = window.enhanceSelectBuscable?.(selMaterial, {
        placeholder: 'Escribe o elige un insumo',
        conImagen: true,
        accion: modalAlta && {
            etiqueta: (t) => t ? `Crear insumo «${t}»` : 'Crear un insumo nuevo',
            alElegir: abrirAltaInsumo
        }
    }) || { refresh() {} };

    if (modalAlta) {
        const cerrarAlta = () => { modalAlta.classList.add('hidden'); modalAlta.classList.remove('flex'); };
        document.getElementById('modal-nuevo-insumo-cerrar')?.addEventListener('click', cerrarAlta);
        modalAlta.addEventListener('click', (e) => { if (e.target === modalAlta) cerrarAlta(); });

        // Mismo formulario, validación y endpoint que el catálogo (src/js/insumos.js). Al
        // guardar, el material entra a la lista y queda elegido en la línea.
        activarFormularioInsumo({
            formId: 'form-insumo',
            urlGuardar: '/admin/insumos',
            badgeConfirmacion: 'Nuevo material',
            confirmarTexto: 'Guardar insumo',
            badgeExito: 'Material guardado',
            alGuardar: ({ material: m }) => {
                const op = new Option(`${m.nombre} · código ${m.codigoMaterial}`, m.idMaterial);
                // Los mismos data-* que pinta el servidor (components/modalInsumoOrden.pug): sin
                // `consumo`, la ventana de recepción tomaba "unidad" y preguntaba cuántas
                // unidades trae un metro.
                Object.assign(op.dataset, { unidad: m.unidadCompra || '', consumo: m.unidadConsumo || 'unidad', nombre: m.nombre, codigo: m.codigoMaterial, imagen: m.imagenUrl || m.icono });
                if (m.precioOpcional) op.dataset.precioOpcional = '';
                if (!m.imagenUrl) op.dataset.sinFoto = '';
                // En su lugar alfabético, como llega la lista del servidor.
                const siguiente = [...selMaterial.options].find(o => o.value && o.dataset.nombre.localeCompare(m.nombre, 'es') > 0);
                selMaterial.add(op, siguiente || null);
                selMaterial.value = m.idMaterial;
                selMaterial.dispatchEvent(new Event('change'));
                materialBuscable.refresh();
                cerrarAlta();
            }
        });
    }

    const inpCantidad = document.getElementById('li-cantidad');
    const inpValor    = document.getElementById('li-valorUnitario');
    const sufijoUnidad = document.getElementById('li-unidad-suffix');
    const contCaracteristicas = document.getElementById('li-caracteristicas');
    const seccionSimple   = document.getElementById('li-cantidad-valor-simple');
    const seccionPorColor = document.getElementById('li-cantidad-valor-por-color');
    const contFilasColor  = document.getElementById('li-filas-por-color');
    const errorPorColor   = document.getElementById('error-li-por-color');
    const contChips  = document.getElementById('li-colores-chips');
    const chipVacio  = document.getElementById('li-colores-vacio');

    // Formato de miles mientras se escribe (window.initMoneyInput, helpers.js) — igual que
    // cualquier campo de precio del panel. Cantidad también, aunque no sea dinero: es lo que
    // se pidió, y simplifica no tener dos comportamientos de input distintos en el mismo
    // formulario.
    window.initMoneyInput?.(inpCantidad);
    window.initMoneyInput?.(inpValor);

    // Presentación de la línea (kg, bolsa…): arranca en la del insumo y se puede cambiar.
    // Todo sufijo de unidad del modal la sigue (`data-sufijo-unidad` en las filas por color).
    const selPresentacion = document.getElementById('li-presentacion');
    const presentacionActual = () => selPresentacion?.value || selMaterial.selectedOptions[0]?.dataset.unidad || '';
    const pintarSufijos = () => {
        const u = UNIDAD_ETIQUETA[presentacionActual()] || '';
        sufijoUnidad.textContent = u;
        modal.querySelectorAll('[data-sufijo-unidad]').forEach(el => { el.textContent = u; });
    };
    // Un insumo que se pide por color (data-requiere-color, lo decide el servidor) no deja
    // escribir cantidad ni valor hasta elegir el color.
    const avisoColor = document.getElementById('li-aviso-color');
    const errorColor = document.getElementById('error-li-color');
    const requiereColor = () => selMaterial.selectedOptions[0]?.dataset.requiereColor !== undefined;
    const pintarBloqueoColor = () => {
        const bloqueado = requiereColor() && coloresElegidos.length === 0;
        [inpCantidad, inpValor].forEach(inp => {
            inp.disabled = bloqueado;
            inp.classList.toggle('opacity-50', bloqueado);
            inp.classList.toggle('cursor-not-allowed', bloqueado);
        });
        avisoColor?.classList.toggle('hidden', !bloqueado);
        avisoColor?.classList.toggle('flex', bloqueado);
        if (!bloqueado) { errorColor?.classList.add('hidden'); }
    };

    // Materia prima: el valor unitario es opcional (data-precio-opcional lo pone el servidor
    // con seDeclaraEnPortal; el servidor revalida). Vacío = lo pone el proveedor.
    const labelValor = document.getElementById('li-valorUnitario-label');
    const ayudaValor = document.getElementById('li-valor-ayuda');
    const precioOpcional = () => selMaterial.selectedOptions[0]?.dataset.precioOpcional !== undefined;
    const PLACEHOLDER_OPCIONAL = 'Lo pone el proveedor';
    const pintarValorOpcional = () => {
        const opcional = precioOpcional();
        labelValor?.classList.toggle('label-required', !opcional);
        ayudaValor?.classList.toggle('hidden', !opcional);
        inpValor.placeholder = opcional ? PLACEHOLDER_OPCIONAL : '0';
        contFilasColor.querySelectorAll('[data-val]').forEach(i => { i.placeholder = opcional ? PLACEHOLDER_OPCIONAL : 'Valor unitario'; });
    };
    /** Valor escrito: número > 0, null si quedó vacío y el precio es opcional, o undefined si no sirve. */
    const leerValor = (inp) => {
        const crudo = inp.value.replace(/[^0-9]/g, '');
        if (!crudo) return precioOpcional() ? null : undefined;
        const n = parseInt(crudo, 10);
        return n > 0 ? n : undefined;
    };

    selMaterial.addEventListener('change', () => {
        if (selPresentacion) selPresentacion.value = selMaterial.selectedOptions[0]?.dataset.unidad || '';
        pintarSufijos();
        pintarBloqueoColor();
        pintarValorOpcional();
    });
    selPresentacion?.addEventListener('change', pintarSufijos);

    // ── Colores elegidos para este insumo (0, 1 o varios) ───────────────────────────────
    let coloresElegidos = []; // [{ idAtributo, valor, codigo1 }]

    const renderChipsColores = () => {
        contChips.querySelectorAll('[data-chip-color]').forEach(c => c.remove());
        chipVacio.classList.toggle('hidden', coloresElegidos.length > 0);
        coloresElegidos.forEach(c => {
            const chip = document.createElement('span');
            chip.dataset.chipColor = c.idAtributo;
            chip.className = 'inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full bg-slate-100 text-xs font-semibold text-slate-700';
            chip.innerHTML = `
                <span class="w-3 h-3 rounded-full border border-black/10 flex-shrink-0" style="background-color:${c.codigo1 || '#ccc'}"></span>
                ${esc(c.valor)}
                <button type="button" class="text-slate-400 hover:text-rose-500 ml-0.5 cursor-pointer" data-quitar-color="${c.idAtributo}">
                    <i class="fi fi-rr-cross-small text-[10px]"></i>
                </button>`;
            contChips.appendChild(chip);
        });
    };
    const quitarColor = (idAtributo) => {
        coloresElegidos = coloresElegidos.filter(c => String(c.idAtributo) !== String(idAtributo));
        renderChipsColores();
        renderSeccionCantidadValor();
    };
    contChips.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-quitar-color]');
        if (btn) quitarColor(btn.dataset.quitarColor);
    });

    // Una fila de cantidad/valor por color — solo cuando hay 2 o más elegidos.
    const construirFilaColor = (color) => {
        const unidad = UNIDAD_ETIQUETA[presentacionActual()] || '';
        const fila = document.createElement('div');
        fila.className = 'flex items-center gap-3';
        fila.dataset.filaColor = color.idAtributo;
        fila.dataset.nombreColor = color.valor;
        fila.innerHTML = `
            <span class="w-4 h-4 rounded-full border border-black/10 flex-shrink-0" style="background-color:${color.codigo1 || '#ccc'}"></span>
            <span class="text-xs font-semibold text-slate-700 w-20 flex-shrink-0 truncate">${esc(color.valor)}</span>
            <div class="relative flex-1">
                <input type="text" inputmode="numeric" autocomplete="off" placeholder="Cantidad" class="field-text text-sm" data-cant>
                <span class="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400" data-sufijo-unidad>${esc(unidad)}</span>
            </div>
            <div class="relative flex-1">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">$</span>
                <input type="text" inputmode="numeric" autocomplete="off" placeholder="${precioOpcional() ? PLACEHOLDER_OPCIONAL : 'Valor unitario'}" class="field-text text-sm pl-6" data-val>
            </div>
            <button type="button" data-quitar-fila-color="${esc(String(color.idAtributo))}" title="Quitar ${esc(color.valor)}" aria-label="Quitar ${esc(color.valor)}"
                    class="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition-colors cursor-pointer">
                <i class="fi fi-rr-trash text-xs"></i>
            </button>`;
        window.initMoneyInput?.(fila.querySelector('[data-cant]'));
        window.initMoneyInput?.(fila.querySelector('[data-val]'));
        return fila;
    };
    contFilasColor.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-quitar-fila-color]');
        if (btn) quitarColor(btn.dataset.quitarFilaColor);
    });

    // Lo escrito se conserva al agregar o quitar colores: cada fila guarda lo suyo, y al pasar
    // de un color a varios (o al revés) la cantidad y el valor viajan entre los dos bloques.
    const renderSeccionCantidadValor = () => {
        const escrito = new Map();
        contFilasColor.querySelectorAll('[data-fila-color]').forEach(f => escrito.set(f.dataset.filaColor, {
            cant: f.querySelector('[data-cant]').value, val: f.querySelector('[data-val]').value
        }));
        const veniaSimple = seccionPorColor.classList.contains('hidden');

        if (coloresElegidos.length >= 2) {
            if (veniaSimple && coloresElegidos[0] && (inpCantidad.value || inpValor.value)) {
                escrito.set(String(coloresElegidos[0].idAtributo), { cant: inpCantidad.value, val: inpValor.value });
            }
            seccionSimple.classList.add('hidden');
            seccionPorColor.classList.remove('hidden');
            seccionPorColor.classList.add('flex');
            contFilasColor.innerHTML = '';
            coloresElegidos.forEach(c => {
                const fila = construirFilaColor(c);
                const previo = escrito.get(String(c.idAtributo));
                if (previo) { fila.querySelector('[data-cant]').value = previo.cant; fila.querySelector('[data-val]').value = previo.val; }
                contFilasColor.appendChild(fila);
            });
        } else {
            const queda = coloresElegidos[0] && escrito.get(String(coloresElegidos[0].idAtributo));
            if (!veniaSimple && queda) { inpCantidad.value = queda.cant; inpValor.value = queda.val; }
            contFilasColor.innerHTML = '';
            seccionPorColor.classList.add('hidden');
            seccionPorColor.classList.remove('flex');
            seccionSimple.classList.remove('hidden');
        }
        pintarBloqueoColor();
    };

    // Lee cada fila de #li-filas-por-color; null si alguna cantidad/valor no es válido (y
    // pinta el borde en rojo de la fila que falló, para que se vea cuál es).
    const leerFilasPorColor = () => {
        const filas = [];
        let ok = true;
        contFilasColor.querySelectorAll('[data-fila-color]').forEach(fila => {
            const inpCant = fila.querySelector('[data-cant]');
            const inpVal  = fila.querySelector('[data-val]');
            const cantidad = parseInt(inpCant.value.replace(/[^0-9]/g, ''), 10);
            const valorUnitario = leerValor(inpVal);
            const cantidadOk = Number.isFinite(cantidad) && cantidad > 0;
            const valorOk = valorUnitario !== undefined;
            inpCant.classList.toggle('field-text-error', !cantidadOk);
            inpVal.classList.toggle('field-text-error', !valorOk);
            if (!cantidadOk || !valorOk) ok = false;
            filas.push({ idAtributoColor: fila.dataset.filaColor, colorNombre: fila.dataset.nombreColor, cantidad, valorUnitario });
        });
        return ok ? filas : null;
    };

    // ── Sub-modal "Elegir colores" ──────────────────────────────────────────────────────
    // El componente compartido de colores (views/components/modalColores.pug), con alta de
    // un color simple nuevo. `coloresElegidos` guarda { idAtributo, valor, codigo1 } como antes.
    const selectorColores = crearModalColores('modal-colores-insumo', (_ids, colores) => {
        coloresElegidos = colores.map(c => ({ idAtributo: String(c.idAtributo), valor: c.valor, codigo1: c.codigo1 }));
        renderChipsColores();
        renderSeccionCantidadValor();
    });
    document.getElementById('li-btn-elegir-colores')?.addEventListener('click', () => {
        selectorColores.abrir(coloresElegidos.map(c => c.idAtributo));
    });

    // ── Otras características (libre, compartidas por todos los colores de este insumo) ──
    const filaCaracteristica = (etiqueta = '', valor = '') => {
        const fila = document.createElement('div');
        fila.className = 'flex items-center gap-2';
        fila.innerHTML = `
            <input type="text" placeholder="Ej. Composición" value="${esc(etiqueta)}" class="field-text text-sm flex-1" data-carac-etiqueta>
            <input type="text" placeholder="Ej. 92% poliéster, 8% elastano" value="${esc(valor)}" class="field-text text-sm flex-1" data-carac-valor>
            <button type="button" class="text-slate-300 hover:text-rose-500 transition-colors cursor-pointer flex-shrink-0" data-quitar-carac>
                <i class="fi fi-rr-cross-small"></i>
            </button>`;
        fila.querySelector('[data-quitar-carac]').addEventListener('click', () => fila.remove());
        contCaracteristicas.appendChild(fila);
    };
    document.getElementById('li-agregar-caracteristica')?.addEventListener('click', () => filaCaracteristica());

    const leerCaracteristicas = () => {
        const obj = {};
        contCaracteristicas.querySelectorAll(':scope > div').forEach(fila => {
            const k = fila.querySelector('[data-carac-etiqueta]').value.trim();
            const v = fila.querySelector('[data-carac-valor]').value.trim();
            if (k && v) obj[k] = v;
        });
        return obj;
    };

    const pintarErrorLi = (campo, mensaje) => {
        const el = document.getElementById(`error-li-${campo}`);
        if (el) { el.textContent = mensaje || ''; el.classList.toggle('hidden', !mensaje); }
        document.getElementById(`li-${campo}`)?.classList.toggle('field-text-error', Boolean(mensaje));
    };

    const limpiarModal = () => {
        editandoUid = null;
        if (tituloModal) tituloModal.textContent = 'Agregar insumo';
        if (subtituloModal) subtituloModal.textContent = 'Se agrega a la orden al confirmar.';
        if (btnConfirmarLi) btnConfirmarLi.textContent = 'Agregar a la orden';
        selMaterial.value = '';
        materialBuscable.refresh();
        if (selPresentacion) selPresentacion.value = '';
        inpCantidad.value = '';
        inpValor.value = '';
        sufijoUnidad.textContent = '';
        contCaracteristicas.innerHTML = '';
        coloresElegidos = [];
        renderChipsColores();
        renderSeccionCantidadValor();
        ['material', 'cantidad', 'valorUnitario'].forEach(c => pintarErrorLi(c, ''));
        errorPorColor.classList.add('hidden');
        errorColor?.classList.add('hidden');
        pintarBloqueoColor();
        pintarValorOpcional();
    };
    document.getElementById('btn-limpiar-li')?.addEventListener('click', limpiarModal);
    document.getElementById('btn-agregar-insumo')?.addEventListener('click', limpiarModal);

    // Lápiz de una fila: mismo modal precargado con la línea. El color se busca en el modal
    // de colores (selectorColores.color) para recuperar su hex, que la línea guardada no trae. El uid viene
    // siempre del dataset del botón, nunca del objeto: en el detalle una línea existente se
    // identifica por `idDetalleOrdenCompra` y una nueva por `uid`.
    const abrirParaEditar = (l, uid) => {
        limpiarModal();
        editandoUid = uid;
        if (tituloModal) tituloModal.textContent = 'Editar insumo';
        if (subtituloModal) subtituloModal.textContent = 'Los cambios reemplazan la línea actual.';
        if (btnConfirmarLi) btnConfirmarLi.textContent = 'Guardar cambios';

        selMaterial.value = l.idMaterial;
        materialBuscable.refresh();
        selMaterial.dispatchEvent(new Event('change'));
        // La presentación que se eligió en esa línea, no la del insumo hoy.
        if (selPresentacion && l.unidadCompra) { selPresentacion.value = l.unidadCompra; pintarSufijos(); }

        if (l.idAtributoColor) {
            const c = selectorColores.color(l.idAtributoColor);
            coloresElegidos = [c
                ? { idAtributo: l.idAtributoColor, valor: c.valor, codigo1: c.codigo1 }
                : { idAtributo: l.idAtributoColor, valor: l.colorNombre, codigo1: null }];
            renderChipsColores();
            renderSeccionCantidadValor();
        }

        inpCantidad.value = l.cantidad.toLocaleString('es-CO');
        inpValor.value = l.valorUnitario === null || l.valorUnitario === undefined ? '' : l.valorUnitario.toLocaleString('es-CO');

        const entradas = Object.entries(l.caracteristicas || {});
        if (entradas.length) {
            contCaracteristicas.innerHTML = '';
            entradas.forEach(([k, v]) => filaCaracteristica(k, v));
        }

        abrir();
    };
    tabla.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-editar-linea]');
        if (!btn) return;
        const uid = Number(btn.dataset.editarLinea);
        const l = buscarLinea(uid);
        if (l) abrirParaEditar(l, uid);
    });

    btnConfirmarLi?.addEventListener('click', async () => {
        const op = selMaterial.selectedOptions[0];
        let huboError = false;
        if (!selMaterial.value) { pintarErrorLi('material', 'Elige un insumo.'); huboError = true; } else pintarErrorLi('material', '');
        if (selMaterial.value && requiereColor() && !coloresElegidos.length) {
            if (errorColor) { errorColor.textContent = 'Elige el color de este insumo.'; errorColor.classList.remove('hidden'); }
            return;
        }

        // Una línea por color elegido (o una sola, sin color, si no se eligió ninguno) —
        // todas comparten insumo y características, cada una con su propia cantidad/valor.
        const porColor = [];

        if (coloresElegidos.length >= 2) {
            const filas = leerFilasPorColor();
            if (!filas) {
                errorPorColor.textContent = 'Revisa la cantidad y el valor de cada color.';
                errorPorColor.classList.remove('hidden');
                huboError = true;
            } else {
                errorPorColor.classList.add('hidden');
                porColor.push(...filas);
            }
        } else {
            const cantidad = parseInt(inpCantidad.value.replace(/[^0-9]/g, ''), 10);
            const valorUnitario = leerValor(inpValor);
            if (!Number.isFinite(cantidad) || cantidad <= 0) { pintarErrorLi('cantidad', 'Escribe una cantidad mayor a 0.'); huboError = true; } else pintarErrorLi('cantidad', '');
            if (valorUnitario === undefined) { pintarErrorLi('valorUnitario', 'Escribe un valor mayor a 0.'); huboError = true; } else pintarErrorLi('valorUnitario', '');
            if (!huboError) {
                const unico = coloresElegidos[0] || null;
                porColor.push({ cantidad, valorUnitario, idAtributoColor: unico?.idAtributo || null, colorNombre: unico?.valor || null });
            }
        }

        if (huboError || !selMaterial.value) return;

        const caracteristicas = leerCaracteristicas();
        const unidadCompra = presentacionActual() || null;
        const filas = porColor.map(l => ({
            idMaterial: selMaterial.value,
            nombreMaterial: op.dataset.nombre,
            codigoMaterialDxf: op.dataset.codigo,
            cantidad: l.cantidad,
            unidadCompra,
            valorUnitario: l.valorUnitario,
            valorTotal: totalLinea(l.cantidad, l.valorUnitario),
            idAtributoColor: l.idAtributoColor,
            colorNombre: l.colorNombre,
            caracteristicas
        }));

        // Un insumo + color que ya está en la orden no se repite: se suma a esa línea. Si el
        // precio es otro, se pregunta con cuál quedan; "Volver" deja el formulario como estaba.
        const yaEstan = new Map(lineasActuales()
            .filter(l => l.uid !== editandoUid)
            .map(l => [claveLinea(l), l]));
        const nuevas = [];
        const sumas = [];
        for (const f of filas) {
            const existente = yaEstan.get(claveLinea(f));
            if (!existente) { nuevas.push(f); continue; }
            const cantidad = existente.cantidad + f.cantidad;
            // Si una de las dos no tiene precio, queda el que sí lo tiene (sin preguntar).
            let valorUnitario = existente.valorUnitario ?? f.valorUnitario;
            if (f.valorUnitario !== null && existente.valorUnitario !== null && existente.valorUnitario !== undefined
                && f.valorUnitario !== existente.valorUnitario) {
                valorUnitario = await precioAlSumar({
                    nombre: `${f.nombreMaterial}${f.colorNombre ? ` · ${f.colorNombre}` : ''}`,
                    cantidadAntes: existente.cantidad, cantidadSuma: f.cantidad,
                    unidad: UNIDAD_ETIQUETA[f.unidadCompra] || '',
                    precioAntes: existente.valorUnitario, precioNuevo: f.valorUnitario
                });
                if (valorUnitario === null) return;
            }
            sumas.push({ uid: existente.uid, cantidad, valorUnitario, valorTotal: totalLinea(cantidad, valorUnitario ?? null) });
        }

        // La fila original se saca de la tabla acá; cada pantalla saca la línea de su
        // propio estado en alConfirmar.
        if (editandoUid !== null) tabla.querySelector(`tr[data-uid="${editandoUid}"]`)?.remove();
        alConfirmar({ filas: nuevas, editandoUid, sumas });
        cerrar();
    });
}
