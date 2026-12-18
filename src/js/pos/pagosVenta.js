// Punto de venta · los medios de pago de la ventana "Finalizar venta": efectivo,
// transferencias, tarjetas y crédito, sus filas, el resumen y el botón de cobrar.

import { tituloLista as tc } from '../../../helpers/textoLista.js';
import { calcularSubtotal, creditoTiendaValido, creditoTiendaVerificando, empleadoActual, reiniciarCreditoTienda, reiniciarVendedor } from './finalizarVenta.js';
import { cajaEnCuadre, fmt, pagoWebActivo } from './orden.js';

let transferenciasData        = [];
let tarjetaData               = [];
let creditoData               = [];
// Cada fila es su propio pago, no "la fila de esta entidad": dos transferencias
// distintas por Nequi (dos recibos, $100.000 entre las dos) son dos filas con la
// misma entidad, no una sola. La clave del Map ahora es un id de fila (rowId), y
// cada valor guarda también idEntidad — para saber, al quitar una fila, si el chip
// se queda sin ninguna y hay que apagarle el resaltado.
export const entidadesActivas        = new Map(); // transferencia: rowId -> { idEntidad, nombre }
export const entidadesActivasTarjeta = new Map(); // tarjeta:       rowId -> { idEntidad, nombre }
export const entidadesActivasCredito = new Map(); // credito:       rowId -> { idEntidad, nombre }
let contadorFilaPago = 0;

// Reactiva/apaga el resaltado de un chip según si le queda alguna fila abierta.
const actualizarChipActivo = (grupo, idEntidad, mapa, clases) => {
    const chip = document.querySelector(`.fv-banco-chip[data-grupo="${grupo}"][data-id="${idEntidad}"]`);
    if (!chip) return;
    const activo = [...mapa.values()].some(v => v.idEntidad === idEntidad);
    clases.forEach(c => chip.classList.toggle(c, activo));
};

// ── Entidades ──────────────────────────────────────────────────────────
// Muestra u oculta cada tarjeta de método según haya entidades de ese tipo.
// Va aparte a propósito: pintarPagoWeb las oculta al facturar un pedido web, y en la
// venta siguiente hay que restituirlas. Si esto viviera solo dentro del fetch, el
// camino de cache saldría antes de tocarlas y los métodos quedarían ocultos hasta
// recargar la página.
const aplicarVisibilidadMetodos = () => {
    const tarjetas = [
        ['fv-metodo-transferencia', transferenciasData],
        ['fv-metodo-tarjeta',       tarjetaData],
        ['fv-metodo-credito',       creditoData]
    ];
    for (const [id, datos] of tarjetas) {
        document.getElementById(id)?.classList.toggle('hidden', datos.length === 0);
    }
};

export const cargarEntidades = async () => {
    if (transferenciasData.length || tarjetaData.length || creditoData.length) {
        aplicarVisibilidadMetodos();
        renderTransferencias();
        renderTarjeta();
        renderCredito();
        return;
    }
    try {
        const res  = await fetch('/store/json/entidades');
        const data = await res.json();
        if (data.success) {
            transferenciasData = data.entidades.filter(e => e.tipoEntidad === 'Banco' || e.tipoEntidad === 'Billetera Virtual');
            tarjetaData        = data.entidades.filter(e => e.tipoEntidad === 'Tarjeta Credito');
            creditoData        = data.entidades.filter(e => e.tipoEntidad === 'Entidad Crediticia');
            aplicarVisibilidadMetodos();
            renderTransferencias();
            renderTarjeta();
            renderCredito();
        }
    } catch (e) {
        console.error('cargarEntidades:', e);
    }
};

const renderTransferencias = () => {
    const chips = document.getElementById('fv-bancos-chips');
    if (!chips) return;
    chips.innerHTML = transferenciasData.map(b => `
        <button type="button"
            class="fv-banco-chip px-3 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:border-blue-400 hover:text-blue-600 transition-all cursor-pointer"
            data-id="${b.idEntidad}" data-nombre="${b.nombreEntidad}" data-grupo="transferencia">
            ${tc(b.nombreEntidad)}
        </button>`).join('');
};

