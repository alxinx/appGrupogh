import { useEffect, useRef, type ReactNode } from 'react';

// Lista y detalle lado a lado, como las apps de iPad (rediseño del 2026-12-11): a la izquierda
// la lista de la sección con su título y su buscador; a la derecha el detalle de lo elegido, con
// sus acciones fijas abajo. Cada columna tiene su propio scroll. Por debajo de 900 px se ve una
// columna a la vez: tocar una fila abre el detalle y "Volver" regresa a la lista.
// Una sola copia para los portales; las piezas de abajo arman cada columna.

export function ListaDetalle({ lista, detalle, detalleAbierto }: { lista: ReactNode; detalle: ReactNode; detalleAbierto: boolean }) {
    return (
        <>
            <section className={`w-full min-[900px]:w-[340px] xl:w-[380px] flex-shrink-0 border-r border-slate-200 flex flex-col min-h-0 ${detalleAbierto ? 'max-[899px]:hidden' : ''}`}>
                {lista}
            </section>
            <section className={`flex-1 min-w-0 flex flex-col min-h-0 bg-white ${detalleAbierto ? '' : 'max-[899px]:hidden'}`}>
                {detalle}
            </section>
        </>
    );
}

/** Título de la lista, lo que contiene y el buscador. */
export function CabeceraLista({ titulo, resumen, busqueda, onBuscar, placeholder, onEnter }: {
    titulo: string; resumen: ReactNode; busqueda: string; onBuscar: (v: string) => void; placeholder: string;
    /** Enter en el buscador (un lector de código de barras lo manda al terminar de leer). */
    onEnter?: () => void;
}) {
    return (
        <header className="px-5 pt-6 pb-3 flex flex-col gap-3 border-b border-slate-100">
            <div>
                <h1 className="text-[26px] font-extrabold tracking-[-0.02em] leading-tight text-balance">{titulo}</h1>
                <p className="text-sm text-slate-500 mt-0.5 min-h-5 tabular-nums">{resumen}</p>
            </div>
            <label className="relative block">
                <span className="sr-only">Buscar</span>
                <i className="fi fi-rr-search absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 leading-none" aria-hidden="true" />
                <input type="search" value={busqueda} onChange={(e) => onBuscar(e.target.value)} placeholder={placeholder}
                    onKeyDown={onEnter ? (e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } } : undefined}
                    enterKeyHint={onEnter ? 'go' : undefined} autoComplete="off" 
                    className="w-full h-11 rounded-xl bg-slate-100 border border-transparent pl-10 pr-3 text-[15px] placeholder:text-slate-500 outline-none transition-[background-color,border-color,box-shadow] duration-150 focus:bg-white focus:border-gh-primary focus:ring-4 focus:ring-gh-primary/20" />
            </label>
        </header>
    );
}

/** Columna de la lista: su contenido con scroll propio. */
export const CuerpoLista = ({ children }: { children: ReactNode }) => (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
);

/** Subtítulo dentro de la lista ("Por cortar", "Cortadas"). */
export const SeparadorLista = ({ children }: { children: ReactNode }) => (
    <h2 className="sticky top-0 z-10 px-5 pt-4 pb-1.5 text-xs font-semibold text-slate-500 bg-white/90 backdrop-blur-sm">{children}</h2>
);

/**
 * Una fila de la lista. Elegida, va en rosa suave; se marca al tocarla (no al soltar) y se hunde
 * un poco mientras se tiene el dedo encima. La elegida se trae a la vista si quedó fuera.
 */
export function FilaLista({ elegida, onElegir, inicio, titulo, sub, fin, abajo }: {
    elegida: boolean; onElegir: () => void; inicio: ReactNode; titulo: ReactNode; sub: ReactNode; fin?: ReactNode; abajo?: ReactNode;
}) {
    const ref = useRef<HTMLButtonElement>(null);
    useEffect(() => { if (elegida) ref.current?.scrollIntoView({ block: 'nearest' }); }, [elegida]);
    return (
        <li className="gh-aparece px-2">
            <button ref={ref} type="button" onClick={onElegir} aria-current={elegida ? 'true' : undefined}
                className={`w-full text-left rounded-xl px-3 py-3 flex items-center gap-3 cursor-pointer transition-[background-color,transform] duration-150 active:scale-[0.985]
                    ${elegida ? 'bg-gh-primarySoft' : 'hover:bg-slate-50 active:bg-slate-100'}`}>
                {inicio}
                <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-slate-900 truncate">{titulo}</span>
                    <span className="block text-[13px] text-slate-500 truncate tabular-nums">{sub}</span>
                    {abajo}
                </span>
                {fin && <span className="flex-shrink-0 text-right">{fin}</span>}
            </button>
        </li>
    );
}

