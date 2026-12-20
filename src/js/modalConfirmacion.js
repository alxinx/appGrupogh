import { pintarCodigo, LARGO as LARGO_CODIGO } from './codigoCajitas.js';
import { escaparHtml as esc } from './escaparHtml.js';
// Ventana de confirmación del proyecto — la hoja de estilos vive en
// views/components/modalConfirmacion.pug y hay que incluirla en la vista que la use.
//
// Acá está lo que hasta ahora cada pantalla volvía a escribir a mano: los seis nombres de
// clase que SweetAlert2 necesita para que la ventana tome esa forma, la animación de
// entrada, y la verificación en vivo del código de empleado. Estaban copiados en
// adminClienteCredito, adminClientes, storeEgresos y storeClienteDetalle; un nombre de clase
// mal tipeado no rompe nada visible al escribirlo, simplemente deja esa ventana con el
// aspecto por defecto de la librería.

const CONFIRMACION_BASE = {
    buttonsStyling: false,
    // Cancelar a la izquierda, la acción al final: el mismo orden que la fila de botones
    // del panel (views/components/accionesAdmin.pug).
    reverseButtons: true,
    width: '32rem',
    customClass: {
        popup:         'gh-conf-popup',
        htmlContainer: 'gh-conf-html-container',
        actions:       'gh-conf-acciones',
        confirmButton: 'gh-conf-btn gh-conf-confirmar',
        cancelButton:  'gh-conf-btn gh-conf-cancelar',
        denyButton:    'gh-conf-btn gh-conf-cancelar'
    },
    showClass: { popup: 'gh-conf-entra', backdrop: 'swal2-backdrop-show' }
};

/**
 * Opciones de Swal.fire con la ventana ya vestida.
 *
 * @param variante  sufijo de la clase de color: 'ingreso' | 'egreso' | 'neutro' | 'traslado' | 'pack'
 * @param resto     cualquier opción de SweetAlert2 (html, didOpen, preConfirm, textos…)
 */
export const opcionesConfirmacion = ({ variante = 'neutro', ...resto } = {}) => ({
    ...CONFIRMACION_BASE,
    ...resto,
    customClass: {
        ...CONFIRMACION_BASE.customClass,
        popup: `gh-conf-popup gh-conf--${variante}`,
        ...(resto.customClass || {})
    }
});

/**
 * Cabecera tintada: el distintivo con el tipo de movimiento, el monto en grande si lo hay,
 * y una línea de contexto. El color lo pone la variante, no el llamador — para eso están
 * las clases.
 *
 * `idMonto` sirve para una ventana que actualiza el monto mientras se escribe (un
 * formulario dentro de la ventana, como el egreso olvidado del cuadre).
 */
export const cabeceraConfirmacion = ({ icono, badge, monto = null, idMonto = null, contexto }) => `
    <div class="gh-conf-cabecera">
        <span class="gh-conf-badge">${icono ? `<i class="fi ${icono}"></i>` : ''}${badge}</span>
        ${monto !== null ? `<p class="gh-conf-monto"${idMonto ? ` id="${idMonto}"` : ''}>${monto}</p>` : ''}
        ${contexto ? `<p class="gh-conf-cuenta">${contexto}</p>` : ''}
    </div>`;

/**
 * Fila de la lista del cuerpo: cuadro de ícono + título + subtítulo, y a la derecha lo que
 * el llamador quiera (un monto, un conteo). Es la fila de los métodos de pago del abono,
 * que es lo que le da su aspecto a esta ventana.
 */
// Aviso de un solo botón ("Entendido") con la misma cabecera que las confirmaciones.
// `contexto` es texto plano: se escapa acá. Estaba copiado en formularioInsumo y ordenCompra.
export const avisoConfirmacion = ({ variante, icono, badge, contexto = '' }) => Swal.fire({
    ...opcionesConfirmacion({ variante, html: `<div class="gh-conf-html">${cabeceraConfirmacion({ icono, badge, contexto: esc(contexto) })}</div>` }),
    showCancelButton: false,
    confirmButtonText: 'Entendido'
});

/**
 * Interruptor (switch) del panel, rosa de marca al prenderse. `atributos` va tal cual en el
 * <input type="checkbox"> (id, data-*, checked, disabled): quien lo llama escapa lo suyo. Va
 * dentro de un <label> para que todo el renglón lo prenda.
 */