const renderTarjeta = () => {
    const chips = document.getElementById('fv-tarjeta-chips');
    if (!chips) return;
    chips.innerHTML = tarjetaData.map(b => `
        <button type="button"
            class="fv-banco-chip px-3 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:border-purple-400 hover:text-purple-600 transition-all cursor-pointer"
            data-id="${b.idEntidad}" data-nombre="${b.nombreEntidad}" data-grupo="tarjeta">
            ${tc(b.nombreEntidad)}
        </button>`).join('');
};

const renderCredito = () => {
    const chips = document.getElementById('fv-credito-chips');
    if (!chips) return;
    chips.innerHTML = creditoData.map(b => `
        <button type="button"
            class="fv-banco-chip px-3 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700 hover:border-orange-400 hover:text-orange-600 transition-all cursor-pointer"
            data-id="${b.idEntidad}" data-nombre="${b.nombreEntidad}" data-grupo="credito">
            ${tc(b.nombreEntidad)}
        </button>`).join('');
};

// ── Rows por entidad ───────────────────────────────────────────────────
// Un clic en el chip SIEMPRE agrega una fila nueva — ya no reemplaza ni bloquea
// repetir la misma entidad, para poder registrar dos transferencias distintas por
// el mismo banco/billetera. Cada fila tiene su propio botón de quitar.
export const calcularTransferencia = () => {
    let suma = 0;
    entidadesActivas.forEach((_, rowId) => {
        suma += window.parseMoney?.(document.getElementById(`fv-tr-monto-${rowId}`)?.value) ?? 0;
    });
    return suma;
};

export const añadirRowEntidad = (idEntidad, nombre) => {
    const contenedor = document.getElementById('fv-transferencia-rows');
    if (!contenedor) return;
    const rowId = `${idEntidad}-${contadorFilaPago++}`;
    entidadesActivas.set(rowId, { idEntidad, nombre });
    const row = document.createElement('div');
    row.id        = `fv-tr-row-${rowId}`;
    row.className = 'flex gap-2 items-center p-2 bg-white rounded-xl border border-blue-100';
    row.innerHTML = `
        <span class="text-[10px] font-black text-blue-600 uppercase tracking-wide w-20 flex-shrink-0 truncate">${nombre}</span>
        <div class="relative flex-[3]">
            <span class="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm pointer-events-none">$</span>
            <input id="fv-tr-monto-${rowId}" type="text" inputmode="numeric"
                   placeholder="Monto"
                   class="w-full pl-6 pr-2 h-9 bg-gray-50 border border-gray-100 rounded-lg text-right font-black text-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400/30 focus:border-blue-300">
        </div>
        <input id="fv-tr-ref-${rowId}" type="text"
               placeholder="Ref."
               class="w-28 flex-none h-9 bg-gray-50 border border-gray-100 rounded-lg px-2 text-sm font-semibold text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400/30 focus:border-blue-300">
        <button type="button" data-row="${rowId}" data-grupo="transferencia" class="fv-quitar-fila flex-none w-7 h-7 flex items-center justify-center text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer">
            <i class="fi-rr-cross-small"></i>
        </button>`;
    contenedor.appendChild(row);
    window.initMoneyInput?.(document.getElementById(`fv-tr-monto-${rowId}`));
    document.getElementById(`fv-tr-monto-${rowId}`)?.addEventListener('input', () => { checkExcesoMonto(`fv-tr-monto-${rowId}`); actualizarResumenPagos(); });
    document.getElementById(`fv-tr-ref-${rowId}`)?.addEventListener('input', actualizarResumenPagos);
    // Pre-rellenar con el restante
    const montoTr = document.getElementById(`fv-tr-monto-${rowId}`);
    if (montoTr) { const r = calcularRestante(); if (r > 0) { montoTr.value = fmtMoney(r); actualizarResumenPagos(); } }
};

export const quitarRowEntidad = (rowId) => {
    const info = entidadesActivas.get(rowId);
    document.getElementById(`fv-tr-row-${rowId}`)?.remove();
    entidadesActivas.delete(rowId);
    if (info) actualizarChipActivo('transferencia', info.idEntidad, entidadesActivas, ['border-blue-400', 'text-blue-600', 'bg-blue-50']);
    actualizarResumenPagos();
};