/** Lista vacía: qué aparecería acá y, si sirve, a dónde ir. */
export function ListaVacia({ titulo, texto, accion }: { titulo: string; texto: string; accion?: ReactNode }) {
    return (
        <div className="px-6 py-12 text-center flex flex-col items-center gap-2">
            <p className="text-base font-semibold text-slate-700">{titulo}</p>
            <p className="text-sm text-slate-500 max-w-[30ch] text-pretty">{texto}</p>
            {accion && <div className="mt-2">{accion}</div>}
        </div>
    );
}

/** Filas grises mientras llega el primer dato: la forma de la lista, sin datos inventados. */
export function EsqueletoLista() {
    return (
        <ul className="px-2 pt-2" aria-hidden="true">
            {[0, 1, 2, 3, 4].map(i => (
                <li key={i} className="flex items-center gap-3 px-3 py-3.5">
                    <span className="w-10 h-10 rounded-full bg-slate-100 animate-pulse" />
                    <span className="flex-1 flex flex-col gap-2">
                        <span className="h-3.5 w-3/5 rounded bg-slate-100 animate-pulse" />
                        <span className="h-3 w-2/5 rounded bg-slate-100 animate-pulse" />
                    </span>
                </li>
            ))}
        </ul>
    );
}

/**
 * El detalle de lo elegido: cabecera (con "Volver" en pantallas angostas), cuerpo con scroll y,
 * si hay acciones, un pie fijo con ellas (la principal a la derecha). Entra con un fundido corto
 * cada vez que cambia lo elegido (`clave`).
 */
export function Detalle({ clave, onVolver, volverTexto, cabecera, pie, children }: {
    clave: string; onVolver: () => void; volverTexto: string; cabecera: ReactNode; pie?: ReactNode; children: ReactNode;
}) {
    return (
        <div key={clave} className="gh-aparece flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                <div className="px-6 lg:px-8 pt-5 pb-8 max-w-[860px]">
                    <button type="button" onClick={onVolver}
                        className="min-[900px]:hidden -ml-2 mb-3 h-10 px-2 rounded-lg inline-flex items-center gap-1 text-[15px] font-semibold text-gh-primaryHover cursor-pointer active:bg-gh-primarySoft">
                        <i className="fi fi-rr-angle-small-left text-xl leading-none" aria-hidden="true" />{volverTexto}
                    </button>
                    {cabecera}
                    <div className="mt-6 flex flex-col gap-7">{children}</div>
                </div>
            </div>
            {pie && (
                <footer className="gh-material flex-shrink-0 px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-200/70">{pie}</footer>
            )}
        </div>
    );
}

/** Cabecera del detalle: lo que identifica (muestra, ícono), el título y una línea de contexto. */
export function CabeceraDetalle({ inicio, titulo, contexto, estado }: { inicio: ReactNode; titulo: ReactNode; contexto: ReactNode; estado?: ReactNode }) {
    return (
        <div className="flex items-start gap-4">
            {inicio}
            <div className="min-w-0 flex-1">
                <h2 className="text-[26px] font-extrabold tracking-[-0.02em] leading-tight text-balance">{titulo}</h2>
                <p className="text-[15px] text-slate-500 mt-1 text-pretty">{contexto}</p>
            </div>
            {estado && <div className="flex-shrink-0 pt-1">{estado}</div>}
        </div>
    );
}

/** Los datos de lo elegido en una fila de pares etiqueta / valor, separados por rayas finas. */
export function Datos({ items }: { items: [string, ReactNode, string?][] }) {
    // Contenedor: 2 × 2 cuando el detalle es angosto (iPad en horizontal, con la lista al lado),
    // todos en una fila cuando hay espacio. Las rayas son el fondo que asoma entre las celdas.
    return (
        <div className="@container">
            <dl className="grid grid-cols-2 @xl:grid-cols-4 gap-px bg-slate-200 rounded-2xl border border-slate-200 overflow-hidden">
                {items.map(([etiqueta, valor, clase]) => (
                    <div key={etiqueta} className="bg-white px-4 py-3">
                        <dt className="text-xs font-semibold text-slate-500">{etiqueta}</dt>
                        <dd className={`mt-0.5 text-[21px] font-extrabold tracking-[-0.01em] tabular-nums leading-tight ${clase ?? 'text-slate-900'}`}>{valor}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}

/** Un bloque del detalle con su título y, a la derecha, algo opcional (un resumen, un botón). */
export function Bloque({ titulo, lado, children }: { titulo: string; lado?: ReactNode; children: ReactNode }) {
    return (
        <section>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 mb-2.5">
                <h3 className="text-[17px] font-bold tracking-[-0.01em]">{titulo}</h3>
                {lado}
            </div>
            {children}
        </section>
    );
}

/** El detalle sin nada elegido (la lista está vacía). */
export function DetalleVacio({ icono, texto }: { icono: string; texto: string }) {
    return (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-400 p-8 text-center">
            <i className={`fi ${icono} text-4xl leading-none`} aria-hidden="true" />
            <p className="text-[15px] max-w-[32ch] text-pretty">{texto}</p>
        </div>
    );
}
