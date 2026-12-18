// Punto de venta · la ventana de detalle de un producto o pack del catálogo.

import { sanearHtml } from '../sanearHtml.js';
import { productosEnPantalla, verDetallePack } from './buscador.js';
import { addToCart } from './orden.js';

const modal         = document.getElementById('modal-detalle-producto');
const mainImg       = document.getElementById('mdp-main-image');
const elNombre      = document.getElementById('mdp-nombre');
const elDesc        = document.getElementById('mdp-descripcion');
const elTallas      = document.getElementById('mdp-tallas');
const elColores     = document.getElementById('mdp-colores');
const elMayor       = document.getElementById('mdp-precio-mayor');
const elDetal       = document.getElementById('mdp-precio-detal');
const elStockBadge  = document.getElementById('mdp-stock-badge');
const elStockIcon   = document.getElementById('mdp-stock-icon');
const elStockTexto  = document.getElementById('mdp-stock-texto');
const elTiendas     = document.getElementById('mdp-tiendas');
const qtyInput      = document.getElementById('mdp-qty');
const btnQtyMinus   = document.getElementById('mdp-qty-minus');
const btnQtyPlus    = document.getElementById('mdp-qty-plus');
const btnAgregar    = document.getElementById('mdp-btn-agregar');
const btnTrasladar  = document.getElementById('mdp-btn-trasladar');

let mdpImagenes       = [];
let mdpIdx            = 0;
let mdpProductoActual = null;
let mdpStockLocal     = 0;

const tipoIcono = { 'Punto de venta': 'fi-rr-shop', 'Bodega': 'fi-rr-box', 'Transito': 'fi-rr-truck', 'web': 'fi-rr-globe' };

const setQty = (v) => {
    const val = Math.max(1, Math.min(v, mdpStockLocal || 1));
    qtyInput.value = val;
};

const actualizarEstadoStock = (stockLocal) => {
    mdpStockLocal = stockLocal;
    const haStock = stockLocal > 0;

    if (haStock) {
        elStockBadge.className = 'flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold mb-4 bg-green-50 text-green-700';
        elStockIcon.className  = 'fi fi-rr-check-circle text-base';
        elStockTexto.textContent = `${stockLocal} unidad${stockLocal === 1 ? '' : 'es'} disponible${stockLocal === 1 ? '' : 's'} en esta tienda`;
    } else {
        elStockBadge.className = 'flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold mb-4 bg-red-50 text-red-500';
        elStockIcon.className  = 'fi fi-rr-cross-circle text-base';
        elStockTexto.textContent = 'Sin existencias en esta tienda';
    }

    qtyInput.max        = stockLocal;
    qtyInput.disabled   = !haStock;
    btnQtyMinus.disabled  = !haStock;
    btnQtyPlus.disabled   = !haStock;
    btnAgregar.disabled   = !haStock;
    btnTrasladar.disabled = !haStock;
    setQty(1);
};

const mostrarImagen = (i) => {
    mdpIdx = i;
    mainImg.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180, easing: 'ease-in-out' });
    mainImg.src = mdpImagenes[mdpIdx];
};

const cerrar = () => {
    modal?.classList.add('hidden');
    modal?.classList.remove('flex');
    mdpProductoActual = null;
};

