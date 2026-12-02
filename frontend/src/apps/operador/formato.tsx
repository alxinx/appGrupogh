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

export const hora = (d: Date) => d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

/** "Hoy, 9:02 a. m.", "Mañana, 9:02 a. m.", "Ayer, …" o la fecha corta: nunca una hora sin su día. */
export const cuando = (iso: string, ahora: number) => {
    const d = new Date(iso);
    const dias = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(ahora).setHours(0, 0, 0, 0)) / DIA);
    const dia = dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : dias === -1 ? 'Ayer' : d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${dia}, ${hora(d)}`;
};

export const telaColor = (l: { tela: string; color: string | null }) => (l.color ? `${l.tela} · ${l.color}` : l.tela);

/** Un ancho siempre como 1,XX. */
export const ancho = (m: number) => `${m.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;

export const kilos = (kg: number) => `${mostrar(kg, 1)} kg`;

/** La muestra del color, en círculo. `tam` en clases de Tailwind (w-… h-…). */
export const Muestra = ({ hex, tam = 'w-5 h-5' }: { hex: string | null; tam?: string }) => (
    <span className={`${tam} rounded-full border-2 border-white ring-1 ring-slate-300 shadow-sm flex-shrink-0 inline-block`} style={{ background: hex || '#e2e8f0' }} aria-hidden="true" />
);
