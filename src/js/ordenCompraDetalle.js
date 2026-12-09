import { opcionesConfirmacion, cabeceraConfirmacion, activarVerificacionCodigo } from './modalConfirmacion.js';
import { campoCodigoEmpleado, codigoRequerido } from './codigoCajitas.js';
import { escaparHtml as esc } from './escaparHtml.js';
import { initFechaInput } from './fechaInput.js';
import { iniciarModalLineaInsumo, UNIDAD_ETIQUETA, aPayloadLinea, textoPrecio, pintarSinPrecio } from './modalLineaInsumo.js';
import { pedirRecepcion, avisoRecepcion } from './recepcionOrden.js';

// Detalle/edición de UNA orden de compra o cotización ya creada
// (admin/insumos/compra/:idOrdenCompra, controller/ordenesCompraController.js). Estado,
// notas y fecha estimada de entrega siempre se pueden cambiar; agregar/quitar insumos solo
// cuando el servidor marcó `data-permite-lineas="1"` (helpers/ordenesCompra.js
// permiteEditarLineasOrden) — el botón "Agregar insumo" ni siquiera se pinta si no, pero el
// servidor es la garantía real (CLAUDE.md §12), esto solo evita que el navegador construya
// un payload que de todas formas se iba a ignorar.

const form = document.getElementById('form-orden-detalle');
if (form) {
    const ID_ORDEN = form.dataset.idOrden;
    const PERMITE_LINEAS = form.dataset.permiteLineas === '1';
    // La orden está abierta en el portal del proveedor: lo que se guarde le llega en vivo.
    const EN_PORTAL = form.dataset.enPortal === '1';
    const FECHA_ORDEN = form.dataset.fechaOrden; // 'YYYY-MM-DD', de solo lectura en esta pantalla
    const PORCENTAJE_IVA = Number(form.dataset.porcentajeIva) || 0;

    const money = (n) => `$ ${Math.round(n).toLocaleString('es-CO')}`;
    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

    // Al abrir una ventana que pide código de empleado: el botón arranca apagado y se prende
    // cuando el código es válido para esta orden. Lo usan guardar, convertir y recibir.
    const abrirConCodigoEmpleado = (codigoId, estadoId) => {
        const boton = Swal.getConfirmButton();
        boton.disabled = true;
        activarVerificacionCodigo(codigoId, estadoId, (emp) => { boton.disabled = !emp; }, {
            urlValidar: (codigo) => `/admin/insumos/compra/${ID_ORDEN}/empleado/validar/${encodeURIComponent(codigo)}`
        });
        document.getElementById(codigoId)?.focus();
    };

    // ── Fecha estimada de entrega (Flatpickr) ───────────────────────────────────────────
    // La fecha de la orden es fija (ya pasó, es de solo lectura) — acá solo hay una fecha
    // que mover, así que no hace falta el aviso de "se limpió sola" de ordenCompra.js: el
    // minDate nunca cambia después de cargada la página.
    const fpEntrega = initFechaInput(document.getElementById('fechaEntregaEstimada'), {
        minDate: FECHA_ORDEN || new Date()
    });

    const validarFechas = () => {
        const entregaTxt = document.getElementById('fechaEntregaEstimada').value;
        const errEl = document.getElementById('error-fechaEntregaEstimada');
        const invalido = Boolean(entregaTxt && FECHA_ORDEN && entregaTxt < FECHA_ORDEN);
        if (errEl) {
            errEl.textContent = invalido ? 'La entrega no puede ser antes de la fecha de la orden.' : '';
            errEl.classList.toggle('hidden', !invalido);
        }
        fpEntrega?.altInput?.classList.toggle('field-text-error', invalido);
        return !invalido;
    };

    // ── Líneas (insumos) ────────────────────────────────────────────────────────────────
    const tabla = document.getElementById('tabla-lineas-orden');
    const filaVacia = document.getElementById('sin-lineas-orden');
    // uid negativo para una línea nueva todavía no guardada: nunca choca con un
    // idDetalleOrdenCompra real (siempre positivo, autoincrement).
    let proximoUidNueva = -1;

    // Base de las líneas que YA existían al cargar la página — valorTotal sale del
    // data-attribute que pintó el servidor (ordenCompraDetalle.pug), no se vuelve a leer
    // el texto formateado de la celda.
    const lineasExistentesBase = Array.from(tabla.querySelectorAll('tr[data-origen="existente"]')).map(tr => ({
        idDetalleOrdenCompra: Number(tr.dataset.uid),
        // Sin precio (materia prima por definir) el servidor no pinta data-valor-total: suma 0.
        valorTotal: Number(tr.dataset.valorTotal) || 0,
        sinPrecio: tr.dataset.sinPrecio !== undefined,
        rollos: Number(tr.dataset.rollos) || 0
    }));
    let idsLineasEliminar = [];

    // Datos completos de esas mismas líneas (insumo, color, características) para poder
    // precargar el modal al editar una — vienen de un <script type="application/json">, no
    // de una asignación `window.x = …`, así que nada de su contenido corre como JS.
    const elDatosLineas = document.getElementById('datos-lineas-orden');
    const mapaLineasExistentes = new Map(
        (elDatosLineas ? JSON.parse(elDatosLineas.textContent) : []).map(l => [l.idDetalleOrdenCompra, l])
    );
    let lineasNuevas = []; // { uid, idMaterial, nombreMaterial, codigoMaterialDxf, cantidad, unidadCompra, valorUnitario, valorTotal, idAtributoColor, colorNombre, caracteristicas }

    const renumerar = () => Array.from(tabla.querySelectorAll('tr[data-origen]')).forEach((tr, i) => { tr.children[0].textContent = i + 1; });

    const recalcularResumen = () => {
        const subtotalExistente = lineasExistentesBase
            .filter(l => !idsLineasEliminar.includes(l.idDetalleOrdenCompra))
            .reduce((acc, l) => acc + l.valorTotal, 0);
        const subtotalNuevas = lineasNuevas.reduce((acc, l) => acc + (l.valorTotal ?? 0), 0);
        pintarSinPrecio(lineasExistentesBase.filter(l => l.sinPrecio && !idsLineasEliminar.includes(l.idDetalleOrdenCompra)).length
            + lineasNuevas.filter(l => l.valorUnitario === null).length);
        const subtotal = round2(subtotalExistente + subtotalNuevas);
        const valorIva = PORCENTAJE_IVA > 0 ? round2(subtotal * (PORCENTAJE_IVA / 100)) : 0;
        const total = round2(subtotal + valorIva);
        const totalItems = tabla.querySelectorAll('tr[data-origen]').length;
        // Rollos pedidos: las líneas que se compran por rollo (las demás van en kg o metros).
        const rollos = lineasExistentesBase
            .filter(l => !idsLineasEliminar.includes(l.idDetalleOrdenCompra))
            .reduce((acc, l) => acc + l.rollos, 0)
            + lineasNuevas.reduce((acc, l) => acc + (l.unidadCompra === 'rollo' ? Number(l.cantidad) || 0 : 0), 0);

        document.getElementById('resumen-items').textContent = totalItems.toLocaleString('es-CO');
        const elRollos = document.getElementById('resumen-rollos');
        if (elRollos) {
            elRollos.textContent = rollos ? `(${rollos.toLocaleString('es-CO')} ${rollos === 1 ? 'rollo' : 'rollos'})` : '';
        }
        document.getElementById('resumen-subtotal').textContent = money(subtotal);
        const elIva = document.getElementById('resumen-iva');
        if (elIva) elIva.textContent = PORCENTAJE_IVA > 0 ? money(valorIva) : 'Incluido';
        document.getElementById('resumen-total').textContent = money(total);
    };

    const renderFilaNueva = (l) => {
        const caracTexto = [
            l.colorNombre ? `Color: ${l.colorNombre}` : null,
            ...Object.entries(l.caracteristicas || {}).map(([k, v]) => `${k}: ${v}`)
        ].filter(Boolean).map(esc).join('<br>') || '<span class="text-slate-400">—</span>';

        const tr = document.createElement('tr');
        tr.className = 'border-b border-slate-100';
        tr.dataset.uid = l.uid;
        tr.dataset.origen = 'nueva';
        tr.dataset.valorTotal = l.valorTotal ?? '';
        tr.innerHTML = `
            <td class="py-3 pr-3 text-slate-400 tabular-nums"></td>
            <td class="py-3 pr-3">
                <p class="font-semibold text-slate-800">${esc(l.nombreMaterial)}
                    <span class="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-600 align-middle">Nuevo</span></p>
                <p class="text-xs text-slate-400">código ${esc(String(l.codigoMaterialDxf))}</p>
            </td>
            <td class="py-3 pr-3 text-center tabular-nums">${l.cantidad.toLocaleString('es-CO')} ${esc(UNIDAD_ETIQUETA[l.unidadCompra] || '')}</td>
            <td class="py-3 pr-3 text-xs text-slate-600 leading-relaxed">${caracTexto}</td>
            <td class="py-3 pr-3 text-right tabular-nums">${textoPrecio(l.valorUnitario, money)}</td>
            <td class="py-3 pr-3 text-right font-semibold tabular-nums">${textoPrecio(l.valorTotal, money)}</td>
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
        tabla.appendChild(tr);
    };

    if (PERMITE_LINEAS) {
        tabla.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-quitar-linea]');
            if (!btn) return;
            const uid = Number(btn.dataset.quitarLinea);
            const tr = btn.closest('tr');
            if (tr.dataset.origen === 'existente') {
                idsLineasEliminar.push(uid);
            } else {
                lineasNuevas = lineasNuevas.filter(l => l.uid !== uid);
            }
            tr.remove();
            renumerar();
            if (!tabla.querySelector('tr[data-origen]')) filaVacia.classList.remove('hidden');
            recalcularResumen();
        });
    }

    // ── Modal "Agregar insumo" (solo si permiteEditarLineas; también edita) ─────────────
    // src/js/modalLineaInsumo.js. Editar una línea que ya existía en la base la marca en
    // idsLineasEliminar; una nueva de esta sesión simplemente se saca de lineasNuevas.
    if (PERMITE_LINEAS) iniciarModalLineaInsumo({
        tabla,
        buscarLinea: (uid) => (uid > 0 ? mapaLineasExistentes.get(uid) : lineasNuevas.find(x => x.uid === uid)),
        // Las que la orden conserva: las guardadas que no se quitaron y las nuevas de esta sesión.
        lineasActuales: () => [
            ...[...mapaLineasExistentes.values()]
                .filter(l => !idsLineasEliminar.includes(l.idDetalleOrdenCompra))
                .map(l => ({ ...l, uid: l.idDetalleOrdenCompra })),
            ...lineasNuevas
        ],
        alConfirmar: ({ filas, editandoUid, sumas }) => {
            if (editandoUid !== null) {
                if (editandoUid > 0) idsLineasEliminar.push(editandoUid);
                else lineasNuevas = lineasNuevas.filter(x => x.uid !== editandoUid);
            }
            // Un insumo + color que ya estaba crece en vez de repetirse. Una nueva se cambia en
            // su lugar; una guardada se reemplaza por una nueva con la suma (el servidor ya sabe
            // quitar una línea y agregar otra en la misma edición).
            sumas.forEach(({ uid, ...cambio }) => {
                tabla.querySelector(`tr[data-uid="${uid}"]`)?.remove();
                if (uid > 0) {
                    idsLineasEliminar.push(uid);
                    const { idDetalleOrdenCompra, cantidadRecibida, ...base } = mapaLineasExistentes.get(uid);
                    filas.push({ ...base, ...cambio });
                } else {
                    const linea = lineasNuevas.find(x => x.uid === uid);
                    lineasNuevas = lineasNuevas.filter(x => x.uid !== uid);
                    filas.push({ ...linea, ...cambio });
                }
            });
            filas.forEach(f => {
                const nueva = { ...f, uid: proximoUidNueva-- };
                lineasNuevas.push(nueva);
                filaVacia.classList.add('hidden');
                renderFilaNueva(nueva);
            });
            renumerar();
            recalcularResumen();
        }
    });

    // ── Guardar cambios (código de empleado imperativo, mismo candado que crear la orden) ──
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();

        let ok = true;
        if (!validarFechas()) ok = false;
        if (PERMITE_LINEAS && !tabla.querySelector('tr[data-origen]')) {
            Swal.fire({ icon: 'warning', title: 'La orden no puede quedar sin insumos', text: 'Agrega al menos uno antes de guardar.', confirmButtonColor: '#E24C95' });
            ok = false;
        }
        if (!ok) return;

        // El estado no se elige en esta pantalla: avanza con sus propios pasos (el proveedor
        // confirma en el portal, "Recibir y verificar"). Al guardar se conserva el que tiene.
        const estado = form.dataset.estadoLeido;
        const notas = document.getElementById('notas').value.trim() || null;
        const fechaEntregaEstimada = document.getElementById('fechaEntregaEstimada').value || null;
        const payloadLineasNuevas = lineasNuevas.map(aPayloadLinea);

        // Telas que se quitan y de las que el proveedor ya registró rollos en su borrador: si
        // la misma tela (insumo, color, presentación) sigue en la orden, sus rollos pasan a
        // ella; si no, se descartan. Lo decide el servidor (reubicarRollosBorrador); acá se avisa.
        const claveTela = (l) => `${l.idMaterial}|${l.idAtributoColor ?? ''}|${l.unidadCompra ?? ''}`;
        const quedan = new Set([
            ...[...mapaLineasExistentes.values()].filter(l => !idsLineasEliminar.includes(l.idDetalleOrdenCompra)),
            ...lineasNuevas
        ].map(claveTela));
        const seDescartan = idsLineasEliminar
            .map(id => mapaLineasExistentes.get(id))
            .filter(l => l?.rollosBorrador && !quedan.has(claveTela(l)));
        const cambianLineas = idsLineasEliminar.length > 0 || lineasNuevas.length > 0;

        const CODIGO_ID = 'oc-codigo-empleado';
        const ESTADO_ID = 'oc-codigo-estado';
        const { isConfirmed } = await Swal.fire(opcionesConfirmacion({
            variante: 'neutro',
            html: `
                <div class="gh-conf-html">
                    ${cabeceraConfirmacion({ icono: 'fi-rr-file-signature', badge: 'Confirmar cambios', contexto: document.getElementById('resumen-total').textContent })}
                    <div class="px-7 pt-1 pb-5">
                        ${seDescartan.length ? `<div class="gh-conf-aviso gh-conf-aviso--alerta" style="margin:0 0 .75rem"><i class="fi fi-rr-exclamation"></i>
                            <span>El proveedor ya registró rollos de ${seDescartan.map(l => `<strong>${esc(l.nombreMaterial)}${l.colorNombre ? ` ${esc(l.colorNombre)}` : ''}</strong> (${l.rollosBorrador})`).join(', ')}. Al quitar esa tela se descartan.</span></div>` : ''}
                        ${EN_PORTAL && cambianLineas ? `<div class="gh-conf-aviso" style="margin:0 0 .75rem"><i class="fi fi-rr-signal-stream"></i>
                            <span>El proveedor tiene esta orden en su portal: verá el cambio al instante, con un aviso.</span></div>` : ''}
                        <div class="gh-conf-aviso" style="margin:0"><i class="fi fi-rr-info"></i>
                            <span>Los cambios quedan registrados a nombre del empleado que los autoriza.</span></div>
                    </div>
                    <p class="gh-conf-campo-label">Código de empleado que autoriza</p>
                    ${campoCodigoEmpleado(CODIGO_ID, '1.75rem')}
                    <p class="gh-conf-estado" id="${ESTADO_ID}"></p>
                </div>`,
            showCancelButton: true,
            confirmButtonText: 'Guardar cambios',
            cancelButtonText: 'Volver',
            focusCancel: false,
            reverseButtons: true,
            didOpen: () => abrirConCodigoEmpleado(CODIGO_ID, ESTADO_ID),
            preConfirm: async () => {
                const codigoEmpleado = codigoRequerido(CODIGO_ID, ESTADO_ID);
                if (!codigoEmpleado) return false;
                const boton = Swal.getConfirmButton();
                boton.disabled = true;
                boton.textContent = 'Guardando…';
                try {
                    const r = await fetch(`/admin/insumos/compra/${ID_ORDEN}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json'},
                        body: JSON.stringify({ estado, estadoLeido: form.dataset.estadoLeido, notas, fechaEntregaEstimada, lineasNuevas: payloadLineasNuevas, idsLineasEliminar, codigoEmpleado })
                    });
                    const d = await r.json().catch(() => ({}));
                    if (d.logout) { window.location.href = '/'; return false; }
                    if (!r.ok || !d.success) throw new Error(d.mensaje || 'No se pudo guardar.');
                    return d;
                } catch (e) {
                    boton.disabled = false;
                    boton.textContent = 'Guardar cambios';
                    Swal.showValidationMessage(e.message);
                    return false;
                }
            }
        }));
        if (!isConfirmed) return;

        await Swal.fire({
            ...opcionesConfirmacion({ variante: 'ingreso', html: `<div class="gh-conf-html">${cabeceraConfirmacion({ icono: 'fi-rr-check', badge: 'Cambios guardados', contexto: '' })}</div>` }),
            showCancelButton: false,
            confirmButtonText: 'Entendido'
        });
        window.location.reload();
    });

    // ── Convertir a orden de compra (acción propia, con su propio código de empleado) ────
    // Convertir SOLO cambia `tipo` (ver convertirACompra en el controlador) — un insumo
    // agregado/editado/quitado en esta misma visita que todavía no se mandó con "Guardar
    // cambios" vive nada más en el navegador y se perdería en silencio al recargar después
    // de convertir. Por eso se bloquea acá si hay algo pendiente, en vez de dejar que
    // desaparezca sin aviso.
    document.getElementById('btn-convertir-compra')?.addEventListener('click', async () => {
        if (lineasNuevas.length || idsLineasEliminar.length) {
            await Swal.fire({
                icon: 'warning',
                title: 'Hay cambios en los insumos sin guardar',
                text: 'Guarda los cambios antes de convertir — si conviertes ahora, lo que agregaste o quitaste en esta visita se pierde.',
                confirmButtonColor: '#E24C95'
            });
            return;
        }

        const CODIGO_ID = 'oc-convertir-codigo';
        const ESTADO_ID = 'oc-convertir-estado';
        const { isConfirmed } = await Swal.fire(opcionesConfirmacion({
            variante: 'neutro',
            html: `
                <div class="gh-conf-html">
                    ${cabeceraConfirmacion({ icono: 'fi-rr-exchange', badge: 'Convertir a orden de compra', contexto: '' })}
                    <div class="px-7 pt-1 pb-5">
                        <div class="gh-conf-aviso"><i class="fi fi-rr-info"></i>
                            <span>Deja de ser una cotización: ya no se pueden agregar ni quitar insumos. No se puede deshacer.</span></div>
                    </div>
                    <p class="gh-conf-campo-label">Código de empleado que autoriza</p>
                    ${campoCodigoEmpleado(CODIGO_ID, '1.75rem')}
                    <p class="gh-conf-estado" id="${ESTADO_ID}"></p>
                </div>`,
            showCancelButton: true,
            confirmButtonText: 'Convertir',
            cancelButtonText: 'Cancelar',
            focusCancel: false,
            reverseButtons: true,
            didOpen: () => abrirConCodigoEmpleado(CODIGO_ID, ESTADO_ID),
            preConfirm: async () => {
                const codigoEmpleado = codigoRequerido(CODIGO_ID, ESTADO_ID);
                if (!codigoEmpleado) return false;
                const boton = Swal.getConfirmButton();
                boton.disabled = true;
                boton.textContent = 'Convirtiendo…';
                try {
                    const r = await fetch(`/admin/insumos/compra/${ID_ORDEN}/convertir`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json'},
                        body: JSON.stringify({ codigoEmpleado })
                    });
                    const d = await r.json().catch(() => ({}));
                    if (d.logout) { window.location.href = '/'; return false; }
                    if (!r.ok || !d.success) throw new Error(d.mensaje || 'No se pudo convertir.');
                    return d;
                } catch (e) {
                    boton.disabled = false;
                    boton.textContent = 'Convertir';
                    Swal.showValidationMessage(e.message);
                    return false;
                }
            }
        }));
        if (!isConfirmed) return;

        await Swal.fire({
            ...opcionesConfirmacion({ variante: 'ingreso', html: `<div class="gh-conf-html">${cabeceraConfirmacion({ icono: 'fi-rr-check', badge: 'Convertida a orden de compra', contexto: '' })}</div>` }),
            showCancelButton: false,
            confirmButtonText: 'Entendido'
        });
        window.location.reload();
    });

    // ── Recibir orden = entrada al inventario de insumos ────────────────────────────────
    // Acumulativa (ordenesCompraController.js recibirOrden): cada vez se dice cuánto llega
    // AHORA. La ventana es compartida con la creación de una orden (src/js/recepcionOrden.js).
    (function () {
        const elDatos = document.getElementById('datos-lineas-recibir');
        if (!elDatos) return;
        const lineasRecibir = JSON.parse(elDatos.textContent).map(l => ({ ...l, clave: l.idDetalleOrdenCompra }));

        document.getElementById('btn-recibir-orden')?.addEventListener('click', async () => {
            const recepcion = await pedirRecepcion(lineasRecibir);
            if (!recepcion) return;
            const payloadLineas = recepcion.map(r => ({ idDetalleOrdenCompra: r.clave, cantidadLlega: r.cantidadLlega, contenido: r.contenido, rollos: r.rollos, devueltos: r.devueltos, valorUnitario: r.valorUnitario }));
            // Rollos que se devuelven al proveedor (le llega un correo con el porqué).
            const nDevueltos = recepcion.reduce((t, r) => t + (r.devueltos?.length || 0), 0);

            const CODIGO_ID = 'oc-recibir-codigo';
            const ESTADO_ID = 'oc-recibir-estado';
            const { isConfirmed, value } = await Swal.fire(opcionesConfirmacion({
                variante: 'neutro',
                html: `
                    <div class="gh-conf-html">
                        ${cabeceraConfirmacion({ icono: 'fi-rr-box-check', badge: 'Confirmar recepción', contexto: '' })}
                        <div class="px-7 pt-1 pb-5">
                            ${nDevueltos ? `<div class="gh-conf-aviso gh-conf-aviso--alerta mb-2"><i class="fi fi-rr-undo"></i>
                                <span>Se ${nDevueltos === 1 ? 'devuelve 1 rollo' : `devuelven ${nDevueltos} rollos`} al proveedor: le llega un correo con el motivo y puede reemplazarlo${nDevueltos === 1 ? '' : 's'} por otro${nDevueltos === 1 ? '' : 's'} del mismo color.</span></div>` : ''}
                            <div class="gh-conf-aviso"><i class="fi fi-rr-info"></i>
                                <span>Queda registrado a nombre del empleado que lo autoriza.</span></div>
                        </div>
                        <p class="gh-conf-campo-label">Código de empleado que autoriza</p>
                        ${campoCodigoEmpleado(CODIGO_ID, '1.75rem')}
                        <p class="gh-conf-estado" id="${ESTADO_ID}"></p>
                    </div>`,
                showCancelButton: true,
                confirmButtonText: 'Confirmar recepción',
                cancelButtonText: 'Cancelar',
                focusCancel: false,
                reverseButtons: true,
                didOpen: () => abrirConCodigoEmpleado(CODIGO_ID, ESTADO_ID),
                preConfirm: async () => {
                    const codigoEmpleado = codigoRequerido(CODIGO_ID, ESTADO_ID);
                    if (!codigoEmpleado) return false;
                    const boton = Swal.getConfirmButton();
                    boton.disabled = true;
                    boton.textContent = 'Registrando…';
                    try {
                        const r = await fetch(`/admin/insumos/compra/${ID_ORDEN}/recibir`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json'},
                            body: JSON.stringify({ lineas: payloadLineas, codigoEmpleado })
                        });
                        const d = await r.json().catch(() => ({}));
                        if (d.logout) { window.location.href = '/'; return false; }
                        if (!r.ok || !d.success) throw new Error(d.mensaje || 'No se pudo registrar la recepción.');
                        return d;
                    } catch (e) {
                        boton.disabled = false;
                        boton.textContent = 'Confirmar recepción';
                        Swal.showValidationMessage(e.message);
                        return false;
                    }
                }
            }));
            if (!isConfirmed) return;

            await avisoRecepcion({ badge: value?.rollos?.length || !value?.devueltos ? 'Recepción registrada' : 'Devolución registrada', contexto: value?.devueltos ? value.mensaje : '', rollos: value?.rollos || [] });
            window.location.reload();
        });
    })();
}