const abrir = async (idProducto) => {
    if (!modal) return;

    // Datos básicos inmediatos desde productosEnPantalla
    const basico = productosEnPantalla.get(idProducto);
    if (basico) {
        elNombre.textContent = basico.nombreProducto;
        elDesc.textContent   = '';
        elTallas.innerHTML   = '';
        elColores.innerHTML  = '';
        elTiendas.innerHTML  = '<p class="text-xs text-slate-400 italic">Cargando...</p>';
        elMayor.textContent  = `$${parseFloat(basico.precioVentaMayorista).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;
        elDetal.textContent  = `$${parseFloat(basico.precioVentaPublicoFinal).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;
        mdpImagenes          = [basico.imagen];
        mdpIdx               = 0;
        mainImg.src          = basico.imagen;
        mdpProductoActual    = basico;
        actualizarEstadoStock(basico.stock || 0);
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    modal.querySelector('.bg-white')?.animate(
        [{ transform: 'scale(0.95)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 200, easing: 'ease-out' }
    );

    // Fetch completo de detalles
    try {
        const res  = await fetch(`/store/json/pos/producto/${idProducto}`);
        const data = await res.json();
        if (!data.success) {
            elTiendas.innerHTML = '<p class="text-xs text-red-400 italic">Error al cargar disponibilidad</p>';
            return;
        }
        const p = data.producto;

        elNombre.textContent = p.nombre;
        // Se guarda con formato (negrita, listas): se pinta saneado, no como texto con
        // las etiquetas a la vista.
        elDesc.innerHTML     = sanearHtml(p.descripcion || '');
        elMayor.textContent  = `$${p.precioMayor.toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;
        elDetal.textContent  = `$${p.precioDetal.toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;

        if (p.imagenes.length) { mdpImagenes = p.imagenes; mostrarImagen(0); }

        elTallas.innerHTML = p.tallas.length
            ? p.tallas.map(t => `<button class="px-4 py-1.5 border border-slate-100 rounded-xl text-xs font-bold cursor-default hover:border-gh-primary hover:text-gh-primary transition-all">${t}</button>`).join('')
            : '<span class="text-xs text-slate-300 italic">—</span>';

        elColores.innerHTML = p.colores.length
            ? p.colores.map(c => `<div class="w-7 h-7 rounded-full border-2 border-white shadow-sm cursor-default" style="background-color:${c.codigo}" title="${c.valor}"></div>`).join('')
            : '<span class="text-xs text-slate-300 italic">—</span>';

        actualizarEstadoStock(p.stockLocal);

        // Lista de tiendas con stock
        if (p.stockPorTienda.length) {
            elTiendas.innerHTML = p.stockPorTienda.map(t => {
                const icono = tipoIcono[t.tipo] || 'fi-rr-store';
                const badge = t.esLocal
                    ? 'bg-gh-primary/10 text-gh-primary border-gh-primary/20'
                    : 'bg-slate-50 text-slate-600 border-slate-100';
                return `
                <div class="flex items-center justify-between px-3 py-2 rounded-xl border ${badge}">
                    <div class="flex items-center gap-2">
                        <i class="fi ${icono} text-sm"></i>
                        <span class="text-xs font-semibold">${t.nombre}${t.esLocal ? ' <span class="text-[9px] font-bold uppercase opacity-60">esta tienda</span>' : ''}</span>
                    </div>
                    <span class="text-xs font-black">${t.stock} uds.</span>
                </div>`;
            }).join('');
        } else {
            elTiendas.innerHTML = '<p class="text-xs text-slate-300 italic">Sin stock en ninguna tienda</p>';
        }
    } catch {
        elTiendas.innerHTML = '<p class="text-xs text-red-400 italic">Error al cargar disponibilidad</p>';
    }
};

// ── Doble tap en tarjeta (touch) ──────────────────────────────────────────
let _lastTapTarget = null;
let _lastTapTime   = 0;

export function iniciarDetalleProducto() {
    // ── Qty controls ─────────────────────────────────────────────────────────
    btnQtyMinus?.addEventListener('click', () => setQty(parseInt(qtyInput.value) - 1));
    btnQtyPlus?.addEventListener('click',  () => setQty(parseInt(qtyInput.value) + 1));
    qtyInput?.addEventListener('input', () => setQty(parseInt(qtyInput.value) || 1));

    // ── Agregar al carrito desde el modal ─────────────────────────────────────
    btnAgregar?.addEventListener('click', () => {
        if (!mdpProductoActual || !mdpStockLocal) return;
        const qty = parseInt(qtyInput.value) || 1;
        addToCart(mdpProductoActual, qty);
        cerrar();
    });

    // ── Trasladar → perfil del producto (tiene flujo de traslado) ────────────
    btnTrasladar?.addEventListener('click', () => {
        if (!mdpProductoActual) return;
        window.location.href = `/store/inventario/perfilProducto/${mdpProductoActual.idProducto}`;
    });

    // ── Doble clic en tarjeta (mouse) ────────────────────────────────────────
    // Un paquete comparte la clase de tarjeta con una prenda, pero NO este modal:
    // el de producto muestra fotos, stock por tienda y traslado, cosas que no
    // existen para un bulto cerrado. Le corresponde su propio detalle.
    document.addEventListener('dblclick', (e) => {
        if (e.target.closest('.btn-agregar-pedido') || e.target.closest('.btn-agregar-pack')) return;
        const tarjeta = e.target.closest('.product-card-individual');
        if (!tarjeta) return;
        if (tarjeta.dataset.dragTipo === 'pack') { verDetallePack(tarjeta.dataset.pack); return; }
        const idProducto = tarjeta.id.replace('product-', '');
        if (idProducto) abrir(idProducto);
    });
    document.addEventListener('touchend', (e) => {
        if (e.target.closest('.btn-agregar-pedido') || e.target.closest('.btn-agregar-pack')) return;
        const tarjeta = e.target.closest('.product-card-individual');
        if (!tarjeta) return;
        const ahora = Date.now();
        if (tarjeta === _lastTapTarget && ahora - _lastTapTime < 300) {
            e.preventDefault(); // evitar zoom nativo del doble tap
            _lastTapTarget = null;
            _lastTapTime   = 0;
            if (tarjeta.dataset.dragTipo === 'pack') { verDetallePack(tarjeta.dataset.pack); return; }
            const idProducto = tarjeta.id.replace('product-', '');
            if (idProducto) abrir(idProducto);
        } else {
            _lastTapTarget = tarjeta;
            _lastTapTime   = ahora;
        }
    }, { passive: false });

    // ── Clicks generales ─────────────────────────────────────────────────────
    document.addEventListener('click', (e) => {
        if (!modal || modal.classList.contains('hidden')) return;
        if (e.target === modal || e.target.closest('.btn-close-modal')) { cerrar(); return; }
        if (e.target.closest('.btn-prev-image')) { mostrarImagen((mdpIdx - 1 + mdpImagenes.length) % mdpImagenes.length); return; }
        if (e.target.closest('.btn-next-image')) { mostrarImagen((mdpIdx + 1) % mdpImagenes.length); return; }
    });

    // ── Escape ────────────────────────────────────────────────────────────────
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) cerrar();
    });
}
