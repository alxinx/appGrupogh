// Punto de venta · la orden: artículos y packs, precios mayorista/detal, reservas de stock,
// pedidos web cargados en la orden y el bloqueo mientras la caja está en cuadre.

import { cristalBloqueo } from '../cristalBloqueo.js';
import { tituloLista as tc } from '../../../helpers/textoLista.js';
import { bloquearSiSinCaja } from './bloqueoFacturacion.js';
import { inputIdCliente } from './clienteVenta.js';
import { agregarPackAOrden, catalogoPos, productosEnPantalla } from './buscador.js';

// Estado aislado por tab (memoria JS — cada tab tiene su propio contexto)
export const cart = new Map(); // idProducto → item
// Los packs van aparte: `cart` está indexado por idProducto y un bulto no es un
// producto. Se vende tal como está —sin editar cantidades ni quitar prendas—; para
// armar uno a gusto del cliente hay que desempacarlo primero, y ahí ya es stock suelto.
export const packsEnOrden = new Map(); // idPack → pack resuelto por el servidor
export let pedidoWebActivo = null; // idPedido de PEDIDOS_WEB que se está despachando en esta orden, si aplica
// Pago ya cobrado por la pasarela para ese pedido. El cajero no lo digita ni lo puede editar:
// el backend lo reconstruye desde PAGOS_PEDIDO_WEB al facturar. Acá solo se muestra.
export let pagoWebActivo = null;
const WHOLESALE_MIN = parseInt(document.getElementById('drop-zone')?.dataset.wholesaleMin) || 6;
// % de IVA vigente (variable de entorno IVA, inyectada por el servidor) — nunca se
// hardcodea acá para que un cambio de tarifa no requiera tocar este archivo.
export const IVA_PERCENT = parseFloat(document.getElementById('drop-zone')?.dataset.ivaPercent) || 0;

const cartList      = document.getElementById('cart-list');
const cartCount     = document.getElementById('cart-count');
const cartBadge     = document.getElementById('cart-modo-badge');
const dropZone      = document.getElementById('drop-zone');
const cartScrollHint = document.getElementById('cart-scroll-hint');

// ── Indicador "más productos abajo" ──────────────────────────────────────
const actualizarScrollHint = () => {
    if (!cartList || !cartScrollHint) return;
    const hayMas = cartList.scrollHeight - cartList.scrollTop - cartList.clientHeight > 10;
    cartScrollHint.classList.toggle('hidden', !hayMas);
};

export const fmt = (n) => Math.round(n).toLocaleString('es-CO');
const unidadesEnPacks = () => [...packsEnOrden.values()].reduce((s, p) => s + p.unidades, 0);
export const totalPacks      = () => [...packsEnOrden.values()].reduce((s, p) => s + p.total, 0);
// Las unidades del pack cuentan para el umbral de mayorista: el cliente se está
// llevando esas prendas, aunque vayan dentro de un bulto.
export const totalQtyEnOrden = () => [...cart.values()].reduce((s, i) => s + i.cantidad, 0) + unidadesEnPacks();
const getModo = () => totalQtyEnOrden() >= WHOLESALE_MIN ? 'mayorista' : 'detal';
export const getPrecioItem = (item) => getModo() === 'mayorista' ? item.precioMayorista : item.precioDetal;

// ── Agregar o incrementar ────────────────────────────────────────────────
// Un pedido web cargado es inmodificable: el cliente ya pagó una lista concreta de
// productos. El backend además reconstruye artículos y cliente desde el pedido e ignora
// lo que mande el POS, así que esto es solo para no dejar al cajero intentarlo en vano.
let cargandoPedidoWeb = false;

// Deja el botón de cliente acorde al estado: en un pedido web el cliente ya viene
// definido por la compra y no se puede tocar.
const sincronizarBotonCliente = () => {
    const btn = document.getElementById('btn-abrir-modal-cliente');
    if (!btn) return;
    const bloqueado = !!pedidoWebActivo;
    btn.disabled = bloqueado;
    btn.classList.toggle('opacity-40', bloqueado);
    btn.classList.toggle('cursor-not-allowed', bloqueado);
    btn.title = bloqueado ? 'El cliente de un pedido web no se puede cambiar' : '';
};

export const bloqueadoPorPedidoWeb = (accion = 'modificar esta orden') => {
    if (!pedidoWebActivo || cargandoPedidoWeb) return false;
    window.showToast?.(`No podés ${accion}: es un pedido web ya pagado. Vaciá la orden si necesitás empezar de cero.`, 'warning');
    return true;
};

// ── CAJA EN CUADRE ───────────────────────────────────────────────────────
//
// Mientras el operador cuenta el cajón, esta terminal no vende. La caja es del punto
// de venta y no de la máquina, así que el bloqueo llega por SSE a las registradoras de
// ESTA sede —y solo a ésas—: otra tienda tiene su propia caja y sigue facturando.
//
// Esto es comodidad: el que de verdad impide la venta es el servidor, que devuelve
// 409 al facturar con la caja en 'auditoria'.
export let cajaEnCuadre = false;

const cristalCuadre = () => cristalBloqueo({
    id: 'pos-bloqueo-cuadre',
    titulo: 'Caja en cierre',
    texto: 'Se está cuadrando la caja. No se pueden registrar ventas hasta que termine el conteo.'
});

