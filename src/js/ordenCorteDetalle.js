import { escaparHtml as esc } from './escaparHtml.js';
import { opcionesConfirmacion, cabeceraConfirmacion, activarVerificacionCodigo } from './modalConfirmacion.js';
import { campoCodigoEmpleado, codigoRequerido } from './codigoCajitas.js';
import { crearSelectorRollos } from './selectorRollosCorte.js';

// Detalle de una orden de corte (views/administrador/produccion/ordenCorteDetalle.pug):
// registrar el corte (la tela sale de los rollos; pide código de empleado con Insumos EDIT) y
// cancelar un borrador (con motivo), y elegirle la tela a un borrador que se guardó sin ella
// (2026-12-11, la misma tabla del corte nuevo: selectorRollosCorte.js). El servidor vuelve a revisar todo
// (controller/ordenCorteController.js, helpers/ordenesCorte.js).
(function () {
    const acciones = document.getElementById('corte-acciones');
    if (!acciones) return;
    const { idCorte, numero, capas, metros, tela } = acciones.dataset;
    const motivoMax = Number(acciones.dataset.motivoMax) || 500;
    const base = `/admin/procesos/cortes/${encodeURIComponent(idCorte)}`;
    const mts = Number(metros).toLocaleString('es-CO', { maximumFractionDigits: 2 });

    const enviar = async (accion, cuerpo) => {
        let r;
        try {
            r = await fetch(`${base}/${accion}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
        } catch {
            // Sin red, fetch lanza TypeError con el texto del navegador, en inglés.
            throw new Error('No hubo conexión con el servidor. Revisa la red e inténtalo otra vez.');
        }
        const d = await r.json().catch(() => ({}));
        if (d.logout) { window.location.href = '/'; return null; }
        if (!r.ok || !d.success) throw new Error(d.mensaje || 'No se pudo completar la acción.');
        return d;
    };

    /**
     * Ventana con código de empleado (el de la sesión) que manda `accion` con `cuerpo`.
     * La usan registrar el corte y separar/soltar rollos. @returns la respuesta, o null.
     */
    const conCodigo = async ({ variante, icono, badge, contexto, boton, validar, accion, cuerpo = {} }) => {
        const INPUT = 'corte-codigo-empleado';
        const ESTADO = 'corte-codigo-estado';
        const r = await Swal.fire(opcionesConfirmacion({
            variante,
            html: `
                <div class="gh-conf-html">
                    ${cabeceraConfirmacion({ icono, badge, contexto })}
                    <p class="gh-conf-campo-label">Código de empleado que autoriza</p>
                    ${campoCodigoEmpleado(INPUT, '1.75rem')}
                    <p class="gh-conf-estado" id="${ESTADO}"></p>
                </div>`,
            showCancelButton: true,
            confirmButtonText: boton,
            cancelButtonText: 'Volver',
            didOpen: () => {
                const confirmar = Swal.getConfirmButton();
                confirmar.disabled = true;
                activarVerificacionCodigo(INPUT, ESTADO, (emp) => { confirmar.disabled = !emp; }, {
                    urlValidar: (codigo) => `${validar}/${encodeURIComponent(codigo)}`
                });
            },
            preConfirm: async () => {
                const codigoEmpleado = codigoRequerido(INPUT, ESTADO);
                if (!codigoEmpleado) return false;
                try { return await enviar(accion, { ...cuerpo, codigoEmpleado }); }
                catch (e) { Swal.showValidationMessage(esc(e.message)); return false; }
            }
        }));
        return r.isConfirmed && r.value ? r.value : null;
    };
    const avisoHecho = (badge, mensaje, confirmButtonText = 'Listo') => Swal.fire(opcionesConfirmacion({
        variante: 'ingreso',
        html: `<div class="gh-conf-html">${cabeceraConfirmacion({ icono: 'fi-rr-check', badge, contexto: esc(mensaje) })}</div>`,
        confirmButtonText
    }));

    document.getElementById('btn-registrar-corte')?.addEventListener('click', async () => {
        const hecho = await conCodigo({
            variante: 'egreso',
            icono: 'fi-rr-scissors',
            badge: `Registrar el corte ${esc(numero)}`,
            contexto: `Salen ${esc(mts)} m de ${esc(tela)} (${esc(capas)} capas) de los rollos del tendido y sus piezas quedan listas para pasar a confección desde el tablero de Procesos. No se puede deshacer.`,
            boton: 'Registrar corte',
            validar: '/admin/insumos/empleado/validar',
            accion: 'registrar'
        });
        if (!hecho) return;
        await avisoHecho('Corte registrado', hecho.mensaje, 'Ver el corte');
        window.location.reload();
    });

    // ── Elegir los rollos de un corte guardado sin tela ──
    const zona = document.getElementById('elegir-rollos-corte');
    if (zona) {
        const boton = document.getElementById('btn-guardar-rollos');
        const falta = document.getElementById('falta-rollos');
        // Un corte que ya tiene rollos recibe más (2026-12-17): sin separar los que reposan.
        const agregando = zona.dataset.agregar === '1';
        const trazo = { largoCm: Number(zona.dataset.largo), anchoCm: Number(zona.dataset.ancho) };
        const tela = { idMaterial: zona.dataset.idTela, nombre: zona.dataset.tela };
        const pintarBoton = () => {
            const msg = selector.pendiente();
            boton.disabled = Boolean(msg);
            falta.textContent = msg || '';
        };
        // Separar rollos en reposo para este corte, o soltarlos (2026-12-11): mismas reglas que
        // el portal del operador. Después se recarga la página: la tarjeta "Rollos del tendido"
        // también los lista.
        const separarOSoltar = (separar) => async (codigos) => {
            const lista = codigos.join(', ');
            const uno = codigos.length === 1;
            const hecho = await conCodigo({
                variante: separar ? 'neutro' : 'egreso',
                icono: separar ? 'fi-rr-bookmark' : 'fi-rr-bookmark-slash',
                badge: separar ? `Separar para ${esc(numero)}` : `Soltar de ${esc(numero)}`,
                contexto: separar
                    ? `${esc(lista)} ${uno ? 'queda apartado' : 'quedan apartados'} para este corte: ninguna otra orden ${uno ? 'lo' : 'los'} puede usar y al terminar el reposo ${uno ? 'aparece elegido' : 'aparecen elegidos'} aquí.`
                    : `${esc(lista)} vuelve a quedar libre para cualquier orden.`,
                boton: separar ? (uno ? 'Separar rollo' : `Separar ${codigos.length} rollos`) : 'Soltar rollo',
                validar: '/admin/procesos/cortes/empleado/validar',
                accion: separar ? 'separar' : 'soltar',
                cuerpo: { rollos: codigos }
            });
            if (!hecho) return;
            await avisoHecho(separar ? (uno ? 'Rollo separado' : 'Rollos separados') : 'Rollo soltado', hecho.mensaje);
            window.location.reload();
        };
        const selector = crearSelectorRollos({
            contenedor: zona,
            capasMax: Number(zona.dataset.capasMax) || 500,
            titulo: `<h2 class="text-base font-bold text-slate-800 mb-1">${agregando ? 'Rollos que se suman' : 'Rollos y capas'}</h2>`,
            alCambiar: pintarBoton,
            ...(agregando ? {} : { separar: { alSeparar: separarOSoltar(true), alSoltar: separarOSoltar(false) } })
        });
        // Con el corte: los rollos que el cortador separó para él llegan ya elegidos.
        const corte = zona.dataset.idCorte;
        const q = new URLSearchParams({ tela: tela.idMaterial, largo: trazo.largoCm, ancho: trazo.anchoCm, corte });
        fetch(`/admin/procesos/cortes/rollos?${q}`, { headers: { Accept: 'application/json' } })
            .then(r => r.json().catch(() => ({})).then(d => ({ ok: r.ok, d })))
            .then(({ ok, d }) => {
                if (!ok || !d.success) throw new Error(d.mensaje || 'No se pudieron cargar los rollos.');
                selector.cargar({ corte, tela, trazo, rollos: d.rollos, enReposo: d.enReposo, rollosEnReposo: d.rollosEnReposo, hayTela: d.hayTela });
                pintarBoton();
            })
            .catch((e) => {
                zona.innerHTML = `<p class="text-sm font-semibold text-rose-600">${esc(e instanceof TypeError ? 'No hubo conexión con el servidor. Recarga la página.' : e.message)}</p>`;
            });

        boton.addEventListener('click', async () => {
            if (selector.pendiente()) return;
            const elegidos = selector.elegidos();
            const capasElegidas = elegidos.reduce((s, r) => s + r.capas, 0);
            const metrosTela = (capasElegidas * trazo.largoCm / 100).toLocaleString('es-CO', { maximumFractionDigits: 2 });
            const r = await Swal.fire(opcionesConfirmacion({
                variante: 'neutro',
                html: `<div class="gh-conf-html">${cabeceraConfirmacion({
                    icono: 'fi-rr-disk',
                    badge: agregando ? `Agregar rollos a ${esc(numero)}` : `Rollos de ${esc(numero)}`,
                    contexto: `${capasElegidas} capa(s) en ${elegidos.length} rollo(s)${agregando ? ' más' : ''}: ${esc(metrosTela)} m de ${esc(tela.nombre)}. La tela todavía no sale: sale cuando registres el corte.`
                })}</div>`,
                showCancelButton: true,
                confirmButtonText: agregando ? 'Agregar rollos' : 'Guardar rollos',
                cancelButtonText: 'Volver',
                showLoaderOnConfirm: true,
                preConfirm: async () => {
                    try { return await enviar('rollos', { rollos: selector.paraServidor() }); }
                    catch (e) { Swal.showValidationMessage(esc(e.message)); return false; }
                }
            }));
            if (r.isConfirmed && r.value) window.location.reload();
        });
    }

    document.getElementById('btn-cancelar-corte')?.addEventListener('click', async () => {
        const r = await Swal.fire(opcionesConfirmacion({
            variante: 'egreso',
            html: `<div class="gh-conf-html">${cabeceraConfirmacion({
                icono: 'fi-rr-ban',
                badge: `Cancelar ${esc(numero)}`,
                contexto: 'El corte no se hizo: no se movió tela. Queda cancelado con su motivo en la bitácora.'
            })}</div><textarea id="motivo-cancelar-corte" rows="3" maxlength="${motivoMax}" placeholder="Motivo de la cancelación" aria-label="Motivo de la cancelación" class="field-text resize-none mt-3"></textarea><p id="motivo-cancelar-contador" class="text-[11px] text-slate-400 text-right tabular-nums mt-1">0 / ${motivoMax}</p>`,
            showCancelButton: true,
            confirmButtonText: 'Cancelar corte',
            cancelButtonText: 'Volver',
            showLoaderOnConfirm: true,
            didOpen: () => {
                const campo = document.getElementById('motivo-cancelar-corte');
                campo.addEventListener('input', () => {
                    document.getElementById('motivo-cancelar-contador').textContent = `${campo.value.length} / ${motivoMax}`;
                });
                campo.focus();
            },
            preConfirm: async () => {
                const motivo = document.getElementById('motivo-cancelar-corte').value.trim();
                if (motivo.length < 3) { Swal.showValidationMessage('Escribe el motivo de la cancelación (al menos 3 caracteres).'); return false; }
                if (motivo.length > motivoMax) { Swal.showValidationMessage(`El motivo no puede pasar de ${motivoMax} caracteres.`); return false; }
                try { return await enviar('cancelar', { motivo }); }
                catch (e) { Swal.showValidationMessage(esc(e.message)); return false; }
            }
        }));
        if (r.isConfirmed) window.location.reload();
    });
})();