// ── Rows por tarjeta ───────────────────────────────────────────────────
export const calcularTarjeta = () => {
    let suma = 0;
    entidadesActivasTarjeta.forEach((_, rowId) => {
        suma += window.parseMoney?.(document.getElementById(`fv-ta-monto-${rowId}`)?.value) ?? 0;
    });
    return suma;
};

export const añadirRowTarjeta = (idEntidad, nombre) => {
    const contenedor = document.getElementById('fv-tarjeta-rows');
    if (!contenedor) return;
    const rowId = `${idEntidad}-${contadorFilaPago++}`;
    entidadesActivasTarjeta.set(rowId, { idEntidad, nombre });
    const row = document.createElement('div');
    row.id        = `fv-ta-row-${rowId}`;
    row.className = 'flex gap-2 items-center p-2 bg-white rounded-xl border border-purple-100';
    row.innerHTML = `
        <span class="text-[10px] font-black text-purple-600 uppercase tracking-wide w-20 flex-shrink-0 truncate">${nombre}</span>
        <div class="relative flex-[3]">
            <span class="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm pointer-events-none">$</span>
            <input id="fv-ta-monto-${rowId}" type="text" inputmode="numeric"
                   placeholder="Monto"
                   class="w-full pl-6 pr-2 h-9 bg-gray-50 border border-gray-100 rounded-lg text-right font-black text-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-purple-400/30 focus:border-purple-300">
        </div>
        <input id="fv-ta-ref-${rowId}" type="text"
               placeholder="Ref."
               class="w-28 flex-none h-9 bg-gray-50 border border-gray-100 rounded-lg px-2 text-sm font-semibold text-gray-800 focus:outline-none focus:ring-2 focus:ring-purple-400/30 focus:border-purple-300">
        <button type="button" data-row="${rowId}" data-grupo="tarjeta" class="fv-quitar-fila flex-none w-7 h-7 flex items-center justify-center text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer">
            <i class="fi-rr-cross-small"></i>
        </button>`;
    contenedor.appendChild(row);
    window.initMoneyInput?.(document.getElementById(`fv-ta-monto-${rowId}`));
    document.getElementById(`fv-ta-monto-${rowId}`)?.addEventListener('input', () => { checkExcesoMonto(`fv-ta-monto-${rowId}`); actualizarResumenPagos(); });
    document.getElementById(`fv-ta-ref-${rowId}`)?.addEventListener('input', actualizarResumenPagos);
    // Pre-rellenar con el restante
    const montoTa = document.getElementById(`fv-ta-monto-${rowId}`);
    if (montoTa) { const r = calcularRestante(); if (r > 0) { montoTa.value = fmtMoney(r); actualizarResumenPagos(); } }
};

export const quitarRowTarjeta = (rowId) => {
    const info = entidadesActivasTarjeta.get(rowId);
    document.getElementById(`fv-ta-row-${rowId}`)?.remove();
    entidadesActivasTarjeta.delete(rowId);
    if (info) actualizarChipActivo('tarjeta', info.idEntidad, entidadesActivasTarjeta, ['border-purple-400', 'text-purple-600', 'bg-purple-50']);
    actualizarResumenPagos();
};

// ── Rows por entidad crediticia ────────────────────────────────────────
export const calcularCredito = () => {
    let suma = 0;
    entidadesActivasCredito.forEach((_, rowId) => {
        suma += window.parseMoney?.(document.getElementById(`fv-cr-monto-${rowId}`)?.value) ?? 0;
    });
    return suma;
};

