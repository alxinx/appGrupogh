export const money = (n, decimals = 0) => {
  return Number(n).toLocaleString('es-CO', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
};

/** Un monto entero con separador de miles y sin símbolo: "1.234.567". */
export const miles = (n) => money(Math.round(n));

/** Un monto en pesos para un PDF o un correo: "$1.234.567", sin decimales. Mismo formato que `pesos` de src/js/pesos.js. */
export const pesos = (n) => `$${money(Math.round(parseFloat(n) || 0))}`;

// Redondeo a 2 decimales para cálculos intermedios en cascada (sumar/restar abonos,
// repartir un pago entre varias facturas) — evita que el residuo de punto flotante de
// JS (0.1 + 0.2 !== 0.3) se acumule vuelta tras vuelta. Antes vivía duplicado, idéntico,
// como `_round2` en el viejo storeControllers.js y `round2` en el viejo adminControllers.js.
export const round2 = (n) => parseFloat((Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2));



/**
 * Un DECIMAL que puede venir NULL de la base, como número o null. `Number(null)` da 0, y un
 * precio por definir (helpers/ordenesCompra.js) mostrado o sumado como $0 es justo el error
 * que hay que evitar.
 */
export const numeroONull = (v) => (v === null || v === undefined ? null : Number(v));

/** Texto de un precio que puede faltar: el monto con su formato, o "Por definir". */
const PRECIO_POR_DEFINIR = 'Por definir';
export const precioOPorDefinir = (v, formato = pesos) => (v === null || v === undefined ? PRECIO_POR_DEFINIR : formato(Number(v)));
