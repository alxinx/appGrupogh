import type { ReactNode } from 'react';

// Piezas de formato de todas las apps de React (salieron del portal de corte el 2026-12-19,
// cuando llegó el tablero de admin/procesos): una sola copia.

const DIA = 86_400_000;

const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

/** "Hoy, 9:02 a. m.", "Mañana, 9:02 a. m.", "Ayer, …" o la fecha corta: nunca una hora sin su día. */
export const cuando = (iso: string, ahora: number) => {
    const d = new Date(iso);
    const dias = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(ahora).setHours(0, 0, 0, 0)) / DIA);
    const dia = dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : dias === -1 ? 'Ayer' : d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${dia}, ${hora(d)}`;
};


/** "hoy", "ayer", "hace 3 días": cuánto lleva algo esperando, sin hora. */
export const haceDias = (iso: string, ahora: number) => {
    const dias = Math.round((new Date(ahora).setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / DIA);
    return dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`;
};

/** La muestra del color, en círculo. `tam` en clases de Tailwind (w-… h-…). */
export const Muestra = ({ hex, tam = 'w-5 h-5' }: { hex: string | null; tam?: string }) => (
    <span className={`${tam} rounded-full border-2 border-white ring-1 ring-slate-300 shadow-sm flex-shrink-0 inline-block`} style={{ background: hex || '#e2e8f0' }} aria-hidden="true" />
);

/** Estado de algo en una píldora: verde listo, ámbar reposa o falta, azul en camino, rosa atrasado. */
const TONOS_ESTADO = {
    listo: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    reposo: 'bg-amber-50 text-amber-800 border-amber-200',
    camino: 'bg-sky-50 text-sky-800 border-sky-200',
    alerta: 'bg-rose-50 text-rose-700 border-rose-200',
    neutro: 'bg-slate-100 text-slate-700 border-slate-200'
};
export type TonoEstado = keyof typeof TONOS_ESTADO;
export const Estado = ({ tono, icono, children }: { tono: TonoEstado; icono?: string; children: ReactNode }) => (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap ${TONOS_ESTADO[tono]}`}>
        {icono && <i className={`fi ${icono} leading-none`} aria-hidden="true" />}{children}
    </span>
);

/** "1 prenda", "12 prendas": la cifra con separador de miles y la palabra en su número. */
export const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-CO')} ${n === 1 ? uno : varios}`;
