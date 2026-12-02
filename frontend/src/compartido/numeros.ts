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