export const añadirRowCredito = (idEntidad, nombre) => {
    const contenedor = document.getElementById('fv-credito-rows');
    if (!contenedor) return;
    const rowId = `${idEntidad}-${contadorFilaPago++}`;
    entidadesActivasCredito.set(rowId, { idEntidad, nombre });
    const row = document.createElement('div');
    row.id        = `fv-cr-row-${rowId}`;
    row.className = 'flex gap-2 items-center p-2 bg-white rounded-xl border border-orange-100';
    row.innerHTML = `
        <span class="text-[10px] font-black text-orange-600 uppercase tracking-wide w-20 flex-shrink-0 truncate">${nombre}</span>
        <div class="relative flex-[3]">
            <span class="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm pointer-events-none">$</span>
            <input id="fv-cr-monto-${rowId}" type="text" inputmode="numeric"
                   placeholder="Monto"
                   class="w-full pl-6 pr-2 h-9 bg-gray-50 border border-gray-100 rounded-lg text-right font-black text-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400/30 focus:border-orange-300">
        </div>
        <input id="fv-cr-ref-${rowId}" type="text"
               placeholder="Ref."
               class="w-28 flex-none h-9 bg-gray-50 border border-gray-100 rounded-lg px-2 text-sm font-semibold text-gray-800 focus:outline-none focus:ring-2 focus:ring-orange-400/30 focus:border-orange-300">
        <button type="button" data-row="${rowId}" data-grupo="credito" class="fv-quitar-fila flex-none w-7 h-7 flex items-center justify-center text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer">
            <i class="fi-rr-cross-small"></i>
        </button>`;
    contenedor.appendChild(row);
    window.initMoneyInput?.(document.getElementById(`fv-cr-monto-${rowId}`));
    document.getElementById(`fv-cr-monto-${rowId}`)?.addEventListener('input', () => { checkExcesoMonto(`fv-cr-monto-${rowId}`); actualizarResumenPagos(); });
    document.getElementById(`fv-cr-ref-${rowId}`)?.addEventListener('input', actualizarResumenPagos);
    // Pre-rellenar con el restante
    const montoCr = document.getElementById(`fv-cr-monto-${rowId}`);
    if (montoCr) { const r = calcularRestante(); if (r > 0) { montoCr.value = fmtMoney(r); actualizarResumenPagos(); } }
};

export const quitarRowCredito = (rowId) => {
    const info = entidadesActivasCredito.get(rowId);
    document.getElementById(`fv-cr-row-${rowId}`)?.remove();
    entidadesActivasCredito.delete(rowId);
    if (info) actualizarChipActivo('credito', info.idEntidad, entidadesActivasCredito, ['border-orange-400', 'text-orange-600', 'bg-orange-50']);
    actualizarResumenPagos();
};

// El color del borde de cada medio de pago cuando su acordeón está abierto. Una sola
// lista para abrirlo (togglePago) y para apagarlo al empezar otra venta (resetearPagos).
const COLOR_METODO = {
    'efectivo':       'border-green-200',
    'credito-tienda': 'border-pink-200',
    'transferencia':  'border-blue-200',
    'tarjeta':        'border-purple-200',
    'credito':        'border-orange-200',
};