const pintarBloqueoCuadre = () => {
    const panel = document.getElementById('drop-zone')?.firstElementChild;
    if (!panel) return;
    panel.classList.add('bloqueo-anfitrion');
    const puesto = document.getElementById('pos-bloqueo-cuadre');
    if (cajaEnCuadre && !puesto) panel.insertAdjacentHTML('beforeend', cristalCuadre());
    if (!cajaEnCuadre && puesto) puesto.remove();
};

// El bloqueo llega por SSE en cualquier momento, incluso con el operador a mitad de un
// cobro. Quien tenga que reaccionar se anota acá y este punto no necesita conocerlo:
// el modal de Finalizar Venta lo usa para apagar el botón de cobro en vivo.
const oyentesCuadre = [];
export const alCambiarCuadre = (fn) => { oyentesCuadre.push(fn); fn(); };

// El aviso se muestra al INTENTAR vender, no cuando llega el bloqueo: interrumpir a
// alguien que está atendiendo con un modal que no pidió es peor que dejarlo chocar
// con el cristal, que además explica por qué.
export const bloqueadoPorCuadre = () => {
    if (!cajaEnCuadre) return false;
    window.showToast?.('La caja está en proceso de cierre: no se pueden registrar ventas hasta que termine el cuadre.', 'warning', 6000);
    return true;
};

export const addToCart = (p, qty = 1) => {
    if (!p?.idProducto || qty < 1) return;

    if (bloquearSiSinCaja()) return;
    if (bloqueadoPorCuadre()) return;
    if (bloqueadoPorPedidoWeb('agregar productos')) return;

    if (cart.has(p.idProducto)) {
        const item = cart.get(p.idProducto);
        const nueva = Math.min(item.cantidad + qty, item.stock);
        if (nueva === item.cantidad) {
            window.showToast?.(`Stock máximo alcanzado para "${item.nombre}"`, 'warning');
            return;
        }
        item.cantidad = nueva;
    } else {
        if (!p.stock || p.stock <= 0) {
            window.showToast?.(`"${p.nombreProducto}" no tiene stock en tienda`, 'warning');
            return;
        }
        cart.set(p.idProducto, {
            idProducto:      p.idProducto,
            nombre:          p.nombreProducto,
            imagen:          p.imagen,
            sku:             p.sku,
            stock:           parseInt(p.stock) || 0,
            precioMayorista: parseFloat(p.precioVentaMayorista)    || 0,
            precioDetal:     parseFloat(p.precioVentaPublicoFinal) || 0,
            cantidad:        Math.min(qty, parseInt(p.stock) || 1)
        });
    }
    renderCarrito();
};

// ── Reservas blandas: quién más tiene estos productos cargados ────────────
// No bloquean stock. Sirven para avisar al vendedor que hay competencia por la prenda,
// porque la unidad va a ser del primero que confirme la venta.
const productosYaAvisados = new Set();
// Evita el bucle: aplicar un ajuste re-renderiza el carrito, y ese render vuelve a
// sincronizar. Con el flag, la segunda vuelta no reaplica nada.
let reconciliando = false;

const sincronizarReservasPos = async () => {
    if (reconciliando) return;
    const items = [...cart.values()].map(i => ({ idProducto: i.idProducto, cantidad: i.cantidad }));
    try {
        const res = await fetch('/store/json/pos/reservas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json'},
            body: JSON.stringify({ items })
        });
        const data = await res.json();
        if (!data.success) return;

        // El servidor recortó lo que ya no alcanza (otra venta se llevó las unidades).
        // Se corrige la orden acá mismo: dejarlo intentar facturar algo inexistente
        // sería peor, porque el error saldría recién al cobrar, con el cliente enfrente.
        (data.ajustes || []).forEach(a => {
            const item = cart.get(a.idProducto);
            if (!item) return;
            const nombre = item.nombre;
            if (a.cantidadNueva <= 0) {
                cart.delete(a.idProducto);
                window.showToast?.(
                    `<strong>${nombre}</strong> se agotó (otra venta se confirmó primero) y se quitó de la orden.`,
                    'error', 12000
                );
            } else {
                item.cantidad = a.cantidadNueva;
                item.stock = a.disponible;
                window.showToast?.(
                    `<strong>${nombre}</strong>: quedaban ${a.disponible}. Se ajustó la cantidad de ${a.cantidadAnterior} a ${a.cantidadNueva}.`,
                    'warning', 12000
                );
            }
        });
        if ((data.ajustes || []).length) {
            // renderCarrito vuelve a llamar a esta función; el flag evita el bucle.
            if (!reconciliando) {
                reconciliando = true;
                try { renderCarrito(); } finally { reconciliando = false; }
            }
        }

        // Se avisa una sola vez por producto y por orden: repetir el toast en cada
        // cambio de cantidad sería ruido y el vendedor dejaría de leerlo.
        Object.entries(data.demanda || {}).forEach(([idProducto, d]) => {
            if (!d || d.titulares < 1 || productosYaAvisados.has(idProducto)) return;
            productosYaAvisados.add(idProducto);
            const item = cart.get(idProducto);
            const nombre = item ? item.nombre : 'Este producto';
            const donde = d.tiendas?.length ? ` (${d.tiendas.join(', ')})` : '';
            window.showToast?.(
                `<strong>${nombre}</strong>: uno o más clientes lo tienen cargado en su carrito de compras${donde}. Se asignará al primero que confirme la venta.`,
                'warning',
                9000
            );
        });
    } catch (_) { /* avisar es opcional: si falla, la venta sigue igual */ }
};

