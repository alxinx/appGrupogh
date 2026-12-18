// Punto de venta · no se sale de la pantalla con una orden a medias.

import { cart, packsEnOrden, totalQtyEnOrden } from './orden.js';

export function iniciarGuardNavegacion() {
    // Cierre / recarga de pestaña → dialog nativo del browser
    window.addEventListener('beforeunload', (e) => {
        if (!cart.size && !packsEnOrden.size) return;
        e.preventDefault();
        e.returnValue = '';
    });

    // Navegación por links internos → SweetAlert
    document.addEventListener('click', async (e) => {
        const link = e.target.closest('a[href]');
        if (!link) return;
        const href = link.getAttribute('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript')) return;
        if (!cart.size && !packsEnOrden.size) return;

        e.preventDefault();

        const totalItems = totalQtyEnOrden();
        const { isConfirmed } = await Swal.fire({
            icon: 'warning',
            title: '¿Salir del POS?',
            html: `Tienes <strong>${totalItems} unidad${totalItems === 1 ? '' : 'es'}</strong> en la orden actual.<br>Si sales ahora <strong>se perderá</strong> el progreso de esta venta.`,
            showCancelButton: true,
            confirmButtonText: 'Sí, salir',
            cancelButtonText: 'Quedarme',
            confirmButtonColor: '#EC5FA3',
            cancelButtonColor: '#6b7280',
            reverseButtons: true
        });

        if (isConfirmed) window.location.href = href;
    });

    // Estado inicial del bloqueo. El evento SSE solo alcanza a quien ya estaba conectado;
    // una terminal que abre el POS después de que empezó el cuadre tiene que enterarse
    // igual, y por eso se consulta al cargar.
    fetch('/store/storebehivors/caja/cuadre/estado')
        .then(r => r.json())
        .then(d => { if (d.success) window.__posCajaEnCuadre(d.enCuadre); })
        .catch(() => {});
}
