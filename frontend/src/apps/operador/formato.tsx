import { mostrar } from '../../compartido/numeros';

// Formatos del panel de corte, una sola copia para el tablero y la lista de lotes extendidos.

const MINUTO = 60_000;
const DIA = 86_400_000;

/** "23 h 28 min", "45 min". Para lo que falta o lo que lleva. */
export const duracion = (ms: number) => {
    const min = Math.max(0, Math.ceil(ms / MINUTO));
    const h = Math.floor(min / 60);
    return h ? `${h} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`;
};

/**
 * Cuenta regresiva con segundos, "23 h 28 min 05 s": lo que le falta a un rollo en reposo.
 * El tablero la repinta cada segundo, así el operador ve que el tiempo corre.
 */
export const cuentaRegresiva = (ms: number) => {
    const seg = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(seg / 3600);
    const min = Math.floor((seg % 3600) / 60);
    const s = String(seg % 60).padStart(2, '0');
    if (h) return `${h} h ${String(min).padStart(2, '0')} min ${s} s`;
    return min ? `${min} min ${s} s` : `${s} s`;
};

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

/** "Hoy, 9:02 a. m.", "Mañana, 9:02 a. m.", "Ayer, …" o la fecha corta: nunca una hora sin su día. */
export const cuando = (iso: string, ahora: number) => {
    const d = new Date(iso);
    const dias = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(ahora).setHours(0, 0, 0, 0)) / DIA);
    const dia = dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : dias === -1 ? 'Ayer' : d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${dia}, ${hora(d)}`;
};

/** Avance del reposo (0–100), cuánto falta y si ya terminó, de un rollo o de un lote. */
export const reposo = (tendidoEn: string | null, listoDesde: string | null, reloj: number) => {
    const desde = tendidoEn ? new Date(tendidoEn).getTime() : reloj;
    const listo = listoDesde ? new Date(listoDesde).getTime() : reloj;
    return {
        listo: reloj >= listo,
        falta: listo - reloj,
        avance: Math.min(100, Math.max(0, Math.round(((reloj - desde) / Math.max(listo - desde, 1)) * 100)))
    };
};

export const telaColor = (l: { tela: string; color: string | null }) => (l.color ? `${l.tela} · ${l.color}` : l.tela);

/** Un ancho siempre como 1,XX. */
export const ancho = (m: number) => `${m.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;

export const kilos = (kg: number) => `${mostrar(kg, 1)} kg`;

/**
 * Tono de un color: 'claro' u 'oscuro' según su luminosidad percibida (L* de CIELAB, de 0 negro
 * a 100 blanco) contra LUMINOSIDAD_CLARO; null sin un hex válido. Para agrupar rollos en el
 * corte (2026-12-02): Almendra o Amarillo salen claros, Azul o Negro oscuros.
 */
export type Tono = 'claro' | 'oscuro';
// 62 y no 50: los colores intensos (Rojo 53, Verde Brasil 54, Fucsia 60) van con los oscuros;
// Palo Rosa (65), Camel (66) y Naranja (69) quedan claros.
const LUMINOSIDAD_CLARO = 62;
export const tonoColor = (hex: string | null): Tono | null => {
    let h = (hex || '').replace('#', '');
    if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map(c => c + c).join('');
    if (!/^[0-9a-f]{6}/i.test(h)) return null;
    const lineal = (i: number) => {
        const c = parseInt(h.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const y = 0.2126 * lineal(0) + 0.7152 * lineal(2) + 0.0722 * lineal(4);
    const l = y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
    return l >= LUMINOSIDAD_CLARO ? 'claro' : 'oscuro';
};

/** La muestra del color, en círculo. `tam` en clases de Tailwind (w-… h-…). */
export const Muestra = ({ hex, tam = 'w-5 h-5' }: { hex: string | null; tam?: string }) => (
    <span className={`${tam} rounded-full border-2 border-white ring-1 ring-slate-300 shadow-sm flex-shrink-0 inline-block`} style={{ background: hex || '#e2e8f0' }} aria-hidden="true" />
);