const liberarReservasPos = async () => {
    productosYaAvisados.clear();
    try {
        await fetch('/store/json/pos/reservas', { method: 'DELETE', });
    } catch (_) {}
};

// ── Pedidos web asignados a esta tienda (banner + carga al carrito) ───────
let pedidosWebPendientesLocal = Array.isArray(window.__PEDIDOS_WEB_PENDIENTES__) ? window.__PEDIDOS_WEB_PENDIENTES__ : [];
// Pedido cuyo botón está en "Cargando..." mientras se resuelve el fetch.
let idPedidoWebCargando = null;

// 'qr' faltaba en el mapa y salía crudo en pantalla — es un método real del ENUM de PEDIDOS_WEB.
const ETIQUETA_METODO_PAGO = { tarjeta: 'Tarjeta', pse: 'PSE', nequi: 'Nequi', qr: 'Transferencia', contraentrega: 'Contraentrega' };
const ETIQUETA_ENTREGA_WEB = { domicilio: 'Domicilio', tienda: 'Punto de venta' };
const ICONO_METODO_PAGO    = { tarjeta: 'fi-rr-credit-card', pse: 'fi-rr-bank', nequi: 'fi-rr-mobile-notch', qr: 'fi-rr-qrcode', contraentrega: 'fi-rr-money-bill-wave' };
const ICONO_ENTREGA_WEB    = { domicilio: 'fi-rr-home', tienda: 'fi-rr-shop' };

const renderPedidosWebBanner = () => {
    const banner = document.getElementById('pedidos-web-banner');
    const lista  = document.getElementById('pedidos-web-lista');
    if (!banner || !lista) return;

    if (!pedidosWebPendientesLocal.length) {
        banner.classList.add('hidden');
        lista.innerHTML = '';
        return;
    }
    banner.classList.remove('hidden');
    lista.innerHTML = pedidosWebPendientesLocal.map(p => {
        const esActivo = pedidoWebActivo === p.idPedido;
        const cargando = idPedidoWebCargando === p.idPedido;
        // Un pedido web se despacha de a uno: la orden representa UNA compra ya pagada.
        // Con otro pedido cargado, el resto queda deshabilitado hasta facturarlo o vaciar
        // la orden — el estado se decide acá y no filtrando la lista, porque el SSE de
        // "nuevo pedido web" la reemplaza entera con lo que responde el servidor.
        const bloqueado = !!pedidoWebActivo && !esActivo;

        // Contraentrega es el único método donde la plata todavía no entró: marcarlo
        // "Pagado" haría que el vendedor entregue sin cobrar.
        const chipPago = p.metodoPago === 'contraentrega'
            ? `<span class="status-chip status-pending">
                   <i class="fi fi-rr-money-bill-wave"></i>
                   Cobrar al entregar
               </span>`
            : `<span class="status-chip status-active">
                   <i class="fi fi-rr-check-circle"></i>
                   Pagado
               </span>`;

        let accion;
        if (esActivo) {
            accion = `<span class="status-chip status-active flex-shrink-0">
                    <i class="fi fi-rr-check-circle"></i>
                    En la orden
                </span>`;
        } else if (cargando) {
            accion = `<button type="button" class="btn btn-primary flex-shrink-0 flex items-center gap-2 opacity-60 cursor-not-allowed" disabled>
                    <i class="fi fi-rr-spinner animate-spin"></i>
                    Cargando...
                </button>`;
        } else {
            accion = `<button type="button" class="btn-cargar-pedido-web btn btn-primary flex-shrink-0 flex items-center gap-2${bloqueado ? ' opacity-40 cursor-not-allowed' : ''}"
                        data-id="${p.idPedido}"${bloqueado ? ' disabled title="Ya hay un pedido web en la orden: facturalo o vaciá la orden para cargar este"' : ''}>
                    <i class="fi fi-rr-shopping-bag"></i>
                    Cargar en el carrito
                </button>`;
        }

        return `
        <div class="flex items-center gap-4 bg-white rounded-2xl px-4 py-3${bloqueado ? ' opacity-60' : ''}">
            <div class="w-14 h-14 rounded-full bg-gradient-to-br from-gray-200 to-purple-300 flex items-center justify-center flex-shrink-0 shadow-inner shadow-purple-700">
                <img src="/img/avatars/pedido.webp" alt="Pedido" class="w-11 h-11 object-contain">
            </div>
            <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap mb-1">
                    <h4 class="text-base font-bold text-slate-800">${p.numeroPedido}</h4>
                    ${chipPago}
                    <span class="status-chip status-neutral">
                        <i class="fi ${ICONO_METODO_PAGO[p.metodoPago] || 'fi-rr-credit-card'}"></i>
                        ${ETIQUETA_METODO_PAGO[p.metodoPago] || p.metodoPago}
                    </span>
                    <span class="status-chip status-info">
                        <i class="fi ${ICONO_ENTREGA_WEB[p.tipoEntrega] || 'fi-rr-marker'}"></i>
                        ${ETIQUETA_ENTREGA_WEB[p.tipoEntrega] || p.tipoEntrega}
                    </span>
                </div>
                <div class="flex items-center gap-1.5 text-sm text-gray-500 truncate">
                    <i class="fi fi-rr-user"></i>
                    <span class="truncate">${tc(p.nombreCliente)}</span>
                    <span>·</span>
                    <span class="font-bold text-gh-grayText">$${fmt(p.total)}</span>
                </div>
            </div>
            ${accion}
        </div>`;
    }).join('');

    lista.querySelectorAll('.btn-cargar-pedido-web').forEach(btn => {
        btn.addEventListener('click', () => cargarPedidoWebEnCarrito(btn.dataset.id));
    });
};

