// Punto de venta · si se puede facturar: sin permiso o sin caja abierta, avisa y frena.

// Devuelve true y muestra Swal si no se puede facturar; false si puede continuar.
export const bloquearSiSinCaja = () => {
    if (window.__PUEDE_FACTURAR__ === false) {
        Swal.fire({
            icon: 'warning',
            title: 'Sin permiso',
            text: 'No tienes permiso para crear facturas.',
            confirmButtonColor: '#EC5FA3'
        });
        return true;
    }
    if (window.__cajaAbierta !== false) return false;
    Swal.fire({
        icon: 'warning',
        title: window.__CAJAS_PENDIENTES__ ? 'Cajas anteriores sin cerrar' : 'Caja no abierta',
        html: window.__CAJAS_PENDIENTES__
            ? 'Debes cerrar las cajas de días anteriores antes de poder abrir la caja de hoy.<br><br><a href="/store/storebehivors/" style="color:#EC5FA3;font-weight:bold;text-decoration:underline;">Ir a cuadre de caja →</a>'
            : 'Debes abrir la caja antes de registrar una venta.',
        confirmButtonColor: '#EC5FA3'
    });
    return true;
};