// Conciliación con el despacho declarado: cada tela abre y cierra su lista de rollos (con la
// etiqueta de cada uno para imprimir). Funciona aunque la orden no tenga formulario editable.
document.getElementById('card-conciliacion')?.addEventListener('click', (ev) => {
    const boton = ev.target.closest('[data-desglose]');
    if (!boton) return;
    const fila = document.getElementById(`desglose-${boton.dataset.desglose}`);
    if (!fila) return;
    const abierto = fila.classList.toggle('hidden') === false;
    boton.setAttribute('aria-expanded', String(abierto));
    boton.querySelector('[data-texto]').textContent = abierto ? 'Ocultar' : 'Ver rollos';
    boton.querySelector('i')?.classList.toggle('rotate-180', abierto);
});

// Notas: cuántos caracteres quedan (el máximo lo pone el maxlength del campo; el servidor
// lo revalida igual).
(function () {
    const notas = document.getElementById('notas');
    const contador = document.getElementById('notas-contador');
    if (!notas || !contador) return;
    const max = Number(notas.maxLength) || 1000;
    const pintar = () => {
        const n = notas.value.length;
        contador.textContent = `${n.toLocaleString('es-CO')} / ${max.toLocaleString('es-CO')}`;
        contador.classList.toggle('text-amber-600', n > max * 0.9);
    };
    notas.addEventListener('input', pintar);
    pintar();
})();

// ── "Imprimir etiquetas": desplegable con Lista en PDF / Código en Excel ────────────────
// Es un <details> (abre y cierra solo, con teclado incluido); acá solo se cierra al tocar
// afuera, al elegir una opción o con Escape, y se deja uno abierto a la vez.
(function () {
    const menus = () => document.querySelectorAll('details[data-menu-etiquetas]');
    if (!menus().length) return;
    const cerrar = (excepto) => menus().forEach(m => { if (m !== excepto) m.open = false; });
    document.addEventListener('click', (e) => {
        const menu = e.target.closest('details[data-menu-etiquetas]');
        if (menu && e.target.closest('a')) { menu.open = false; return; }
        cerrar(menu);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrar(null); });
})();
