// Estados de un pedido web (PEDIDOS_WEB.estado) con su color y su nombre: una sola copia
// para el listado y el detalle del panel (adminPedidosWeb.js, adminPedidoDetalle.js) y los
// pedidos web de la tienda (storePedidosWeb.js). En la tienda "trasladado" se lee como
// "Por despachar": es lo que la tienda tiene que hacer con él.
export const ESTADO_PEDIDO_WEB = {
    pendiente_pago: { cls: 'bg-amber-100 text-amber-700', label: 'Pendiente de pago' },
    en_revision:    { cls: 'bg-blue-100 text-blue-700', label: 'En revisión' },
    trasladado:     { cls: 'bg-indigo-100 text-indigo-700', label: 'Trasladado a tienda' },
    facturado:      { cls: 'bg-emerald-100 text-emerald-700', label: 'Facturado / Despachado' },
    cancelado:      { cls: 'bg-red-100 text-red-600', label: 'Cancelado' }
};

export const ESTADO_PEDIDO_WEB_TIENDA = {
    ...ESTADO_PEDIDO_WEB,
    trasladado: { ...ESTADO_PEDIDO_WEB.trasladado, label: 'Por despachar' }
};
