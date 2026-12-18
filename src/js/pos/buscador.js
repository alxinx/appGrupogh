// Punto de venta · buscador: búsqueda por SKU, nombre o serial, catálogo en pantalla y
// packs por código de etiqueta.

import { escaparHtml as esc } from '../escaparHtml.js';
import { tituloLista as tc } from '../../../helpers/textoLista.js';
import { addToCart, bindDragEnCatalogo, bloqueadoPorCuadre, bloqueadoPorPedidoWeb, fmt, packsEnOrden, renderCarrito } from './orden.js';
import { bloquearSiSinCaja } from './bloqueoFacturacion.js';

export const inputCodigo    = document.getElementById('codigo');
export const catalogoPos    = document.getElementById('catalogo-pos');
const posEscena      = document.getElementById('pos-escena');
const autoAddToggle  = document.getElementById('auto-add-toggle');
let   buscarTimer    = null;

const setEscena = (visible) => {
    if (!posEscena) return;
    if (visible) {
        posEscena.style.opacity  = '1';
        posEscena.style.height   = '';
        posEscena.style.overflow = '';
    } else {
        posEscena.style.opacity  = '0';
        posEscena.style.height   = '0';
        posEscena.style.overflow = 'hidden';
    }
};

// Productos actualmente visibles en pantalla (lookup para carrito)
export const productosEnPantalla = new Map();

// Anima las tarjetas con stagger al aparecer. Recibe qué tarjetas animar: al cargar
// más resultados solo entran las nuevas, si no toda la grilla parpadearía de nuevo.
const animarTarjetas = (tarjetas) => {
    (tarjetas || catalogoPos?.querySelectorAll('.product-card-individual') || []).forEach((card, i) => {
        card.style.opacity   = '0';
        card.style.transform = 'translateY(10px)';
        card.style.transition = 'opacity 0.22s ease, transform 0.22s ease';
        setTimeout(() => {
            card.style.opacity   = '1';
            card.style.transform = 'translateY(0)';
        }, i * 55);
    });
};

const renderTarjetaProducto = (p) => {
    const precioM = parseFloat(p.precioVentaMayorista).toLocaleString('es-CO', { maximumFractionDigits: 0 });
    const precioD = parseFloat(p.precioVentaPublicoFinal).toLocaleString('es-CO', { maximumFractionDigits: 0 });
    const modalId = `modal-producto-${p.idProducto}`;
    const sinStock = !p.stock || p.stock <= 0;
    // "Sin stock" y "sin stock ACÁ" son situaciones distintas: en la segunda el vendedor
    // puede pedir un traslado en vez de perder la venta. Antes las dos decían lo mismo.
    const hayEnOtras = sinStock && (p.stockOtrasTiendas || 0) > 0;
    const textoStock = !sinStock ? `${p.stock} en stock`
                     : hayEnOtras ? 'Sin stock en esta tienda'
                     : 'Sin stock';
    // Ámbar y no rojo cuando existe en otra sede: no es un callejón sin salida.
    const claseBadge = !sinStock ? 'bg-white/80 text-gh-primaryHover'
                     : hayEnOtras ? 'bg-amber-100 text-amber-700'
                     : 'bg-red-100 text-red-500';

    return `
    <div
        id="product-${p.idProducto}"
        class="product-card product-card-individual group cursor-pointer ${sinStock ? 'opacity-50' : ''}"
        data-name="${esc(p.nombreProducto)}"
        data-codigo="${esc(p.sku)}"
        data-modal-target="${modalId}"
        data-drag-tipo="producto"
        draggable="${sinStock ? 'false' : 'true'}"
    >
        <div class="relative aspect-[4/5] rounded-[1rem] overflow-hidden mb-4 bg-gray-50 shadow-sm">
            <img
                src="${p.imagen}"
                alt="${p.nombreProducto}"
                class="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700"
                loading="lazy"
                onerror="this.src='/img/image-default.webp'"
            >
            <span class="absolute bottom-4 left-3 px-3 py-1.5 ${claseBadge} backdrop-blur-sm text-[10px] font-bold uppercase rounded-xl shadow-sm border border-white/20"
                  ${hayEnOtras ? `title="Hay ${p.stockOtrasTiendas} unidades en otras tiendas"` : ''}>
                ${textoStock}
            </span>
        </div>
        <h3 class="font-bold text-gray-900 truncate px-2 text-sm md:text-base">${tc(p.nombreProducto)}</h3>
        <p class="text-xs text-gray-500 mb-4 px-2 flex items-center">
            <i class="fi-rr-rectangle-barcode pr-2 text-slate-400"></i>
            <span class="font-mono">${p.sku}</span>
        </p>
        <div class="flex items-center justify-between px-2 mb-4">
            <div class="flex flex-col">
                <span class="text-[10px] text-slate-400 font-bold uppercase">X Mayor</span>
                <span class="font-bold text-lg text-gray-900">$${precioM}</span>
            </div>
            <div class="flex flex-col text-right">
                <span class="text-[10px] text-slate-400 font-bold uppercase">Al Detal</span>
                <span class="font-bold text-lg text-gh-primary">$${precioD}</span>
            </div>
        </div>
        <button
            data-id="${p.idProducto}"
            class="btn-agregar-pedido w-full h-11 ${sinStock ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-gh-primary/10 text-gh-primary cursor-pointer hover:bg-gh-primary hover:text-white'} rounded-2xl flex items-center justify-center gap-2 transition-all active:scale-95 shadow-sm"
            ${sinStock ? 'disabled' : ''}
        >
            <i class="fi-rr-add-document"></i>
            <span class="font-bold text-sm">${textoStock === '1 en stock' || !sinStock ? 'Agregar al pedido' : textoStock}</span>
        </button>
    </div>`;
};

