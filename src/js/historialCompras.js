import { escaparHtml as esc } from './escaparHtml.js';

// Historial de compras (admin/insumos/compra/historial). Búsqueda + tipo + estado y
// paginación de servidor (window.generarPaginacion, src/js/paginador.js): nada se trae
// completo de una. Los estados y sus colores llegan de la vista (ESTADOS_ORDEN de
// helpers/ordenesCompra.js), no se repiten acá.
(function () {
    const seccion      = document.getElementById('historial-compras');
    const tabla        = document.getElementById('tabla-historial');
    const contador     = document.getElementById('contador-historial');
    const inputBuscar  = document.getElementById('busqueda-historial');
    const grupoTipo    = document.getElementById('filtro-tipo-historial');
    const grupoEstado  = document.getElementById('filtro-estado-historial');
    if (!seccion || !tabla) return;

    const leerJson = (texto) => { try { return JSON.parse(texto || '[]'); } catch { return []; } };
    const ESTADOS = new Map(leerJson(seccion.dataset.estados).map(e => [e.valor, e]));
    const TIPOS   = new Map(leerJson(seccion.dataset.tipos).map(t => [t.valor, t.etiqueta]));
    // El camino de una orden de compra; cancelada queda fuera (corta el camino).
    const CAMINO = ['borrador', 'enviada', 'confirmada', 'en_transito', 'recibida'];
    const COLUMNAS = 6;

    let paginaActual = 1;
    let tipo = '';
    let estado = '';

    const money = (n) => `$ ${Math.round(n).toLocaleString('es-CO')}`;
    const fecha = (iso) => new Date(iso).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Bogota' });
    const iniciales = (nombre) => String(nombre || '')
        .split(/\s+/).filter(p => /[\p{L}\p{N}]/u.test(p)).slice(0, 2)
        .map(p => p[0].toUpperCase()).join('') || '?';

    const filaMensaje = (icono, titulo, texto, tono = 'text-slate-300') => `
        <tr><td colspan="${COLUMNAS}" class="px-6 py-14">
            <div class="flex flex-col items-center text-center gap-2">
                <i class="fi ${icono} text-2xl ${tono}"></i>
                <span class="text-sm font-semibold text-slate-500">${titulo}</span>
                ${texto ? `<span class="text-xs text-slate-400">${texto}</span>` : ''}
            </div>
        </td></tr>`;

    // Badge del estado + en qué punto del camino va (cinco tramos; cancelada no lo lleva).
    const estadoHtml = (valor) => {
        const e = ESTADOS.get(valor) || { etiqueta: valor, dot: 'bg-slate-400', fondo: 'bg-slate-50', texto: 'text-slate-700', borde: 'border-slate-200' };
        const badge = `<span class="table-badge ${e.fondo} ${e.texto} ${e.borde}"><span class="table-badge-dot ${e.dot}"></span>${esc(e.etiqueta)}</span>`;
        const paso = CAMINO.indexOf(valor);
        if (paso < 0) return badge;
        const tramos = CAMINO.map((_, i) => `<span class="h-1 w-4 rounded-full ${i <= paso ? e.dot : 'bg-slate-200'}"></span>`).join('');
        return `<div class="flex flex-col gap-1.5 items-start">${badge}
            <span class="flex gap-0.5" title="Paso ${paso + 1} de ${CAMINO.length}" aria-label="Paso ${paso + 1} de ${CAMINO.length}">${tramos}</span></div>`;
    };

    const origenHtml = (o) => o.origen === 'sistema'
        ? `<span class="inline-flex items-center gap-2 text-xs font-semibold text-violet-600">
               <span class="w-7 h-7 rounded-full bg-violet-50 flex items-center justify-center"><i class="fi fi-rr-robot text-[11px]"></i></span>Sistema</span>`
        : `<span class="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
               <span class="w-7 h-7 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold flex items-center justify-center">${esc(iniciales(o.autorizadoPor))}</span>${esc(o.autorizadoPor || 'Operador')}</span>`;

    const filaHtml = (o) => {
        const url = `/admin/insumos/compra/${encodeURIComponent(o.idOrdenCompra)}`;
        const etiquetaTipo = o.tipo === 'cotizacion'
            ? `<span class="text-[10px] font-bold uppercase tracking-wide text-violet-600 bg-violet-50 px-1.5 py-0.5 rounded">${o.esCotizacionGrupo ? 'Cotización agrupada' : esc(TIPOS.get(o.tipo) || 'Cotización')}</span>`
            : '';
        return `
            <tr class="border-b border-slate-100 last:border-0 hover:bg-gh-primarySoft/40 transition-colors cursor-pointer" data-href="${url}">
                <td class="py-3.5 px-5 whitespace-nowrap">
                    <div class="flex items-center gap-2">
                        <span class="font-bold text-slate-800">${esc(o.numeroOrden)}</span>${etiquetaTipo}
                    </div>
                    <div class="text-xs text-slate-400 mt-0.5">${fecha(o.fecha)}</div>
                </td>
                <td class="py-3.5 px-5">
                    <div class="flex items-center gap-3 min-w-[180px]">
                        <span class="w-9 h-9 rounded-full bg-gh-primarySoft text-gh-primaryHover text-xs font-bold flex items-center justify-center flex-shrink-0">${esc(iniciales(o.proveedor))}</span>
                        <span class="font-semibold text-slate-700">${esc(o.proveedor)}</span>
                    </div>
                </td>
                <td class="py-3.5 px-5">${estadoHtml(o.estado)}</td>
                <td class="py-3.5 px-5 text-right whitespace-nowrap">
                    <div class="text-[15px] font-bold tabular-nums text-slate-900">${money(o.total)}</div>
                    <div class="text-xs text-slate-400 tabular-nums">${o.nItems === 1 ? '1 ítem' : `${o.nItems} ítems`}</div>
                </td>
                <td class="py-3.5 px-5 hidden lg:table-cell whitespace-nowrap">${origenHtml(o)}</td>
                <td class="py-3.5 px-5">
                    <div class="flex items-center justify-end gap-2">
                        <a href="${url}/pdf" target="_blank" rel="noopener" title="Ver PDF" aria-label="Ver PDF de ${esc(o.numeroOrden)}"
                           class="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 flex items-center justify-center hover:text-gh-primaryHover hover:border-gh-primary transition-colors">
                            <i class="fi fi-rr-file-pdf text-sm"></i>
                        </a>
                        <a href="${url}" class="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-gh-primarySoft text-gh-primaryHover text-xs font-bold hover:bg-gh-primary hover:text-white transition-colors">
                            Ver <i class="fi fi-rr-angle-small-right text-xs"></i>
                        </a>
                    </div>
                </td>
            </tr>`;
    };

    const pintarFilas = (ordenes) => {
        if (ordenes.length) { tabla.innerHTML = ordenes.map(filaHtml).join(''); return; }
        const hayFiltro = inputBuscar?.value.trim() || tipo || estado;
        tabla.innerHTML = hayFiltro
            ? filaMensaje('fi-rr-search', 'Ninguna orden coincide con el filtro', 'Prueba con otra búsqueda o quita un filtro.')
            : filaMensaje('fi-rr-shopping-cart', 'Todavía no hay órdenes de compra', 'Las órdenes y cotizaciones aparecen aquí apenas se crean.');
    };

    const pintarConteos = (conteo = {}) => {
        const total = Object.values(conteo).reduce((a, n) => a + n, 0);
        grupoEstado?.querySelectorAll('[data-n-estado]').forEach(el => {
            const n = el.dataset.nEstado ? (conteo[el.dataset.nEstado] || 0) : total;
            el.textContent = n.toLocaleString('es-CO');
        });
    };

    const marcar = (grupo, atributo, valor) => grupo?.querySelectorAll('button').forEach(b =>
        b.setAttribute('aria-pressed', String(b.dataset[atributo] === valor)));

    const cargar = async () => {
        tabla.style.opacity = '0.5';
        try {
            const params = new URLSearchParams({ busqueda: inputBuscar?.value || '', tipo, estado, pagina: paginaActual });
            const r = await fetch(`/admin/insumos/compra/historial/json?${params}`);
            const data = await r.json();
            if (!data.success) throw new Error(data.mensaje);

            pintarFilas(data.ordenes);
            pintarConteos(data.conteoPorEstado);
            contador.textContent = data.totalRegistros === 1 ? '1 orden' : `${data.totalRegistros.toLocaleString('es-CO')} órdenes`;

            window.generarPaginacion?.('#paginacion-historial', data.totalPaginas, data.paginaActual, (nuevaPagina) => {
                paginaActual = nuevaPagina;
                cargar();
            });
        } catch (e) {
            console.error(e);
            tabla.innerHTML = filaMensaje('fi-rr-cloud-disabled', 'No se pudo cargar el historial', 'Revisa tu conexión y recarga la página.', 'text-rose-300');
        } finally {
            tabla.style.opacity = '1';
        }
    };

    const filtrar = () => { paginaActual = 1; cargar(); };

    // Toda la fila abre la orden; los enlaces de la fila (PDF, Ver) hacen lo suyo.
    tabla.addEventListener('click', (ev) => {
        if (ev.target.closest('a, button')) return;
        const fila = ev.target.closest('tr[data-href]');
        if (!fila) return;
        if (ev.metaKey || ev.ctrlKey) window.open(fila.dataset.href, '_blank');
        else location.href = fila.dataset.href;
    });

    let timer;
    inputBuscar?.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(filtrar, 300); });
    grupoTipo?.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-tipo]');
        if (!b || b.dataset.tipo === tipo) return;
        tipo = b.dataset.tipo;
        marcar(grupoTipo, 'tipo', tipo);
        filtrar();
    });
    grupoEstado?.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-estado]');
        if (!b || b.dataset.estado === estado) return;
        estado = b.dataset.estado;
        marcar(grupoEstado, 'estado', estado);
        filtrar();
    });

    // Se puede llegar ya filtrado: "Ver historial" de un proveedor en el perfil de un insumo
    // abre /admin/insumos/compra/historial?busqueda=<razón social>.
    const busquedaInicial = new URLSearchParams(location.search).get('busqueda');
    if (busquedaInicial && inputBuscar) inputBuscar.value = busquedaInicial;

    cargar();
})();
