import type { ReactNode } from 'react';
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

/** Cuánto hace, en corto para una fila: "45 min", "3 h", "2 días". */
export const haceCorto = (ms: number) => {
    const min = Math.max(0, Math.floor(ms / MINUTO));
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    return h < 48 ? `${h} h` : `${Math.floor(h / 24)} días`;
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
        avance: Math.min(100, Math.max(0, Math.round(((reloj - desde) / Math.max(listo - desde, 1)) * 100))),
        /** 0 a 1 sin redondear: la barra avanza segundo a segundo. */
        fraccion: fraccionEntre(desde, listo, reloj)
    };
};

/** Qué parte de un intervalo ya pasó (0 a 1). */
export const fraccionEntre = (desde: number, hasta: number, reloj: number) =>
    Math.min(1, Math.max(0, (reloj - desde) / Math.max(hasta - desde, 1)));

/**
 * Barra de avance del reposo, estilo iOS: pista tenue, relleno redondeado que avanza en línea
 * recta con el reloj (se actualiza cada segundo y la transición de 1 s lo vuelve continuo) y
 * pasa a verde al terminar. En 0 % queda un punto visible: la barra existe aunque no haya avanzado.
 */
export function BarraAvance({ fraccion, listo, grande = false, etiqueta }: {
    fraccion: number; listo: boolean; grande?: boolean; etiqueta: string;
}) {
    const pct = listo ? 100 : fraccion * 100;
    return (
        <div role="progressbar" aria-label={etiqueta} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(pct)}
            className={`relative w-full overflow-hidden rounded-full bg-slate-900/[0.07] ${grande ? 'h-2.5' : 'h-1.5'}`}>
            <div className={`absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-1000 ease-linear motion-reduce:transition-none ${listo ? 'bg-emerald-500' : 'bg-gradient-to-r from-amber-300 to-amber-500'}`}
                style={{ width: `max(${pct}%, ${grande ? 10 : 6}px)` }} />
        </div>
    );
}

/** "37 %": el porcentaje que acompaña la barra (hacia abajo: nunca dice 100 % antes de tiempo). */
export const porcentaje = (fraccion: number) => `${Math.floor(fraccion * 100)} %`;

/** "Hoy", "Mañana", "mié 3 dic"… de una fecha sin hora (AAAA-MM-DD). */
export const dia = (aaaammdd: string, reloj: number) => cuando(`${aaaammdd}T12:00:00`, reloj).split(',')[0];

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

const FONDOS_ROLLO = {
    listo: 'border-emerald-200 bg-emerald-50/70',
    reposo: 'border-amber-200 bg-amber-50/70',
    camino: 'border-sky-200 bg-white',
    neutro: 'border-slate-200 bg-white'
};

/**
 * Un rollo en el detalle: su código R-N grande (se lee de lejos, desde la mesa), sus medidas y,
 * a la derecha, su estado. Abajo, si hay, sus acciones. Una sola pieza para todas las vistas.
 */
export function Rollo({ codigo, medidas, estado, tiempo, tono = 'neutro', nota, acciones, onTocar, ayudaTocar }: {
    codigo: string; medidas: ReactNode; estado?: ReactNode; tono?: keyof typeof FONDOS_ROLLO;
    /** Lo que le falta o cuándo queda listo: en su propia línea, para que no apriete las medidas. */
    tiempo?: ReactNode;
    nota?: ReactNode; acciones?: ReactNode;
    /** La tarjeta se toca: entera si no tiene `acciones`; si las tiene, la parte de arriba (no se anidan botones). */
    onTocar?: () => void; ayudaTocar?: string;
}) {
    const contenido = (
        <div>
            <div className="flex items-baseline justify-between gap-3">
                <span className="font-mono text-[22px] font-black tracking-[-0.02em] leading-tight text-slate-900">{codigo}</span>
                {estado && <span className="flex-shrink-0 text-right">{estado}</span>}
            </div>
            <span className="block text-[13px] text-slate-600 tabular-nums mt-0.5">{medidas}</span>
            {tiempo && <span className="block mt-1.5">{tiempo}</span>}
        </div>
    );
    // Tocable: se hunde al apoyar el dedo (respuesta en el toque, no al soltar).
    if (onTocar && (nota || acciones)) return (
        <li data-rollo={codigo} className={`gh-aparece rounded-2xl border px-4 py-3.5 flex flex-col gap-2.5 min-w-0 transition-[border-color,box-shadow,background-color] duration-150 hover:border-gh-primary hover:shadow-sm ${FONDOS_ROLLO[tono]}`}>
            <button type="button" onClick={onTocar} aria-label={ayudaTocar}
                className="-mx-2 -mt-1.5 px-2 pt-1.5 pb-1 text-left rounded-xl cursor-pointer transition-[transform,background-color] duration-150 ease-out active:scale-[0.98] active:bg-gh-primarySoft focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-gh-primary/30">
                {contenido}
            </button>
            {nota}
            {acciones && <div className="flex flex-wrap items-center gap-1 min-w-0">{acciones}</div>}
        </li>
    );
    if (onTocar) return (
        <li data-rollo={codigo} className="gh-aparece min-w-0">
            <button type="button" onClick={onTocar} aria-label={ayudaTocar}
                className={`w-full text-left rounded-2xl border px-4 py-3.5 cursor-pointer transition-[transform,border-color,background-color,box-shadow] duration-150 ease-out hover:border-gh-primary hover:shadow-sm active:scale-[0.98] active:bg-gh-primarySoft focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-gh-primary/30 ${FONDOS_ROLLO[tono]}`}>
                {contenido}
            </button>
        </li>
    );
    return (
        <li data-rollo={codigo} className={`gh-aparece rounded-2xl border px-4 py-3.5 flex flex-col gap-2.5 min-w-0 transition-colors duration-500 ${FONDOS_ROLLO[tono]}`}>
            {contenido}
            {nota}
            {acciones && <div className="flex flex-wrap items-center gap-1 min-w-0">{acciones}</div>}
        </li>
    );
}

/** Cuadrícula de rollos del detalle. */
export const Rollos = ({ children }: { children: ReactNode }) => (
    <ul className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-2.5">{children}</ul>
);

export const plural = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-CO')} ${n === 1 ? uno : varios}`;