// ── Reset pagos ────────────────────────────────────────────────────────
export const resetearPagos = () => {
    // Cerrar acordeones, apagar el color de su tarjeta y esconder su recuadro del resumen:
    // la venta anterior no deja ni "TRANSFERENCIA $0" ni una tarjeta resaltada.
    Object.entries(COLOR_METODO).forEach(([m, color]) => {
        document.getElementById(`fv-${m}-body`)?.classList.add('hidden');
        document.getElementById(`fv-${m}-chevron`)?.classList.remove('rotate-180');
        document.getElementById(`fv-metodo-${m}`)?.classList.replace(color, 'border-transparent');
        document.getElementById(`fv-caja-${m}`)?.classList.add('hidden');
    });
    // Limpiar campos fijos
    ['fv-efectivo-monto', 'fv-credito-tienda-monto'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    const cambio = document.getElementById('fv-efectivo-cambio');
    if (cambio) cambio.textContent = '$0';
    reiniciarCreditoTienda();
    reiniciarVendedor();
    // Limpiar rows de transferencia
    entidadesActivas.clear();
    const rows = document.getElementById('fv-transferencia-rows');
    if (rows) rows.innerHTML = '';
    // Limpiar rows de tarjeta
    entidadesActivasTarjeta.clear();
    const rowsTa = document.getElementById('fv-tarjeta-rows');
    if (rowsTa) rowsTa.innerHTML = '';
    // Limpiar rows de crédito
    entidadesActivasCredito.clear();
    const rowsCred = document.getElementById('fv-credito-rows');
    if (rowsCred) rowsCred.innerHTML = '';
    // Desactivar chips visualmente
    document.querySelectorAll('.fv-banco-chip').forEach(c => {
        c.disabled = false;
        c.classList.remove(
            'border-blue-400',   'text-blue-600',   'bg-blue-50',
            'border-purple-400', 'text-purple-600', 'bg-purple-50',
            'border-orange-400', 'text-orange-600', 'bg-orange-50',
            'opacity-40', 'cursor-not-allowed'
        );
        c.classList.add('cursor-pointer');
    });
    // Resetear recuadros resumen y botón
    ['fv-resumen-efectivo-val', 'fv-resumen-transferencia-val', 'fv-resumen-tarjeta-val', 'fv-resumen-credito-val'].forEach(id => {
        const el = document.getElementById(id); if (el) el.textContent = '$0';
    });
    const btn = document.getElementById('btn-procesar-pago');
    if (btn) {
        btn.disabled  = true;
        btn.className = 'flex items-center gap-3 px-8 py-3.5 bg-gray-200 text-gray-400 rounded-2xl font-bold transition-all cursor-not-allowed';
    }
};

// ── Acordeón ───────────────────────────────────────────────────────────
export const togglePago = (metodo) => {
    const activeColor = COLOR_METODO[metodo];
    const body    = document.getElementById(`fv-${metodo}-body`);
    const chevron = document.getElementById(`fv-${metodo}-chevron`);
    const card    = document.getElementById(`fv-metodo-${metodo}`);
    if (!body) return;
    const isOpen  = !body.classList.contains('hidden');
    body.classList.toggle('hidden', isOpen);
    if (chevron) chevron.classList.toggle('rotate-180', !isOpen);
    if (card) {
        card.classList.toggle(activeColor, !isOpen);
        card.classList.toggle('border-transparent', isOpen);
    }
};

// ── Resumen de pagos + activación del botón ───────────────────────────
export const leerMonto = (id) => window.parseMoney?.(document.getElementById(id)?.value) ?? 0;

export const fmtMoney = (n) => n > 0 ? new Intl.NumberFormat('es-CO').format(n) : '';

export const calcularRestante = () => Math.max(0,
    calcularSubtotal()
    - leerMonto('fv-efectivo-monto')
    - leerMonto('fv-credito-tienda-monto')
    - calcularTransferencia()
    - calcularTarjeta()
    - calcularCredito()
);

// Si la suma total supera el valor de la orden, limpia el campo que lo causó
const checkExcesoMonto = (elId) => {
    const total = calcularSubtotal();
    if (total <= 0) return;
    const suma = leerMonto('fv-efectivo-monto') + leerMonto('fv-credito-tienda-monto') + calcularTransferencia() + calcularTarjeta() + calcularCredito();
    if (suma > total) {
        const el = document.getElementById(elId);
        if (el) el.value = '';
    }
};

export const actualizarResumenPagos = () => {
    const efectivo      = leerMonto('fv-efectivo-monto');
    const creditoTienda = leerMonto('fv-credito-tienda-monto');
    const transferencia = calcularTransferencia();
    const tarjeta       = calcularTarjeta();
    const credito       = calcularCredito();
    const pagoEnLinea   = pagoWebActivo?.valor || 0;
    const suma          = efectivo + creditoTienda + transferencia + tarjeta + credito + pagoEnLinea;
    const total         = calcularSubtotal();

    const elEf = document.getElementById('fv-resumen-efectivo-val');
    const elCt = document.getElementById('fv-resumen-credito-tienda-val');
    const elTr = document.getElementById('fv-resumen-transferencia-val');
    const elTa = document.getElementById('fv-resumen-tarjeta-val');
    const elCr = document.getElementById('fv-resumen-credito-val');
    if (elEf) elEf.textContent = `$${fmt(efectivo)}`;
    if (elCt) elCt.textContent = `$${fmt(creditoTienda)}`;
    if (elTr) elTr.textContent = `$${fmt(transferencia)}`;
    if (elTa) elTa.textContent = `$${fmt(tarjeta)}`;
    if (elCr) elCr.textContent = `$${fmt(credito)}`;

    // Un recuadro solo se ve si tiene plata — cinco cajas en $0 todo el tiempo era
    // puro ruido visual.
    const cajas = [
        ['fv-caja-efectivo',        efectivo],
        ['fv-caja-credito-tienda',  creditoTienda],
        ['fv-caja-transferencia',   transferencia],
        ['fv-caja-tarjeta',         tarjeta],
        ['fv-caja-credito',         credito]
    ];
    cajas.forEach(([id, valor]) => {
        document.getElementById(id)?.classList.toggle('hidden', valor <= 0);
    });

    // Referencia obligatoria para transferencias, tarjeta y crédito
    const refsOk = [...entidadesActivas.keys()].every(id => {
        const monto = window.parseMoney?.(document.getElementById(`fv-tr-monto-${id}`)?.value) ?? 0;
        if (monto === 0) return true;
        return (document.getElementById(`fv-tr-ref-${id}`)?.value?.trim().length ?? 0) > 0;
    });
    const refsTaOk = [...entidadesActivasTarjeta.keys()].every(id => {
        const monto = window.parseMoney?.(document.getElementById(`fv-ta-monto-${id}`)?.value) ?? 0;
        if (monto === 0) return true;
        return (document.getElementById(`fv-ta-ref-${id}`)?.value?.trim().length ?? 0) > 0;
    });
    const refsCrOk = [...entidadesActivasCredito.keys()].every(id => {
        const monto = window.parseMoney?.(document.getElementById(`fv-cr-monto-${id}`)?.value) ?? 0;
        if (monto === 0) return true;
        return (document.getElementById(`fv-cr-ref-${id}`)?.value?.trim().length ?? 0) > 0;
    });

    const btn    = document.getElementById('btn-procesar-pago');
    if (!btn) return;
    // `!cajaEnCuadre` va en la misma condición y no en un apagado aparte: cualquier
    // tecleo en un monto vuelve a pasar por acá, y un apagado suelto lo revertiría.
    // `!creditoTiendaVerificando && creditoTiendaValido`: mientras se confirma el
    // cupo contra el servidor, o si no alcanza, el botón se queda apagado — no
    // alcanza con que la suma cierre en el navegador.
    const activo = !cajaEnCuadre && total > 0 && suma >= total && refsOk && refsTaOk && refsCrOk
        && empleadoActual !== null && !creditoTiendaVerificando && creditoTiendaValido;
    btn.disabled  = !activo;
    btn.className = activo
        ? 'flex items-center gap-3 px-8 py-3.5 bg-gh-primaryHover text-white rounded-2xl font-bold shadow-lg shadow-gh-primary/30 hover:brightness-110 transition-all active:scale-95 cursor-pointer'
        : 'flex items-center gap-3 px-8 py-3.5 bg-gray-200 text-gray-400 rounded-2xl font-bold transition-all cursor-not-allowed';

    // Bloquear TODOS los chips si el total ya está cubierto — antes solo se
    // bloqueaban los inactivos (para no impedir ajustar la entidad ya elegida),
    // pero ahora un clic siempre agrega una fila nueva, activa o no: con la orden
    // ya cubierta ($300.000 factura, $200.000 efectivo + $50.000 Nequi + $50.000
    // Nequi), un tercer clic en Nequi (u otra entidad cualquiera) seguía agregando
    // una fila de más. Quitar una fila con el × de abajo sí sigue libre siempre.
    const totalCubierto = total > 0 && suma >= total;
    document.querySelectorAll('.fv-banco-chip').forEach(chip => {
        const bloquear = totalCubierto;
        chip.disabled = bloquear;
        chip.classList.toggle('opacity-40',        bloquear);
        chip.classList.toggle('cursor-not-allowed', bloquear);
        chip.classList.toggle('cursor-pointer',    !bloquear);
    });
};

export function iniciarPagosVenta() {
    // ── Efectivo: cambio + resumen ─────────────────────────────────────────
    document.getElementById('fv-efectivo-monto')?.addEventListener('input', () => {
        checkExcesoMonto('fv-efectivo-monto');
        const monto  = leerMonto('fv-efectivo-monto');
        const total  = calcularSubtotal();
        const cambio = Math.max(0, monto - total);
        const elCambio = document.getElementById('fv-efectivo-cambio');
        if (elCambio) elCambio.textContent = `$${fmt(cambio)}`;
        actualizarResumenPagos();
    });
}