// Intenta emparejar el pedido con un cliente ya registrado (por cédula); si no hay
// coincidencia, solo muestra el nombre a modo informativo — no se inventa un cliente.
const vincularClientePedidoWeb = async (data) => {
    const elNombre = document.getElementById('cli-display-nombre');
    const elDoc    = document.getElementById('cli-display-doc');

    if (data.cedula) {
        try {
            const resp = await fetch(`/store/json/clientes/buscar?doc=${encodeURIComponent(data.cedula)}`);
            const encontrado = await resp.json();
            if (encontrado.success && encontrado.cliente) {
                const cli = encontrado.cliente;
                const nombreCompleto = cli.razon_social || `${cli.primer_nombre || ''} ${cli.primer_apellido || ''}`.trim();
                if (inputIdCliente) inputIdCliente.value = cli.idCliente;
                const idHidden = document.getElementById('cli-id-hidden');
                if (idHidden) idHidden.value = cli.idCliente;
                if (elNombre) elNombre.textContent = nombreCompleto || data.nombreCliente;
                if (elDoc)    elDoc.textContent    = cli.numero_doc || data.cedula;
                return;
            }
        } catch (_) { /* sigue al fallback informativo */ }
    }

    // Sin coincidencia (o sin cédula) — se factura al cliente genérico, solo se informa el nombre.
    if (elNombre) elNombre.textContent = data.nombreCliente;
    if (elDoc)    elDoc.textContent    = 'Pedido web — sin registrar';
};

const cargarPedidoWebEnCarrito = async (idPedido) => {
    if (bloquearSiSinCaja()) return;

    // Solo un pedido web por orden. Sin esta guardia, cargar un segundo pedido mezclaba
    // sus productos con los del primero (la carga inicial pasa por encima del bloqueo de
    // addToCart) y dejaba pedidoWebActivo apuntando solo al último: el primero quedaba
    // sin facturar, fuera del carrito y fuera de la vista.
    if (pedidoWebActivo) {
        if (pedidoWebActivo !== idPedido) {
            window.showToast?.('Ya hay un pedido web en la orden. Facturalo o vaciá la orden antes de cargar otro.', 'warning');
        }
        return;
    }
    if (idPedidoWebCargando) return;

    idPedidoWebCargando = idPedido;
    renderPedidosWebBanner();

    try {
        const res  = await fetch(`/store/json/pedidos-web/${idPedido}/cargar`);
        const data = await res.json();
        if (!data.success) {
            window.showToast?.(data.mensaje || 'No se pudo cargar el pedido.', 'error');
            return;
        }

        // La carga inicial sí puede escribir en el carrito; a partir de ahí queda bloqueado.
        cargandoPedidoWeb = true;
        try {
            data.items.forEach(it => addToCart(it, it.cantidadPedida));
            pedidoWebActivo = idPedido;
        } finally {
            cargandoPedidoWeb = false;
        }
        renderCarrito();
        sincronizarBotonCliente();
        pagoWebActivo  = data.pagoWeb || null;

        await vincularClientePedidoWeb(data);

        const elPedidoWebInfo = document.getElementById('cli-pedido-web-info');
        if (elPedidoWebInfo) {
            elPedidoWebInfo.textContent = `Pedido ${data.numeroPedido} · Pagado con ${ETIQUETA_METODO_PAGO[data.metodoPago] || data.metodoPago}`;
            elPedidoWebInfo.classList.remove('hidden');
        }

        window.showToast?.(`Pedido ${data.numeroPedido} cargado en el carrito.`, 'success');
    } catch (e) {
        console.error('cargarPedidoWebEnCarrito:', e);
        window.showToast?.('Error de conexión al cargar el pedido.', 'error');
    } finally {
        idPedidoWebCargando = null;
        renderPedidosWebBanner();
    }
};

// Llegada desde /store/pedidos-web con "Cargar en el carrito" → carga automática al entrar.
const idPedidoWebDesdeUrl = new URLSearchParams(window.location.search).get('cargarPedido');

