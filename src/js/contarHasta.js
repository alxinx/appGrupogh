import { pesos } from './pesos.js';

// La cifra que sube (o baja) hasta su valor nuevo en las tarjetas de los tableros. Una sola
// copia para admin/tiendas (en vivo y por tienda) y admin/clientes.
//
// La cifra de partida es la que el elemento guarda en `data-val`. Opciones:
//   formato   cómo se pinta (pesos por defecto)
//   duracion  en milisegundos
//   redondear guarda el valor entero (montos en pesos)
//   destello  al terminar, verde si subió y rojo si bajó; 'sube' = siempre verde
//   siempre   pinta la cifra aunque no haya cambiado (la tarjeta arranca con "—")
//   alTerminar(valor) al llegar
const VERDE = '#059669';
const ROJO = '#dc2626';
const sinMovimiento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function contarHasta(el, valor, { formato = pesos, duracion = 800, redondear = true, destello = false, siempre = false, alTerminar = null } = {}) {
    if (!el) return;
    const desde = parseFloat(el.dataset.val || '0');
    const hasta = redondear ? Math.round(parseFloat(valor) || 0) : (parseFloat(valor) || 0);
    if (desde === hasta) {
        if (siempre) el.textContent = formato(hasta);
        return;
    }
    el.dataset.val = hasta;

    const terminar = () => {
        el.textContent = formato(hasta);
        if (destello) {
            el.style.transition = 'color 0.3s';
            el.style.color = destello === 'sube' || hasta > desde ? VERDE : ROJO;
            setTimeout(() => { el.style.color = ''; }, 1400);
        }
        alTerminar?.(hasta);
    };
    if (sinMovimiento()) return terminar();

    const inicio = performance.now();
    const paso = (ts) => {
        const avance = Math.min((ts - inicio) / duracion, 1);
        el.textContent = formato(desde + (hasta - desde) * (1 - Math.pow(1 - avance, 3)));
        if (avance < 1) requestAnimationFrame(paso);
        else terminar();
    };
    requestAnimationFrame(paso);
}