export const interruptorHtml = (atributos = '') => `
            <span class="relative inline-flex items-center flex-shrink-0">
                <input type="checkbox" class="sr-only peer" ${atributos}>
                <span class="w-9 h-5 bg-slate-200 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-gh-primary peer-focus-visible:ring-2 peer-focus-visible:ring-gh-primary peer-focus-visible:ring-offset-2 peer-disabled:opacity-60"></span>
            </span>`;

export const filaConfirmacion = ({ icono, fondo, color, titulo, sub, derecha = '' }) => `
    <div class="gh-conf-item">
        <div class="gh-conf-item-icono" style="background:${fondo};color:${color};">
            <i class="fi ${icono}"></i>
        </div>
        <div class="gh-conf-item-texto">
            <p class="gh-conf-item-titulo">${titulo}</p>
            ${sub ? `<p class="gh-conf-item-sub">${sub}</p>` : ''}
        </div>
        ${derecha ? `<span class="gh-conf-item-derecha">${derecha}</span>` : ''}
    </div>`;

/**
 * Verificación en vivo del código de empleado dentro de la ventana: escribe el nombre del
 * responsable debajo del campo apenas el código es válido, y avisa el motivo cuando no.
 *
 * Solo confirma o invalida el código — habilitar el botón es decisión del que llama, porque
 * casi siempre hace falta algo más (un monto, una selección). `onVerificado` recibe el
 * empleado o `null` en cada tecla.
 *
 * El permiso fino de la acción NO se comprueba acá: eso lo hace el endpoint al recibir el
 * POST. Esto es comodidad para el cajero, no el control.
 *
 * `consultar(codigo)` reemplaza la consulta por defecto cuando la pantalla valida contra
 * otro endpoint; devuelve el JSON con `success`, `mensaje`, `nombre` e `idEmpleado`.
 * Una respuesta con `logout` (sesión cerrada tras 5 fallos) lleva al inicio.
 */
export function activarVerificacionCodigo(inputId, estadoId, onVerificado, { accion = null, urlValidar = null, consultar = null } = {}) {
    const input = document.getElementById(inputId);
    const estado = document.getElementById(estadoId);
    if (!input || !estado) return;

    const setEstado = (tipo, texto) => {
        estado.style.color = tipo === 'ok' ? '#10b981' : tipo === 'error' ? '#f43f5e' : '#94a3b8';
        estado.textContent = texto;
        pintarCodigo(input, tipo === 'info' ? null : tipo);
    };

    let timer = null;
    input.addEventListener('input', () => {
        onVerificado(null);
        clearTimeout(timer);
        const codigo = input.value.trim();
        if (!codigo) { setEstado('info', ''); return; }
        // Solo se consulta el código completo: cada consulta errada cuenta para el bloqueo
        // de 5 intentos, y uno a medio escribir no es un intento.
        if (codigo.length < LARGO_CODIGO) {
            const faltan = LARGO_CODIGO - codigo.length;
            setEstado('info', `Falta${faltan === 1 ? '' : 'n'} ${faltan} dígito${faltan === 1 ? '' : 's'}`);
            return;
        }
        setEstado('info', 'Verificando código...');
        timer = setTimeout(async () => {
            try {
                // `urlValidar` para el panel admin, que valida contra su propio endpoint
                // (validarCodigoConPermiso: código de la sesión + el permiso de la acción).
                let data;
                if (consultar) data = await consultar(codigo);
                else {
                    const url = urlValidar ? urlValidar(codigo) : `/store/json/personal/validar/${encodeURIComponent(codigo)}`;
                    const r = await fetch(accion && !urlValidar ? `${url}?accion=${encodeURIComponent(accion)}` : url);
                    data = await r.json();
                }
                if (data.logout) { window.location.href = '/'; return; }
                if (!data.success) { setEstado('error', data.mensaje || 'Código inválido.'); return; }
                setEstado('ok', `✓ ${data.nombre || 'Empleado verificado'}`);
                onVerificado({ idEmpleado: data.idEmpleado ?? null, nombre: data.nombre, codigoEmpleado: codigo.toUpperCase() });
            } catch (_) {
                setEstado('error', 'No se pudo verificar el código.');
            }
        }, 400);
    });
}