// Confirmación compartida por updateQty (llega a 0 con el "-") y setQty (se borra el
// número o se escribe 0/negativo al editar a mano) — mismo diálogo, un solo lugar.
const confirmarEliminarItem = async (idProducto) => {
    const item = cart.get(idProducto);
    if (!item) return;
    const { isConfirmed } = await Swal.fire({
        title: '¿Eliminar producto?',
        html: `¿Quitar <strong>${item.nombre}</strong> de la orden?`,
        icon: 'question',
        showCancelButton:  true,
        confirmButtonText: 'Sí, eliminar',
        cancelButtonText:  'Cancelar',
        confirmButtonColor: '#EC5FA3'
    });
    if (isConfirmed) cart.delete(idProducto);
    renderCarrito();
};

// ── Actualizar cantidad (+ o -) ──────────────────────────────────────────
const updateQty = async (idProducto, delta) => {
    if (!cart.has(idProducto)) return;
    if (bloqueadoPorPedidoWeb('cambiar las cantidades')) return;
    const item = cart.get(idProducto);
    const nueva = item.cantidad + delta;

    if (delta > 0 && nueva > item.stock) {
        window.showToast?.(`Stock máximo: ${item.stock} unidades`, 'warning');
        return;
    }

    if (nueva <= 0) { await confirmarEliminarItem(idProducto); return; }

    item.cantidad = nueva;
    renderCarrito();
};

// ── Cantidad escrita a mano (doble clic sobre el número) ─────────────────
// Mismo tope que el "+": nunca más del stock disponible en este punto de venta
// (item.stock, que ya trae el catálogo). Si escriben más, se recorta al máximo y se
// avisa — no se rechaza en silencio ni se deja pasar.
const setQty = async (idProducto, valorTexto) => {
    if (!cart.has(idProducto)) return;
    if (bloqueadoPorPedidoWeb('cambiar las cantidades')) { renderCarrito(); return; }
    const item = cart.get(idProducto);
    let nueva = parseInt(valorTexto, 10);

    if (!Number.isFinite(nueva)) { renderCarrito(); return; }

    if (nueva > item.stock) {
        window.showToast?.(`Stock máximo: ${item.stock} unidades`, 'warning');
        nueva = item.stock;
    }

    if (nueva <= 0) { await confirmarEliminarItem(idProducto); return; }

    item.cantidad = nueva;
    renderCarrito();
};

// Cambia el <span> de cantidad por un <input> numérico editable. Se resuelve con
// blur/Enter (confirma) o Escape (cancela) — el `confirmado` evita que Enter dispare el
// blur y ejecute setQty dos veces.
const editarCantidad = (idProducto, spanEl) => {
    if (!cart.has(idProducto)) return;
    if (bloqueadoPorPedidoWeb('cambiar las cantidades')) return;
    const item = cart.get(idProducto);

    const input = document.createElement('input');
    input.type      = 'number';
    input.min       = '1';
    input.max       = String(item.stock);
    input.value     = item.cantidad;
    input.className = 'qty-input text-xs font-black w-11 text-center text-gh-grayText border border-gh-primary rounded-lg py-0.5 outline-none';
    spanEl.replaceWith(input);
    input.focus();
    input.select();

    let confirmado = false;
    const confirmar = () => {
        if (confirmado) return;
        confirmado = true;
        setQty(idProducto, input.value);
    };
    input.addEventListener('blur', confirmar);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { confirmado = true; renderCarrito(); }
    });
};

// ── Eliminar directo ─────────────────────────────────────────────────────
const removeFromCart = (idProducto) => {
    if (bloqueadoPorPedidoWeb('quitar productos')) return;
    cart.delete(idProducto);
    renderCarrito();
};