// Bultos cuyo código empieza por lo escrito. Devuelve [] ante cualquier problema: si
// la búsqueda de packs falla, la pantalla sigue mostrando el "sin resultados" normal.
const buscarPacks = async (q) => {
    try {
        const res  = await fetch(`/store/json/pos/pack?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        return data.success ? (data.packs || []) : [];
    } catch (_) {
        return [];
    }
};

// Tarjeta de un pack en la grilla. Es la MISMA tarjeta que la de una prenda —misma
// caja 4/5, mismo badge, mismo bloque de dos precios, mismo botón— porque el cajero
// busca en una sola grilla y no debe reaprender dónde mirar. Solo cambia lo que de
// verdad es distinto: el avatar de bulto en vez de una foto (no hay una foto honesta
// de un paquete cerrado) sobre el rosa suave de marca.
const renderTarjetaPack = (pack) => {
    const unidades     = pack.unidades || 1;
    const precioPack   = fmt(pack.total);
    // Lo que el cliente pregunta siempre: "¿a cómo me sale cada prenda?".
    const precioPrenda = fmt(pack.total / unidades);
    const esResiduo    = pack.tipo === 'RESIDUO';

    return `
    <div
        id="pack-${esc(pack.idPack)}"
        class="product-card product-card-individual group cursor-pointer"
        data-pack="${esc(pack.idPack)}"
        data-drag-tipo="pack"
        data-name="Paquete ${esc(pack.codigoEtiqueta)}"
        data-codigo="${esc(pack.codigoEtiqueta)}"
        draggable="true"
        title="Doble clic para ver qué trae · arrástralo a la orden"
    >
        <div class="relative aspect-[4/5] rounded-[1rem] overflow-hidden mb-4 bg-gh-primarySoft/50 shadow-sm flex items-center justify-center">
            <img
                src="/img/avatars/pack.webp"
                alt="Paquete ${esc(pack.codigoEtiqueta)}"
                class="w-3/5 h-3/5 object-contain group-hover:scale-110 transition-transform duration-700"
                loading="lazy"
            >
            <span class="absolute bottom-4 left-3 px-3 py-1.5 bg-white/80 text-gh-primaryHover backdrop-blur-sm text-[10px] font-bold uppercase rounded-xl shadow-sm border border-white/20">
                ${unidades} prendas
            </span>
            ${esResiduo ? `<span class="absolute top-3 right-3 px-2.5 py-1 bg-amber-100 text-amber-700 text-[10px] font-bold uppercase rounded-xl shadow-sm">Residuo</span>` : ''}
        </div>
        <h3 class="font-bold text-gray-900 truncate px-2 text-sm md:text-base">Paquete Lote ${esc(pack.numLote)}</h3>
        <p class="text-xs text-gray-500 mb-4 px-2 flex items-center">
            <i class="fi-rr-rectangle-barcode pr-2 text-slate-400"></i>
            <span class="font-mono">${esc(pack.codigoEtiqueta)}</span>
        </p>
        <div class="flex items-center justify-between px-2 mb-4">
            <div class="flex flex-col">
                <span class="text-[10px] text-slate-400 font-bold uppercase">Paquete</span>
                <span class="font-bold text-lg text-gray-900">$${precioPack}</span>
            </div>
            <div class="flex flex-col text-right">
                <span class="text-[10px] text-slate-400 font-bold uppercase">Por prenda</span>
                <span class="font-bold text-lg text-gh-primary">$${precioPrenda}</span>
            </div>
        </div>
        <button
            type="button"
            data-pack="${esc(pack.idPack)}"
            class="btn-agregar-pack w-full h-11 bg-gh-primary/10 text-gh-primary cursor-pointer hover:bg-gh-primary hover:text-white rounded-2xl flex items-center justify-center gap-2 transition-all active:scale-95 shadow-sm"
        >
            <i class="fi-rr-add-document"></i>
            <span class="font-bold text-sm">Agregar paquete</span>
        </button>
    </div>`;
};

// Los packs de la última búsqueda, para no volver a pedirlos al agregar o al ver detalle.
const packsEnPantalla = new Map();

export const agregarPackAOrden = (idPack) => {
    const pack = packsEnPantalla.get(idPack);
    if (!pack) return;
    if (bloquearSiSinCaja() || bloqueadoPorCuadre() || bloqueadoPorPedidoWeb('agregar paquetes')) return;
    if (packsEnOrden.has(pack.idPack)) {
        window.showToast?.(`El paquete ${pack.codigoEtiqueta} ya está en la orden`, 'warning');
        return;
    }
    packsEnOrden.set(pack.idPack, pack);
    window.showToast?.(`Paquete ${pack.codigoEtiqueta} agregado (${pack.unidades} prendas)`, 'success');
    renderCarrito();
};

// Doble clic: qué trae el bulto y cuánto vale entero. Es la pregunta que el cajero
// necesita responderle al cliente antes de venderlo, y no cabe en la tarjeta. Cada
// prenda se lista como en el resto del POS —foto, nombre, referencia— para que el
// cajero pueda confirmar contra lo que tiene en el mostrador sin abrir el paquete.
export const verDetallePack = (idPack) => {
    const pack = packsEnPantalla.get(idPack);
    if (!pack) return;

    const filas = pack.lineas.map(l => `
        <div style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid #f1f5f9;text-align:left;">
            <img src="${esc(l.imagen)}" alt=""
                 onerror="this.src='/img/image-default.webp'"
                 style="width:44px;height:55px;flex:none;object-fit:cover;border-radius:10px;background:#f8fafc;">
            <div style="flex:1;min-width:0;">
                <p style="margin:0;font-size:13.5px;font-weight:700;color:#1f2430;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(tc(l.nombreProducto))}</p>
                <p style="margin:3px 0 0;font-size:11.5px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${esc(l.sku)}</p>
            </div>
            <div style="flex:none;text-align:right;">
                <p style="margin:0;font-size:13.5px;font-weight:800;color:#1f2430;line-height:1.3;">${l.cantidad} und</p>
                <p style="margin:3px 0 0;font-size:11.5px;color:#94a3b8;white-space:nowrap;">$${fmt(l.precioMayorista)} c/u</p>
            </div>
        </div>`).join('');

    const chip = (texto) => `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#FDE7F2;color:#E24C95;font-size:11px;font-weight:700;">${esc(texto)}</span>`;

    Swal.fire({
        title: `Paquete ${pack.codigoEtiqueta}`,
        html: `
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin:0 0 14px;">
                ${chip(`Lote ${pack.numLote}`)}
                ${chip(`${pack.unidades} prendas`)}
                ${chip(`${pack.lineas.length} referencias`)}
                ${pack.tipo === 'RESIDUO' ? `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#FEF3C7;color:#B45309;font-size:11px;font-weight:700;">Residuo</span>` : ''}
            </div>
            <div style="max-height:46vh;overflow-y:auto;border-top:1px solid #f1f5f9;">${filas}</div>
            <div style="display:flex;align-items:baseline;justify-content:space-between;padding:14px 2px 0;">
                <span style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:#94a3b8;">Total del paquete</span>
                <span style="font-size:20px;font-weight:800;color:#1f2430;">$${fmt(pack.total)}</span>
            </div>
            <p style="margin:4px 0 0;text-align:right;font-size:11.5px;color:#94a3b8;">
                Precio mayorista · $${fmt(pack.total / (pack.unidades || 1))} por prenda
            </p>`,
        width: '34rem',
        showCancelButton: true,
        confirmButtonText: 'Agregar a la orden',
        cancelButtonText: 'Cerrar',
        reverseButtons: true,
        confirmButtonColor: '#EC5FA3'
    }).then(r => { if (r.isConfirmed) agregarPackAOrden(idPack); });
};

const mostrarPacks = (packs) => {
    resetPaginacion();
    packsEnPantalla.clear();
    packs.forEach(p => packsEnPantalla.set(p.idPack, p));
    catalogoPos.innerHTML = packs.map(renderTarjetaPack).join('');
    setEscena(false);
    animarTarjetas();

    // El doble clic (y el doble tap) los atiende el handler global de tarjetas,
    // que ya distingue paquete de prenda: acá solo va el botón.
    catalogoPos.querySelectorAll('.btn-agregar-pack').forEach(btn => {
        btn.addEventListener('click', (e) => { e.stopPropagation(); agregarPackAOrden(btn.dataset.pack); });
    });

    // Un bulto se arrastra igual que una prenda: en tablet es la forma natural de
    // despachar, y era la única cosa que la tarjeta de pack no sabía hacer.
    bindDragEnCatalogo();
};

// ── Buscador pegado y compacto ──────────────────────────────────────────────
// El buscador queda fijo arriba (sticky en el pug) porque es donde escribe el lector de
// barras: con la grilla larga y el campo fuera de pantalla, un escaneo entraba a ciegas.
// Al bajar se encoge para devolverle a las tarjetas el espacio que ocupa.
const columnaScroll = catalogoPos?.closest('.overflow-y-auto');
const cajaBuscador  = document.getElementById('pos-buscador');
const extraBuscador = document.getElementById('pos-buscador-extra');

const compactarBuscador = (compacto) => {
    if (!cajaBuscador) return;
    cajaBuscador.classList.toggle('p-6', !compacto);
    cajaBuscador.classList.toggle('p-3', compacto);
    inputCodigo?.classList.toggle('h-16',    !compacto);
    inputCodigo?.classList.toggle('text-4xl', !compacto);
    inputCodigo?.classList.toggle('h-11',     compacto);
    inputCodigo?.classList.toggle('text-xl',  compacto);
    extraBuscador?.classList.toggle('mt-4', !compacto);
    extraBuscador?.classList.toggle('pt-3', !compacto);
    extraBuscador?.classList.toggle('mt-2',  compacto);
    extraBuscador?.classList.toggle('pt-2',  compacto);
};

// Una búsqueda nueva devuelve la columna arriba: si no, se busca otra cosa y se queda
// mirando la mitad de una grilla que ya se renovó.
const subirCatalogo = () => columnaScroll?.scrollTo({ top: 0, behavior: 'smooth' });

// ── Paginación del catálogo ("ver más") ─────────────────────────────────────
// La grilla muestra 8 tarjetas: son las que caben sin scroll y las que el vendedor
// alcanza a mirar de un vistazo. Pero un término amplio como "body" tiene cientos de
// coincidencias, y el que no aparece ahí antes no existía para el POS. Esto le da
// salida al resto sin mandarle cientos de fotos de una a la tablet.
const paginaCatalogo = { q: '', offset: 0, hayMas: false, cargando: false, autoCargar: false };
let observadorMas = null;

const resetPaginacion = () => {
    observadorMas?.disconnect();
    observadorMas = null;
    document.getElementById('pos-ver-mas')?.remove();
    paginaCatalogo.q = '';
    paginaCatalogo.offset = 0;
    paginaCatalogo.hayMas = false;
    paginaCatalogo.autoCargar = false;
};

const filaVerMas = (contenido) => `
    <div id="pos-ver-mas" class="col-span-3 flex justify-center py-2">${contenido}</div>`;

const botonVerMas = () => filaVerMas(`
    <button type="button" id="btn-ver-mas"
            class="w-full sm:w-auto px-6 h-11 bg-white text-gh-primaryHover font-bold text-sm rounded-2xl shadow-sm flex items-center justify-center gap-2 transition-all active:scale-95 hover:bg-gh-primary hover:text-white cursor-pointer">
        <i class="fi-rr-angle-small-down"></i>
        Ver más resultados
    </button>`);

const cargarMasProductos = async () => {
    if (!catalogoPos || !paginaCatalogo.hayMas || paginaCatalogo.cargando) return;
    paginaCatalogo.cargando = true;
    observadorMas?.disconnect();

    const fila = document.getElementById('pos-ver-mas');
    if (fila) fila.innerHTML = `
        <span class="flex items-center gap-2 py-2 text-sm text-gray-400">
            <i class="fi fi-rr-spinner animate-spin"></i> Cargando más...
        </span>`;

    try {
        const res  = await fetch(`/store/json/pos/buscar?q=${encodeURIComponent(paginaCatalogo.q)}&offset=${paginaCatalogo.offset}`);
        const data = await res.json();
        if (!data.success) throw new Error();

        data.productos.forEach(p => productosEnPantalla.set(p.idProducto, p));
        paginaCatalogo.offset    += data.productos.length;
        paginaCatalogo.hayMas     = !!data.hayMas;
        // A partir del primer "ver más" el operador ya dijo que quiere seguir viendo:
        // de ahí en adelante basta con llegar al final de la grilla.
        paginaCatalogo.autoCargar = true;

        document.getElementById('pos-ver-mas')?.remove();
        catalogoPos.insertAdjacentHTML('beforeend', data.productos.map(renderTarjetaProducto).join(''));
        // Solo las que acaban de entrar: las anteriores ya están en su sitio.
        const todas  = catalogoPos.querySelectorAll('.product-card-individual');
        const nuevas = [...todas].slice(todas.length - data.productos.length);
        animarTarjetas(nuevas);
        bindDragEnCatalogo();
    } catch {
        // La página no se pierde: el botón vuelve para reintentar desde el mismo offset.
        window.showToast?.('No se pudieron cargar más productos', 'error');
    } finally {
        paginaCatalogo.cargando = false;
        montarVerMas();
    }
};

// La primera página extra siempre es un clic: en una pantalla alta la fila puede quedar
// visible sin scrollear y el observador encadenaría cargas que nadie pidió. Después del
// primer clic sí se carga solo al llegar al final, que es lo que se espera de una
// grilla larga. El botón nunca desaparece: en tablet el dedo llega antes que el scroll.
const montarVerMas = () => {
    observadorMas?.disconnect();
    observadorMas = null;
    document.getElementById('pos-ver-mas')?.remove();
    if (!catalogoPos || !paginaCatalogo.hayMas) return;

    catalogoPos.insertAdjacentHTML('beforeend', botonVerMas());
    const fila = document.getElementById('pos-ver-mas');
    fila?.querySelector('#btn-ver-mas')?.addEventListener('click', cargarMasProductos);

    if (paginaCatalogo.autoCargar && 'IntersectionObserver' in window && fila) {
        observadorMas = new IntersectionObserver((entradas) => {
            if (entradas.some(e => e.isIntersecting)) cargarMasProductos();
        }, { rootMargin: '220px' });
        observadorMas.observe(fila);
    }
};

const buscarProductos = async (q) => {
    if (!catalogoPos) return;
    setEscena(false);
    resetPaginacion();
    subirCatalogo();
    catalogoPos.innerHTML = `
        <div class="col-span-3 flex items-center justify-center py-12 text-gray-400">
            <i class="fi fi-rr-spinner animate-spin text-2xl mr-3"></i>
            Buscando...
        </div>`;
    try {
        const res  = await fetch(`/store/json/pos/buscar?q=${encodeURIComponent(q)}&offset=0`);
        const data = await res.json();
        if (!data.success) throw new Error();

        if (!data.productos.length) {
            productosEnPantalla.clear();

            // Puede ser el código de una etiqueta. Se buscan los bultos cuyo código
            // EMPIECE por lo escrito: con el código completo devuelve uno solo —así el
            // escaneo sigue funcionando— y con los primeros dígitos, todos los de esa
            // dosificación, como tarjetas.
            const packs = await buscarPacks(q);
            if (packs.length === 1 && autoAddToggle?.checked && packs[0].codigoEtiqueta.toUpperCase() === q.toUpperCase()) {
                packsEnPantalla.set(packs[0].idPack, packs[0]);
                agregarPackAOrden(packs[0].idPack);
                limpiarBusqueda();
                return;
            }
            if (packs.length) { mostrarPacks(packs); return; }

            catalogoPos.innerHTML = `
                <div class="col-span-3 flex flex-col items-center justify-center py-12 text-gray-400 gap-2">
                    <i class="fi fi-rr-search text-3xl"></i>
                    <span>Sin resultados para "<strong>${q}</strong>"</span>
                </div>`;
            return;
        }

        productosEnPantalla.clear();
        data.productos.forEach(p => productosEnPantalla.set(p.idProducto, p));

        // Auto-add: 1 resultado con stock + toggle activo → agrega y limpia
        if (data.productos.length === 1 && autoAddToggle?.checked) {
            const unico = data.productos[0];
            if (unico.stock > 0) {
                addToCart(unico);
                limpiarBusqueda();
                return;
            }
        }

        catalogoPos.innerHTML = data.productos.map(renderTarjetaProducto).join('');
        setEscena(false);
        animarTarjetas();
        bindDragEnCatalogo();

        paginaCatalogo.q      = q;
        paginaCatalogo.offset = data.productos.length;
        paginaCatalogo.hayMas = !!data.hayMas;
        montarVerMas();
    } catch {
        catalogoPos.innerHTML = `
            <div class="col-span-3 text-center py-12 text-red-400">Error al buscar productos.</div>`;
    }
};

const limpiarCatalogo = () => {
    resetPaginacion();
    subirCatalogo();
    compactarBuscador(false);
    productosEnPantalla.clear();
    if (catalogoPos) catalogoPos.innerHTML = '';
    setEscena(true);
};

// Deja el buscador como recién abierto el POS.
//
// Al facturar se vaciaba el carrito pero no esto: quedaban en pantalla las tarjetas de
// la búsqueda anterior, con su botón "Agregar al pedido" vivo. El operador que atiende
// al siguiente cliente ve productos que no son de esta orden y un clic de más los mete
// en la venta nueva sin que nadie lo note hasta el cuadre.
//
// El `clearTimeout` no es de adorno: si la venta se confirma dentro de los 350 ms del
// debounce, la búsqueda pendiente dispara DESPUÉS de limpiar y vuelve a pintar todo.
export const limpiarBusqueda = () => {
    clearTimeout(buscarTimer);
    if (inputCodigo) inputCodigo.value = '';
    limpiarCatalogo();
    // Best-effort: la ventana de impresión de la tirilla se lleva el foco. Cuando se
    // cierra, el lector de barras tiene que escribir donde corresponde.
    inputCodigo?.focus();
};

export function iniciarBuscador() {
    if (columnaScroll) {
        // Histéresis: compacta a los 60px y solo vuelve a expandirse por debajo de 20. Con un
        // único umbral, el propio cambio de alto mueve el scroll y el buscador titila.
        let compacto = false;
        columnaScroll.addEventListener('scroll', () => {
            const y = columnaScroll.scrollTop;
            if (!compacto && y > 60)      { compacto = true;  compactarBuscador(true); }
            else if (compacto && y < 20)  { compacto = false; compactarBuscador(false); }
        }, { passive: true });
    }

    if (inputCodigo) {
        // Búsqueda con debounce para escritura manual
        inputCodigo.addEventListener('input', () => {
            clearTimeout(buscarTimer);
            const q = inputCodigo.value.trim();
            if (!q) { limpiarCatalogo(); return; }
            buscarTimer = setTimeout(() => buscarProductos(q), 350);
        });

        // Enter / lector de barras: dispara inmediatamente sin esperar debounce.
        //
        // El campo se vacía ACÁ MISMO, antes de llamar a buscarProductos — no después de
        // que resuelva. buscarProductos es async (hace un fetch); si el operador vuelve a
        // pasar la MISMA etiqueta en menos de medio segundo, el segundo lector empieza a
        // escribir mientras el primer fetch todavía está en el aire, y como el campo seguía
        // mostrando "COD0001" (el limpiarBusqueda() de más abajo recién corre cuando el
        // fetch termina), las dos lecturas quedaban pegadas: "COD0001COD0001", una sola
        // búsqueda que no encuentra nada. Vaciando antes de lanzar el fetch, cada lectura
        // le escribe a un campo vacío y dispara su propio Enter — dos búsquedas
        // independientes de "COD0001", cada una agrega la prenda una vez.
        inputCodigo.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            clearTimeout(buscarTimer);
            const q = inputCodigo.value.trim();
            inputCodigo.value = '';
            if (q) buscarProductos(q);
        });
    }
}
