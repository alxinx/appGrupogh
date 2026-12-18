// Punto de venta · la ventana "Finalizar venta": abrir y cerrar, cliente y productos,
// crédito en tienda, vendedor y el envío de la factura.

import { cristalBloqueo } from '../cristalBloqueo.js';
import { pintarCodigo } from '../codigoCajitas.js';
import { imprimirPdf } from '../imprimirPdf.js';
import { IVA_PERCENT, alCambiarCuadre, bloqueadoPorCuadre, cajaEnCuadre, cart, fmt, getPrecioItem, packsEnOrden, pagoWebActivo, pedidoWebActivo, totalPacks, vaciarOrden } from './orden.js';
import { CLIENTE_GENERICO, inputIdCliente, marcarVentaOF, resetCliente, ventaOF } from './clienteVenta.js';
import { actualizarResumenPagos, añadirRowCredito, añadirRowEntidad, añadirRowTarjeta, calcularCredito, calcularRestante, calcularTarjeta, calcularTransferencia, cargarEntidades, entidadesActivas, entidadesActivasCredito, entidadesActivasTarjeta, fmtMoney, leerMonto, quitarRowCredito, quitarRowEntidad, quitarRowTarjeta, resetearPagos, togglePago } from './pagosVenta.js';
import { bloquearSiSinCaja } from './bloqueoFacturacion.js';
import { inputCodigo, limpiarBusqueda } from './buscador.js';

const modalFV     = document.getElementById('modal-finalizar-venta');
const btnAbrir    = document.getElementById('btn-procesar-factura');
const btnCerrar   = document.getElementById('btn-cerrar-finalizar-venta');

export let empleadoActual   = null; // { idEmpleado, nombre } o null si no validado
let empleadoTimer    = null;

// Incluye los packs: es el número contra el que se validan los pagos, así que si
// los dejara afuera el cajero cobraría de menos y `procesarFactura` rechazaría la
// venta por descuadre entre pagos y total.
export const calcularSubtotal = () =>
    [...cart.values()].reduce((s, i) => s + getPrecioItem(i) * i.cantidad, 0) + totalPacks();

// ── Crédito en Tienda: cupo disponible + validación asíncrona ────────────
//
// El monto que se escriba acá nunca puede superar lo que el cliente tiene
// disponible ahora mismo (CREDITO_DISPONIBLE_CLIENTE.creditoDisponible) — si tiene
// $1.000.000 de cupo y la factura es de $2.500.000, solo puede cubrir $1.000.000
// con este método; el resto va por otro medio de pago. Se verifica contra el
// servidor (nunca comparando solo con el número que se cargó al abrir el modal,
// que para cuando el cajero termina de escribir ya puede estar viejo — el cupo se
// puede consumir en otra venta o cambiar desde el admin en el mismo momento) y
// "Procesar Pago" queda apagado mientras la verificación esté pendiente o el monto
// no pase.
let creditoDisponibleActivo = 0;
export let creditoTiendaValido     = true;  // true = no bloquea (monto en 0, o ya verificado)
export let creditoTiendaVerificando = false;
let creditoTiendaTimer      = null;

const pintarEstadoCreditoTienda = (estado, texto) => {
    const el = document.getElementById('fv-credito-tienda-estado');
    if (!el) return;
    el.style.color = estado === 'ok' ? '#059669' : estado === 'error' ? '#e11d48' : '#94a3b8';
    el.textContent = texto || '';
};

// Cliente u orden nuevos: nada verificado todavía.
export const reiniciarCreditoTienda = () => {
    clearTimeout(creditoTiendaTimer);
    creditoTiendaValido = true;
    creditoTiendaVerificando = false;
    pintarEstadoCreditoTienda('info', '');
};