// ── HTML de un item del carrito ──────────────────────────────────────────
const renderItemCarrito = (item) => {
    const precio = getPrecioItem(item);
    const total  = precio * item.cantidad;
    const atMax  = item.cantidad >= item.stock;
    // Precio real (detal) tachado: solo tiene sentido mostrarlo cuando la orden calificó
    // como mayorista Y esta línea puntual efectivamente se está cobrando más barato —
    // mismo criterio que usa el backend para descuentoLinea (controller/tienda/posController.js).
    const tieneDescuento = getModo() === 'mayorista' && item.precioDetal > precio;
    // Sin controles cuando es un pedido web: mostrar botones que no hacen nada
    // confunde más que ayudar. Se ve la cantidad, y ya.
    const bloqueado = !!pedidoWebActivo;

    const controlesCantidad = bloqueado
        ? `<span class="text-xs font-black text-gh-grayText bg-gray-100/50 rounded-xl px-3 py-1.5 border border-gray-100">
               ${item.cantidad} und.
           </span>`
        : `<div class="flex items-center gap-3 bg-gray-100/50 rounded-xl px-2.5 py-1.5 border border-gray-100">
                <button class="btn-qty-minus text-gray-400 hover:text-gh-primary flex items-center transition-transform active:scale-90 cursor-pointer"
                        data-id="${item.idProducto}">
                    <i class="fi-rr-minus-small"></i>
                </button>
                <span class="text-xs font-black w-5 text-center qty-display text-gh-grayText cursor-text"
                      data-id="${item.idProducto}" title="Doble clic para escribir la cantidad">${item.cantidad}</span>
                <button class="btn-qty-plus flex items-center transition-transform active:scale-90 ${atMax ? 'text-gray-200 cursor-not-allowed' : 'text-gray-400 hover:text-gh-primary cursor-pointer'}"
                        data-id="${item.idProducto}" ${atMax ? 'disabled' : ''}>
                    <i class="fi-rr-plus-small"></i>
                </button>
           </div>`;

    const botonEliminar = bloqueado
        ? `<span class="text-gray-300 p-1 flex-shrink-0" title="Un pedido web no se puede modificar">
               <i class="fi-rr-lock text-sm"></i>
           </span>`
        : `<button class="btn-remove-item text-gray-400 cursor-pointer hover:text-red-500 transition-colors p-1 flex-shrink-0"
                   data-id="${item.idProducto}" title="Eliminar">
                <i class="fi-rr-trash-xmark text-lg"></i>
           </button>`;

    return `
    <div class="flex gap-4 p-2 bg-white rounded-[0.5rem] group border border-white/60 transition-all shadow-sm hover:shadow-md"
         id="cart-item-${item.idProducto}" data-id="${item.idProducto}">
        <img src="${item.imagen}" alt="${item.nombre}"
             class="w-20 h-20 rounded-2xl object-cover shadow-sm flex-shrink-0"
             onerror="this.src='/img/image-default.webp'">
        <div class="flex-1 min-w-0">
            <div class="flex justify-between items-start gap-1">
                <div class="min-w-0">
                    <h4 class="text-sm font-bold text-gray-900 leading-tight truncate">${item.nombre}</h4>
                    <p class="text-[10px] text-gray-500 font-medium mt-1 uppercase tracking-wider">SKU: ${item.sku}</p>
                </div>
                ${botonEliminar}
            </div>
            <div class="flex items-center justify-between mt-4">
                ${controlesCantidad}
                <div class="text-right">
                    <p class="text-[10px] text-gray-400 font-medium leading-none mb-1">
                        ${tieneDescuento ? `<span class="line-through mr-1">$${fmt(item.precioDetal)}</span>` : ''}Unid: $${fmt(precio)}
                    </p>
                    <p class="font-bold text-base text-gh-grayText leading-none">$${fmt(total)}</p>
                </div>
            </div>
        </div>
    </div>`;
};

// ── Re-render completo del carrito ───────────────────────────────────────
// Un pack en la orden: sin botones de cantidad y sin quitar prendas sueltas — se vende
// tal como está. Lo único que se puede hacer es sacarlo entero. Mismo criterio que un
// pedido web: si hay que modificarlo, no es un pack, es mercancía suelta (hay que
// desempacarlo en Inventario).
const renderPackCarrito = (pack) => `
    <div class="rounded-2xl border border-gh-primary/40 bg-gh-primarySoft/40 p-3 mb-2">
        <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
                <span class="fi fi-rr-box-open-full text-gh-primaryHover text-lg shrink-0"></span>
                <div class="min-w-0">
                    <p class="font-bold text-sm text-slate-800 truncate">Paquete ${pack.codigoEtiqueta}</p>
                    <p class="text-[11px] text-slate-500">Lote ${pack.numLote} · ${pack.unidades} prendas · precio mayorista</p>
                </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
                <span class="font-bold text-sm text-slate-800">$${fmt(pack.total)}</span>
                <button class="btn-remove-pack p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 transition-colors"
                        data-pack="${pack.idPack}" title="Quitar el paquete de la orden">
                    <span class="fi fi-rr-trash text-xs"></span>
                </button>
            </div>
        </div>
        <ul class="mt-2 pl-7 space-y-0.5">
            ${pack.lineas.map(l => `
                <li class="flex items-center justify-between text-[11px] text-slate-500">
                    <span class="truncate pr-2">${l.cantidad} × ${l.nombreProducto}</span>
                    <span class="shrink-0">$${fmt(l.totalLinea)}</span>
                </li>`).join('')}
        </ul>
        <p class="mt-2 pl-7 text-[10px] text-slate-400">Se vende completo. Para vender prendas sueltas, desempacalo en Inventario.</p>
    </div>`;

