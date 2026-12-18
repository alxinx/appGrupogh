// Resumen de un pedido web para el POS de la tienda.
// (Salió de controller/storeControllers.js, 2026-12-18.)

// Lo que el POS muestra de un pedido web pendiente de facturar. Lo arman la carga del POS
// y el endpoint que refresca la lista; estaba escrito igual en los dos.
const resumenPedidoWebPos = (p) => ({
    idPedido: p.idPedido,
    numeroPedido: p.numeroPedido,
    nombreCliente: `${p.nombreCliente} ${p.apellidoCliente}`,
    total: p.total,
    metodoPago: p.metodoPago,
    tipoEntrega: p.tipoEntrega
});

export {
    resumenPedidoWebPos
};
