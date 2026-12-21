// Números escritos como en Colombia, para las apps de React. Misma regla que
// window.leerDecimal del panel (src/js/helpers.js): con coma, los puntos son de miles; sin
// coma, un punto seguido de exactamente 3 dígitos también es de miles ("18.400") y cualquier
// otro punto es el decimal ("2.5"). Devuelve el texto que espera el servidor o null.
export function leerDecimal(texto: string): string | null {
    let t = String(texto ?? '').replace(/\s/g, '');
    if (!t) return null;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    return /^\d{1,11}(\.\d{1,4})?$/.test(t) ? String(Number(t)) : null;
}

/** Cuántos decimales trae un número ya leído ("12.25" → 2). */
export const decimales = (n: string) => (n.split('.')[1] || '').length;

/** Para mostrar: 18400 → "18.400", 2.5 → "2,5". */
export const mostrar = (n: number, maxDecimales = 2) => n.toLocaleString('es-CO', { maximumFractionDigits: maxDecimales });

/**
 * Ancho de una tela mientras se escribe (2026-12-02): siempre un entero y dos decimales,
 * "1,XX". Se escriben solo dígitos y la coma se pone sola: "150" → "1,50", "146" → "1,46",
 * "15" → "1,5". Si se escribe la coma, se respeta igual. Máximo 3 dígitos.
 */
export function formatearAncho(texto: string): string {
    const digitos = String(texto ?? '').replace(/\D/g, '').slice(0, 3);
    return digitos.length <= 1 ? digitos : `${digitos[0]},${digitos.slice(1)}`;
}

/**
 * El largo de un rollo en metros mientras se escribe: misma regla que el portal del proveedor
 * (largoMientrasSeEscribe de grupoghweb, decidido con el dueño el 2026-12-02). La coma va sola
 * después de los DOS primeros dígitos, porque un rollo mide más seguido 33,3 m que 3,33 m:
 * "3" → "3", "693" → "69,3", "6935" → "69,35" (hasta 2 decimales). Un retazo de menos de 10 m
 * se escribe con su coma ("9,5"): una coma escrita después de un solo dígito se respeta.
 */
export function largoMientrasSeEscribe(texto: string): string {
    const t = String(texto ?? '');
    const coma = t.indexOf(',');
    if (coma >= 0) {
        const entero = t.slice(0, coma).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
        if (entero.length === 1) return `${entero},${t.slice(coma + 1).replace(/\D/g, '').slice(0, 2)}`;
    }
    const digitos = t.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 4);
    return digitos.length <= 2 ? digitos : `${digitos.slice(0, 2)},${digitos.slice(2)}`;
}

// Pesos en las apps de React (regla del dueño: todo campo de dinero se ve en miles mientras se
// escribe, como window.initMoneyInput del panel). Sin centavos: el peso colombiano no los usa.
export const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;
export function pesosMientrasSeEscribe(texto: string): string {
    const digitos = texto.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 12);
    return digitos ? Number(digitos).toLocaleString('es-CO') : '';
}
export const leerPesos = (texto: string): number | null => {
    const n = Number(texto.replace(/\D/g, ''));
    return texto.trim() && Number.isFinite(n) && n > 0 ? n : null;
};