export const renderCarrito = () => {
    const items    = [...cart.values()];
    const totalQty = totalQtyEnOrden();
    const modo     = getModo();

    // Header: conteo + badge mayorista
    if (cartCount) cartCount.textContent = `${totalQty} item${totalQty !== 1 ? 's' : ''} seleccionados`;
    if (cartBadge) {
        if (modo === 'mayorista') {
            cartBadge.textContent = '· Precio mayorista';
            cartBadge.className = 'text-[9px] font-bold bg-gh-primary text-white px-2 py-0.5 rounded-full uppercase ml-1';
        } else {
            cartBadge.className = 'hidden';
        }
    }

    if (!cartList) return;

    if (!items.length && !packsEnOrden.size) {
        cartList.innerHTML = `
            <div class="flex flex-col items-center justify-center h-full py-10 gap-3">
                <img src="/img/avatars/sadBag.webp" alt="Carrito vacío" class="sad-bag-sigh w-24 h-24 object-contain opacity-70">
                <p class="text-sm font-medium text-gray-400">La orden está vacía</p>
            </div>`;
        renderResumen([]);
        return;
    }

    // Los packs van arriba: son la unidad más grande de la orden y no se pueden editar,
    // así que conviene que el cajero los vea primero y no mezclados entre las prendas.
    cartList.innerHTML =
        [...packsEnOrden.values()].map(renderPackCarrito).join('') +
        [...items].reverse().map(renderItemCarrito).join('');

    cartList.querySelectorAll('.btn-remove-pack').forEach(btn =>
        btn.addEventListener('click', () => {
            const pack = packsEnOrden.get(btn.dataset.pack);
            packsEnOrden.delete(btn.dataset.pack);
            if (pack) window.showToast?.(`Paquete ${pack.codigoEtiqueta} retirado de la orden`, 'info');
            renderCarrito();
        })
    );

    // Bind eventos (después del render)
    cartList.querySelectorAll('.btn-qty-minus').forEach(btn =>
        btn.addEventListener('click', () => updateQty(btn.dataset.id, -1))
    );
    cartList.querySelectorAll('.btn-qty-plus').forEach(btn =>
        btn.addEventListener('click', () => { if (!btn.disabled) updateQty(btn.dataset.id, 1); })
    );
    cartList.querySelectorAll('.btn-remove-item').forEach(btn =>
        btn.addEventListener('click', () => removeFromCart(btn.dataset.id))
    );
    cartList.querySelectorAll('.qty-display').forEach(span =>
        span.addEventListener('dblclick', () => editarCantidad(span.dataset.id, span))
    );

    // Resumen — se recalcula acá mismo, en el navegador, cada vez que cambia el
    // carrito (sin ida y vuelta al servidor), para que el cajero vea de una el mismo
    // desglose que va a quedar en la factura.
    renderResumen(items);

    actualizarScrollHint();

    // Se avisa al servidor qué hay cargado ahora, y de vuelta llega quién más lo tiene.
    sincronizarReservasPos();
};

const renderResumen = (items) => {
    const elSub   = document.getElementById('res-subtotal');
    const elImp   = document.getElementById('res-impuestos');
    const elTotal = document.getElementById('res-total');

    // total: lo que realmente se cobra (precio mayorista o detal, según aplique) —
    // mismo cálculo que ya usa el modal de pago (calcularSubtotal). El descuento por
    // mayorista no se muestra acá como línea aparte (confundía: coincidía en monto con
    // el total y parecía que faltaba aplicarlo) — se ve por ítem, con el precio de
    // detal tachado (renderItemCarrito). Subtotal es la base gravable de lo realmente
    // cobrado, ya con el descuento adentro: Subtotal + Impuestos = Total.
    // El total del pack ya viene calculado por el servidor a precio mayorista y no se
    // recalcula acá: es el mismo número que va a cobrar `procesarFactura`.
    const total = items.reduce((s, i) => s + getPrecioItem(i) * i.cantidad, 0) + totalPacks();
    const subtotal  = IVA_PERCENT > 0 ? total / (1 + IVA_PERCENT / 100) : total;
    const impuestos = total - subtotal;

    if (elSub)   elSub.textContent   = `$${fmt(subtotal)}`;
    if (elImp)   elImp.textContent   = `$${fmt(impuestos)}`;
    if (elTotal) elTotal.textContent = `$${fmt(total)}`;
};

// ── Limpiar orden ────────────────────────────────────────────────────────
// Deja la orden en blanco: artículos, packs, el pedido web que se estaba despachando y
// su pago, y las reservas de stock. Una sola copia para "Limpiar orden" y para después
// de facturar.
export const vaciarOrden = () => {
    cart.clear();
    packsEnOrden.clear();
    pedidoWebActivo = null;
    pagoWebActivo   = null;
    liberarReservasPos();
    renderCarrito();
    sincronizarBotonCliente();
};

// ── Drag & Drop (mouse + touch) ──────────────────────────────────────────
const _dropHighlight = (on) => {
    dropZone?.classList.toggle('ring-2',             on);
    dropZone?.classList.toggle('ring-gh-primary/40', on);
    dropZone?.classList.toggle('ring-inset',         on);
};

const _sobreDropZone = (clientX, clientY) => {
    const r = dropZone?.getBoundingClientRect();
    return r && clientX >= r.left && clientX <= r.right &&
                clientY >= r.top  && clientY <= r.bottom;
};

// La grilla mezcla prendas y bultos, así que lo arrastrado se identifica por tipo+id
// y no por el id pelado: dos cosas distintas caen en la misma zona.
const _cargaArrastre = (card) => card.dataset.dragTipo === 'pack'
    ? `pack:${card.dataset.pack}`
    : `producto:${card.id.replace('product-', '')}`;

const _soltarEnOrden = (carga) => {
    const sep  = carga.indexOf(':');
    const tipo = carga.slice(0, sep);
    const id   = carga.slice(sep + 1);
    if (tipo === 'pack') { agregarPackAOrden(id); return; }
    const p = productosEnPantalla.get(id);
    if (p) addToCart(p);
};