const verificarCreditoTienda = async (monto) => {
    const idCliente = inputIdCliente?.value?.trim();
    if (!monto || monto <= 0) {
        creditoTiendaValido = true;
        creditoTiendaVerificando = false;
        pintarEstadoCreditoTienda('info', '');
        actualizarResumenPagos();
        return;
    }
    creditoTiendaVerificando = true;
    actualizarResumenPagos(); // deshabilita el botón mientras se confirma
    pintarEstadoCreditoTienda('info', 'Verificando cupo disponible...');
    try {
        const resp = await fetch(`/store/json/clientes/${idCliente}/credito/validar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json'},
            body: JSON.stringify({ monto })
        });
        const data = await resp.json();
        if (!data.success) {
            creditoTiendaValido = false;
            pintarEstadoCreditoTienda('error', data.mensaje || 'No se pudo verificar el cupo.');
        } else {
            creditoDisponibleActivo = data.creditoDisponible;
            creditoTiendaValido = data.valido;
            pintarEstadoCreditoTienda(
                data.valido ? 'ok' : 'error',
                data.valido ? '✓ Cubierto por el cupo disponible' : data.mensaje
            );
        }
    } catch (_) {
        creditoTiendaValido = false;
        pintarEstadoCreditoTienda('error', 'Error de conexión al verificar el cupo.');
    } finally {
        creditoTiendaVerificando = false;
        actualizarResumenPagos();
    }
};

// Tope de este campo: lo que falta pagar SIN contar lo que ya haya en él mismo (para
// no restarse a sí mismo), topado además por el cupo disponible del cliente — nunca
// los dos a la vez, el que sea más chico. checkExcesoMonto (el de los demás campos)
// borra el campo entero apenas se pasa del total, que es brutal acá: alguien
// escribiendo hacia un cupo de $7.000.000 contra una orden de $56.800 se quedaba sin
// poder teclear nada pasado el segundo dígito. Acá se recorta al máximo permitido en
// vez de borrar.
const otrosMediosDePago = () =>
    leerMonto('fv-efectivo-monto') + calcularTransferencia() + calcularTarjeta() + calcularCredito();
const limiteCreditoTienda = () =>
    Math.max(0, Math.min(calcularSubtotal() - otrosMediosDePago(), creditoDisponibleActivo));

// ── Abrir ──────────────────────────────────────────────────────────────
// Bloque de solo lectura con el pago que ya cobró la pasarela. Cuando existe, los métodos
// manuales se ocultan: el cajero no está recibiendo plata, solo emitiendo la factura.
// Tarjeta "Crédito en Tienda": solo aparece si el cliente activo tiene crédito
// propio habilitado (CLIENTES.credito, distinto de las Entidades Crediticias de
// abajo). Se consulta fresco cada vez que se abre este modal — el crédito se puede
// otorgar o suspender desde el admin en cualquier momento, en medio de la misma
// sesión de caja — en vez de confiar en un estado que pudo quedar viejo.
const pintarMetodoCreditoTienda = async () => {
    const tarjeta = document.getElementById('fv-metodo-credito-tienda');
    if (!tarjeta) return;
    const idCliente = inputIdCliente?.value?.trim();
    if (!idCliente || idCliente === CLIENTE_GENERICO.idCliente) {
        tarjeta.classList.add('hidden');
        return;
    }
    try {
        const resp = await fetch(`/store/json/clientes/${idCliente}/credito`);
        const data = await resp.json();
        creditoDisponibleActivo = data.creditoDisponible || 0;
        // CLIENTES.credito puede quedar en true sin que exista ninguna fila en
        // CREDITO_DISPONIBLE_CLIENTE (dato viejo de antes de esa tabla, o un cliente
        // al que nunca se le asignó cupo) — sin este segundo chequeo la tarjeta se
        // mostraba igual, pero cualquier valor se clampaba a $0 y no se podía usar.
        tarjeta.classList.toggle('hidden', !data.credito || creditoDisponibleActivo <= 0);
        const elDisp = document.getElementById('fv-credito-tienda-disponible');
        if (elDisp) elDisp.textContent = `Cupo disponible: $${fmt(creditoDisponibleActivo)}`;
    } catch (_) {
        tarjeta.classList.add('hidden');
    }
};

const pintarPagoWeb = () => {
    const caja = document.getElementById('fv-pago-web');
    if (!caja) return;

    const metodosManuales = ['efectivo', 'transferencia', 'tarjeta', 'credito', 'credito-tienda']
        .map(m => document.getElementById(`fv-metodo-${m}`));

    if (!pagoWebActivo) {
        caja.classList.add('hidden');
        // Las otras tres tarjetas ya las restituyó cargarEntidades() según las
        // entidades disponibles; efectivo no depende de ninguna entidad.
        document.getElementById('fv-metodo-efectivo')?.classList.remove('hidden');
        return;
    }

    caja.classList.remove('hidden');
    metodosManuales.forEach(el => el?.classList.add('hidden'));

    const fmtCop = (n) => new Intl.NumberFormat('es-CO').format(Math.round(n));
    document.getElementById('fv-pago-web-metodo').textContent = pagoWebActivo.etiqueta || 'Pago en línea';
    document.getElementById('fv-pago-web-valor').textContent  = `$${fmtCop(pagoWebActivo.valor)}`;

    const ref = pagoWebActivo.idTransaccion || pagoWebActivo.referencia;
    document.getElementById('fv-pago-web-ref').textContent = ref
        ? `Transacción ${ref}`
        : 'Confirmado por la pasarela — no requiere cobro en caja';
};

const abrirFV = async () => {
    if (bloqueadoPorCuadre()) return;
    if (!cart.size && !packsEnOrden.size) {
        Swal.fire({ icon: 'info', title: 'Orden vacía', text: 'Agrega productos antes de procesar la factura.', confirmButtonColor: '#EC5FA3' });
        return;
    }
    poblarCliente();
    poblarProductos();
    actualizarTotalesFV();
    // Se espera a cargarEntidades: al terminar vuelve a mostrar las tarjetas de
    // transferencia/tarjeta/crédito, así que pintarPagoWeb tiene que correr después
    // para poder ocultarlas cuando el pedido ya viene pago. Mismo motivo para
    // pintarMetodoCreditoTienda: su tarjeta también tiene que estar resuelta antes.
    await Promise.all([cargarEntidades(), pintarMetodoCreditoTienda()]);
    resetearPagos();
    pintarPagoWeb();
    modalFV.classList.remove('hidden');
    modalFV.classList.add('flex');
};

const cerrarFV = () => {
    if (!modalFV) return;
    modalFV.classList.add('hidden');
    modalFV.classList.remove('flex');
};

// ── El cierre de caja alcanza al cobro ya empezado ─────────────────────
//
// El cristal sobre la columna de la orden no sirve de nada si el operador ya tiene
// este modal encima: la orden quedó tapada detrás, pero el botón de cobrar sigue a
// la vista. Acá el bloqueo cubre el modal completo —métodos de pago, código de
// empleado y botón— y explica por qué, en vez de dejar que descubra el freno
// recibiendo un error del servidor con la plata del cliente ya en la mano.
//
// No se cierra solo: cerrárselo de golpe le borraría los montos que venía
// capturando sin decirle nada. Lo cierra él, cuando leyó.
const pintarBloqueoFV = () => {
    const panel = modalFV?.firstElementChild;
    if (!panel) return;
    panel.classList.add('bloqueo-anfitrion');
    const puesto = panel.querySelector('#fv-bloqueo-cuadre');

    if (!cajaEnCuadre) { puesto?.remove(); return; }
    if (puesto) return;

    panel.insertAdjacentHTML('beforeend', cristalBloqueo({
        id: 'fv-bloqueo-cuadre',
        titulo: 'Caja en cierre',
        texto: 'Se está cuadrando la caja. Esta venta no se puede registrar hasta que termine el conteo; la orden queda armada y podrás cobrarla apenas se libere.',
        accion: 'Entendido',
        idAccion: 'fv-bloqueo-cerrar'
    }));

    panel.querySelector('#fv-bloqueo-cerrar')?.addEventListener('click', cerrarFV);
};

// ── Cliente ────────────────────────────────────────────────────────────
const poblarCliente = () => {
    const nombre = document.getElementById('cli-display-nombre')?.textContent?.trim() || 'Cliente';
    const doc    = document.getElementById('cli-display-doc')?.textContent?.trim() || '';
    const tel    = document.getElementById('cli-telefono-n')?.value?.trim() || '';

    const iniciales = nombre.split(' ').filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();

    const elInic   = document.getElementById('fv-cli-iniciales');
    const elNombre = document.getElementById('fv-cli-nombre');
    const elDoc    = document.getElementById('fv-cli-doc');
    const elTel    = document.getElementById('fv-cli-tel');

    if (elInic)   elInic.textContent   = iniciales || 'CG';
    if (elNombre) elNombre.textContent  = nombre;
    if (elDoc)    elDoc.textContent     = doc;
    if (elTel)    elTel.textContent     = tel ? `Tel: ${tel}` : '';
};

// ── Productos ──────────────────────────────────────────────────────────
const poblarProductos = () => {
    const lista = document.getElementById('fv-lista-productos');
    if (!lista) return;
    const filasPacks = [...packsEnOrden.values()].map(pack => `
        <div class="flex items-center gap-3 py-3">
            <img src="/img/avatars/pack.webp" alt="Paquete"
                 class="w-14 h-14 rounded-xl object-cover flex-shrink-0 bg-gh-primarySoft">
            <div class="flex-1 min-w-0">
                <p class="text-sm font-bold text-gray-800 truncate">Paquete ${pack.codigoEtiqueta}</p>
                <p class="text-xs text-gray-400 font-medium mt-0.5">${pack.unidades} prendas · precio mayorista</p>
            </div>
            <p class="text-base font-black text-gray-900 flex-shrink-0 ml-2">$${fmt(pack.total)}</p>
        </div>`).join('');

    lista.innerHTML = filasPacks + [...cart.values()].map(item => {
        const precio = getPrecioItem(item);
        const total  = precio * item.cantidad;
        return `
        <div class="flex items-center gap-3 py-3">
            <img src="${item.imagen}" alt="${item.nombre}"
                 class="w-14 h-14 rounded-xl object-cover flex-shrink-0"
                 onerror="this.src='/img/image-default.webp'">
            <div class="flex-1 min-w-0">
                <p class="text-sm font-bold text-gray-800 truncate">${item.nombre}</p>
                <p class="text-xs text-gray-400 font-medium mt-0.5">${item.cantidad} × $${fmt(precio)}</p>
            </div>
            <p class="text-base font-black text-gray-900 flex-shrink-0 ml-2">$${fmt(total)}</p>
        </div>`;
    }).join('');
};

// ── Totales ────────────────────────────────────────────────────────────
// calcularSubtotal() pese al nombre devuelve el total con IVA incluido (lo que
// realmente se cobra) — mismo valor que "total" en renderResumen. Antes este modal
// mostraba ese valor como "Subtotal" e "Impuestos" quedaba hardcodeado en 0, sin
// relación con el IVA real. Se descompone igual que en el resumen del carrito:
// Subtotal (base gravable neta, sin IVA) + Impuestos = Total.
const actualizarTotalesFV = () => {
    const total     = calcularSubtotal();
    const subtotal  = IVA_PERCENT > 0 ? total / (1 + IVA_PERCENT / 100) : total;
    const impuestos = total - subtotal;
    const elSub  = document.getElementById('fv-subtotal');
    const elImp  = document.getElementById('fv-impuestos');
    const elTot  = document.getElementById('fv-total');
    if (elSub)  elSub.textContent  = `$${fmt(subtotal)}`;
    if (elImp)  elImp.textContent  = `$${fmt(impuestos)}`;
    if (elTot)  elTot.textContent  = `$${fmt(total)}`;
};

// ── Empleado vendedor ──────────────────────────────────────────────────
const mostrarBadgeEmpleado = (ok, nombre) => {
    const badge  = document.getElementById('fv-empleado-badge');
    const icon   = document.getElementById('fv-empleado-icon');
    const span   = document.getElementById('fv-empleado-nombre');
    if (!badge) return;
    badge.classList.remove('hidden');
    badge.classList.add('flex');
    if (ok) {
        icon.className  = 'fi-rr-check-circle text-sm text-green-500 flex-shrink-0';
        span.className  = 'text-xs font-black text-green-600 truncate';
        span.textContent = nombre;
    } else {
        icon.className  = 'fi-rr-cross-circle text-sm text-red-400 flex-shrink-0';
        span.className  = 'text-xs font-black text-red-400 truncate';
        span.textContent = 'No encontrado';
    }
};

const ocultarBadgeEmpleado = () => {
    const badge = document.getElementById('fv-empleado-badge');
    if (!badge) return;
    badge.classList.add('hidden');
    badge.classList.remove('flex');
};

// Entre una venta y la siguiente no queda ningún código de empleado validado.
export const reiniciarVendedor = () => {
    empleadoActual = null;
    clearTimeout(empleadoTimer);
    const elCodigo = document.getElementById('fv-empleado-codigo');
    if (elCodigo) elCodigo.value = '';
    ocultarBadgeEmpleado();
};

const validarEmpleado = async (codigo) => {
    if (!codigo.trim()) {
        empleadoActual = null;
        ocultarBadgeEmpleado();
        actualizarResumenPagos();
        return;
    }
    try {
        const r    = await fetch(`/store/json/personal/validar/${encodeURIComponent(codigo.trim())}`);
        const data = await r.json();
        if (data.success) {
            empleadoActual = { idEmpleado: data.idEmpleado, nombre: data.nombre };
            mostrarBadgeEmpleado(true, data.nombre);
        } else {
            empleadoActual = null;
            mostrarBadgeEmpleado(false, '');
        }
        pintarCodigo('fv-empleado-codigo', data.success ? 'ok' : 'error');
    } catch {
        empleadoActual = null;
        ocultarBadgeEmpleado();
    }
    actualizarResumenPagos();
};

export function iniciarFinalizarVenta() {
    // Formato de miles en campo de efectivo
    window.initMoneyInput?.(document.getElementById('fv-efectivo-monto'));
    window.initMoneyInput?.(document.getElementById('fv-credito-tienda-monto'));

    document.getElementById('fv-credito-tienda-monto')?.addEventListener('input', (e) => {
        const limite = limiteCreditoTienda();
        let monto = leerMonto('fv-credito-tienda-monto');
        if (monto > limite) {
            monto = limite;
            e.target.value = monto > 0 ? new Intl.NumberFormat('es-CO').format(monto) : '';
        }
        // No bloquea la escritura: recalcula el resumen ya mismo con lo último válido,
        // y la verificación fresca llega 400ms después de que el cajero deja de teclear.
        creditoTiendaValido = monto === 0;
        actualizarResumenPagos();
        clearTimeout(creditoTiendaTimer);
        creditoTiendaTimer = setTimeout(() => verificarCreditoTienda(monto), 400);
    });

    // Bind con debounce al input de código de empleado
    document.getElementById('fv-empleado-codigo')?.addEventListener('input', (e) => {
        clearTimeout(empleadoTimer);
        const val = e.target.value.toUpperCase();
        e.target.value = val;
        empleadoActual  = null;
        ocultarBadgeEmpleado();
        actualizarResumenPagos();
        if (val.trim().length >= 3) {
            empleadoTimer = setTimeout(() => validarEmpleado(val), 600);
        }
    });

    document.getElementById('fv-empleado-codigo')?.addEventListener('blur', (e) => {
        clearTimeout(empleadoTimer);
        if (e.target.value.trim().length >= 3) validarEmpleado(e.target.value);
    });

    // ── Eventos delegados ──────────────────────────────────────────────────
    document.addEventListener('click', (e) => {
        if (!modalFV || modalFV.classList.contains('hidden')) return;

        if (e.target.closest('#fv-efectivo-header')) {
            togglePago('efectivo');
            const efBody = document.getElementById('fv-efectivo-body');
            if (efBody && !efBody.classList.contains('hidden')) {
                const elEf = document.getElementById('fv-efectivo-monto');
                if (elEf && leerMonto('fv-efectivo-monto') === 0) {
                    const r = calcularRestante();
                    if (r > 0) {
                        elEf.value = fmtMoney(r);
                        const elCambio = document.getElementById('fv-efectivo-cambio');
                        if (elCambio) elCambio.textContent = '$0';
                        actualizarResumenPagos();
                    }
                }
            }
            return;
        }
        if (e.target.closest('#fv-transferencia-header'))   { togglePago('transferencia');   return; }
        if (e.target.closest('#fv-tarjeta-header'))         { togglePago('tarjeta'); return; }
        if (e.target.closest('#fv-credito-header'))         { togglePago('credito'); return; }
        if (e.target.closest('#fv-credito-tienda-header')) {
            // Al abrir (no al cerrar) se precarga con lo que falta pagar, topado por el
            // cupo disponible — mismo gesto que las filas de transferencia/tarjeta/
            // entidad crediticia al agregarse. Si ya tenía algo escrito no se pisa.
            const bodyEl   = document.getElementById('fv-credito-tienda-body');
            const abriendo = bodyEl?.classList.contains('hidden');
            togglePago('credito-tienda');
            if (abriendo) {
                const montoCt = document.getElementById('fv-credito-tienda-monto');
                const limite  = limiteCreditoTienda();
                if (montoCt && !montoCt.value && limite > 0) {
                    montoCt.value = new Intl.NumberFormat('es-CO').format(limite);
                    creditoTiendaValido = false;
                    actualizarResumenPagos();
                    clearTimeout(creditoTiendaTimer);
                    creditoTiendaTimer = setTimeout(() => verificarCreditoTienda(limite), 400);
                }
            }
            return;
        }

        // Un clic en el chip agrega otra fila para esa entidad, siempre — ya no
        // "desactiva" nada; para eso está el botón × de cada fila (más abajo).
        const chip = e.target.closest('.fv-banco-chip');
        if (chip) {
            const id     = chip.dataset.id;
            const nombre = chip.dataset.nombre;
            const grupo  = chip.dataset.grupo;
            if (grupo === 'tarjeta') {
                chip.classList.add('border-purple-400', 'text-purple-600', 'bg-purple-50');
                añadirRowTarjeta(id, nombre);
            } else if (grupo === 'credito') {
                chip.classList.add('border-orange-400', 'text-orange-600', 'bg-orange-50');
                añadirRowCredito(id, nombre);
            } else {
                chip.classList.add('border-blue-400', 'text-blue-600', 'bg-blue-50');
                añadirRowEntidad(id, nombre);
            }
            return;
        }

        // Botón × de una fila individual (transferencia/tarjeta/entidad crediticia).
        const btnQuitar = e.target.closest('.fv-quitar-fila');
        if (btnQuitar) {
            const rowId = btnQuitar.dataset.row;
            const grupo = btnQuitar.dataset.grupo;
            if (grupo === 'tarjeta')       quitarRowTarjeta(rowId);
            else if (grupo === 'credito')  quitarRowCredito(rowId);
            else                            quitarRowEntidad(rowId);
            return;
        }

        if (e.target.closest('#fv-btn-cambiar-cliente')) {
            cerrarFV();
            document.getElementById('btn-abrir-modal-cliente')?.click();
            return;
        }
    });

    // Overlay click
    modalFV?.addEventListener('click', (e) => { if (e.target === modalFV) cerrarFV(); });

    // Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modalFV && !modalFV.classList.contains('hidden')) cerrarFV();
    });

    if (btnAbrir)  btnAbrir.addEventListener('click', abrirFV);
    if (btnCerrar) btnCerrar.addEventListener('click', cerrarFV);

    // Se anota después de definir todo lo que usa. `alCambiarCuadre` lo corre una vez
    // al registrarlo, así el modal ya nace bloqueado si la caja entró en cuadre antes
    // de que esta pestaña terminara de cargar.
    alCambiarCuadre(() => { pintarBloqueoFV(); actualizarResumenPagos(); });

    // Botón procesar pago (placeholder)
    document.getElementById('btn-procesar-pago')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-procesar-pago');
        if (!btn || btn.disabled) return;
        if (bloqueadoPorCuadre()) return;

        // ── Armar payload ────────────────────────────────────────────────
        const idCliente  = document.getElementById('idCliente')?.value?.trim() || '0';
        const idEmpleado = empleadoActual?.idEmpleado;

        const items = [...cart.values()].map(i => ({ idProducto: i.idProducto, cantidad: i.cantidad }));

        const pagosPayload = [];

        // Efectivo
        const montoEf = leerMonto('fv-efectivo-monto');
        if (montoEf > 0) pagosPayload.push({ idEntidad: null, valor: montoEf, nroReferencia: null });

        // Crédito en Tienda — antes se validaba y se mostraba en el resumen de caja
        // pero nunca se agregaba acá, así que se perdía en silencio: la factura salía
        // sin este pago y sin marcar credito=true (procesarFactura la deriva de esto).
        const montoCt = leerMonto('fv-credito-tienda-monto');
        if (montoCt > 0) pagosPayload.push({ idEntidad: null, valor: montoCt, nroReferencia: null, esCreditoTienda: true });

        // Transferencia
        entidadesActivas.forEach((_, id) => {
            const val = leerMonto(`fv-tr-monto-${id}`);
            const ref = document.getElementById(`fv-tr-ref-${id}`)?.value?.trim() || null;
            if (val > 0) pagosPayload.push({ idEntidad: parseInt(id), valor: val, nroReferencia: ref });
        });

        // Tarjeta
        entidadesActivasTarjeta.forEach((_, id) => {
            const val = leerMonto(`fv-ta-monto-${id}`);
            const ref = document.getElementById(`fv-ta-ref-${id}`)?.value?.trim() || null;
            if (val > 0) pagosPayload.push({ idEntidad: parseInt(id), valor: val, nroReferencia: ref });
        });

        // Crédito
        entidadesActivasCredito.forEach((_, id) => {
            const val = leerMonto(`fv-cr-monto-${id}`);
            const ref = document.getElementById(`fv-cr-ref-${id}`)?.value?.trim() || null;
            if (val > 0) pagosPayload.push({ idEntidad: parseInt(id), valor: val, nroReferencia: ref });
        });

        // ── Enviar ───────────────────────────────────────────────────────
        if (bloquearSiSinCaja()) return;

        btn.disabled  = true;
        btn.className = 'flex items-center gap-3 px-8 py-3.5 bg-gray-200 text-gray-400 rounded-2xl font-bold transition-all cursor-not-allowed';

        try {

            const resp = await fetch('/store/facturas/procesar', {
                method:  'POST',
                headers: { 'Content-Type': 'application/json'},
                // Del pack solo viaja su id: el servidor reconstruye las prendas y sus
                // precios, e ignora cualquier línea que mandara el POS. Mismo principio
                // que el pedido web.
                body:    JSON.stringify({
                    idCliente, idEmpleado, items,
                    packs: [...packsEnOrden.keys()],
                    pagos: pagosPayload, idPedidoWeb: pedidoWebActivo, OF: ventaOF
                })
            });
            const data = await resp.json();

            if (!data.success) {
                // El cierre pudo empezar entre que se abrió el modal y se pulsó cobrar
                // —o con el SSE caído—. El servidor es el que se entera de verdad, así
                // que su respuesta pone el POS en estado de cuadre: si no, el operador
                // vuelve a intentar contra el mismo 409 sin saber por qué.
                if (data.cajaEnCuadre) window.__posCajaEnCuadre(true);
                Swal.fire({ icon: 'error', title: 'Error al facturar', text: data.mensaje, confirmButtonColor: '#EC5FA3' });
                btn.disabled  = false;
                actualizarResumenPagos();
                return;
            }

            // Éxito → imprimir la tirilla sin salir del POS (imprimirPdf.js) y dejarlo
            // listo para una nueva orden.
            imprimirPdf(`/store/facturas/${data.idFacturaCliente}/tirilla`, { alTerminar: () => inputCodigo?.focus() });
            cerrarFV();
            vaciarOrden();
            resetCliente();
            // Los pagos se resetean igual al abrir el modal, pero dejarlos servidos
            // hasta entonces significa que el código de empleado validado sigue en el
            // DOM y en memoria entre una venta y la siguiente.
            resetearPagos();
            limpiarBusqueda();
            // La marca es de ESTA venta. Heredarla a la siguiente marcaría facturas
            // que nadie pidió marcar.
            marcarVentaOF(false);
            // El pedido facturado ya no está 'trasladado': se relee del servidor para que
            // salga del banner y el siguiente quede habilitado.
            window.__recargarPedidosWebPendientes?.();

            if (data.redirigirCierre) {
                await Swal.fire({
                    icon: 'warning',
                    title: 'Cupo extemporáneo agotado',
                    text: 'Se han usado todas las facturas extemporáneas autorizadas. Debes cerrar la caja ahora.',
                    confirmButtonColor: '#EC5FA3',
                    confirmButtonText: 'Ir a cierre de caja'
                });
                window.location.href = '/store/storebehivors/';
            } else {
                Swal.fire({
                    icon: 'success', title: '¡Venta registrada!',
                    text: 'La factura fue generada correctamente.',
                    timer: 2500, timerProgressBar: true, showConfirmButton: false
                });
            }

        } catch (err) {
            console.error('procesarFactura:', err);
            const texto = err?.message?.includes('JSON') || err?.message?.includes('fetch')
                ? 'No se pudo conectar con el servidor.'
                : (err?.message || 'Error inesperado.');
            Swal.fire({ icon: 'error', title: 'Error de conexión', text: texto, confirmButtonColor: '#EC5FA3' });
            btn.disabled  = false;
            actualizarResumenPagos();
        }
    });
}
