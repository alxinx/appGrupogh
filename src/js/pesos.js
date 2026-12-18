// Un monto en pesos para la pantalla: "$1.234.567", sin decimales. Una sola copia para el
// JS del panel y la tienda (también es `window.fmtCOP`, de helpers.js, para las vistas).
// En el servidor el mismo formato es `pesos` de helpers/formatMoney.js.
export const pesos = (n) => `$${Math.round(parseFloat(n) || 0).toLocaleString('es-CO')}`;