export const bindDragEnCatalogo = () => {
    catalogoPos?.querySelectorAll('.product-card-individual[draggable="true"]').forEach(card => {
        // mostrarPacks() puede llamar acá sobre tarjetas ya enlazadas; sin esta marca
        // un mismo drop agregaría el bulto dos veces.
        if (card.dataset.dragBound) return;
        card.dataset.dragBound = '1';

        // ── Eventos mouse (desktop) ──────────────────────────────────────
        card.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', _cargaArrastre(card));
            e.dataTransfer.effectAllowed = 'copy';
            card.classList.add('opacity-50', 'scale-95');
        });
        card.addEventListener('dragend', () => {
            card.classList.remove('opacity-50', 'scale-95');
        });

        // ── Eventos touch (móvil / tablet) ───────────────────────────────
        let ghost     = null;
        let dragging  = false;
        let cardRect  = null;
        let t0x = 0, t0y = 0;

        const touchCleanup = () => {
            ghost?.remove(); ghost = null;
            dragging = false; cardRect = null;
            card.classList.remove('opacity-50', 'scale-95');
            _dropHighlight(false);
        };

        card.addEventListener('touchstart', (e) => {
            const t = e.touches[0];
            t0x = t.clientX; t0y = t.clientY;
        }, { passive: true });

        card.addEventListener('touchmove', (e) => {
            const t = e.touches[0];

            // Iniciar drag solo tras superar el umbral de movimiento (10 px)
            if (!dragging) {
                if (Math.hypot(t.clientX - t0x, t.clientY - t0y) < 10) return;
                dragging = true;
                cardRect = card.getBoundingClientRect();
                ghost    = card.cloneNode(true);
                ghost.style.cssText = [
                    'position:fixed',
                    `width:${cardRect.width}px`,
                    `top:${t.clientY - cardRect.height / 2}px`,
                    `left:${t.clientX - cardRect.width  / 2}px`,
                    'opacity:.75', 'pointer-events:none', 'z-index:9999',
                    'transform:scale(.92)', 'border-radius:1rem',
                    'box-shadow:0 8px 30px rgba(0,0,0,.2)', 'transition:none'
                ].join(';');
                document.body.appendChild(ghost);
                card.classList.add('opacity-50', 'scale-95');
            }

            e.preventDefault();
            ghost.style.top  = `${t.clientY - cardRect.height / 2}px`;
            ghost.style.left = `${t.clientX - cardRect.width  / 2}px`;
            _dropHighlight(_sobreDropZone(t.clientX, t.clientY));
        }, { passive: false });

        card.addEventListener('touchend', (e) => {
            if (!dragging) return;
            const t    = e.changedTouches[0];
            const over = _sobreDropZone(t.clientX, t.clientY);
            touchCleanup();
            if (over) _soltarEnOrden(_cargaArrastre(card));
        }, { passive: true });

        card.addEventListener('touchcancel', touchCleanup, { passive: true });
    });
};

export function iniciarOrden() {
    cartList?.addEventListener('scroll', actualizarScrollHint);

    cartScrollHint?.addEventListener('click', () => {
        cartList?.scrollBy({ top: cartList.clientHeight * 0.6, behavior: 'smooth' });
    });

    window.__posCajaEnCuadre = (valor) => {
        cajaEnCuadre = !!valor;
        pintarBloqueoCuadre();
        // Un oyente que falle no puede dejar a los siguientes sin enterarse: si el modal
        // de cobro no se bloqueara por un error acá, quedaría un botón de cobrar vivo.
        oyentesCuadre.forEach((fn) => { try { fn(); } catch (e) { console.error('cuadre:', e); } });
    };

    renderPedidosWebBanner();
    if (idPedidoWebDesdeUrl) {
        cargarPedidoWebEnCarrito(idPedidoWebDesdeUrl);
        const url = new URL(window.location.href);
        url.searchParams.delete('cargarPedido');
        window.history.replaceState({}, '', url);
    }

    window.__recargarPedidosWebPendientes = async () => {
        try {
            const res  = await fetch('/store/json/pedidos-web/pendientes');
            const data = await res.json();
            if (data.success) {
                pedidosWebPendientesLocal = data.pedidos;
                renderPedidosWebBanner();
            }
        } catch (_) {}
    };

    document.getElementById('btn-clear-cart')?.addEventListener('click', async () => {
        if (!cart.size && !packsEnOrden.size) return;
        const { isConfirmed } = await Swal.fire({
            title: '¿Limpiar orden?',
            text: 'Se eliminarán todos los productos de la orden.',
            icon: 'warning',
            showCancelButton:  true,
            confirmButtonText: 'Sí, limpiar',
            cancelButtonText:  'Cancelar',
            confirmButtonColor: '#EC5FA3'
        });
        if (isConfirmed) {
            vaciarOrden();
            // El pedido vuelve a estar disponible y el resto se re-habilita.
            renderPedidosWebBanner();
        }
    });

    // ── Agregar desde catálogo (click en botón) ──────────────────────────────
    catalogoPos?.addEventListener('click', (e) => {
        const btn = e.target.closest('.btn-agregar-pedido');
        if (!btn || btn.disabled) return;
        const p = productosEnPantalla.get(btn.dataset.id);
        if (p) addToCart(p);
    });

    // Eventos drop para mouse (el touch los maneja en touchend)
    dropZone?.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        _dropHighlight(true);
    });
    dropZone?.addEventListener('dragleave', (e) => {
        if (!dropZone.contains(e.relatedTarget)) _dropHighlight(false);
    });
    dropZone?.addEventListener('drop', (e) => {
        e.preventDefault();
        _dropHighlight(false);
        _soltarEnOrden(e.dataTransfer.getData('text/plain'));
    });

    // Render inicial (carrito vacío)
    renderCarrito();
}
