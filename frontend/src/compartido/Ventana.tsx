import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { elementoQueAbrio, useSaliendo } from './movimiento';

// Ventana (modal) de las apps de React, con el estilo de las ventanas del panel: capa con
// desenfoque, tarjeta redondeada, cabecera con ícono y pie con las acciones. Escape o tocar
// afuera la cierran (salvo `bloqueada`, mientras se guarda). El foco entra a la ventana.
//
// Movimiento (2026-12-10, movimiento.tsx): crece desde el botón que la abrió y, dentro de una
// <Presencia>, vuelve a él al cerrarse; al irse le devuelve el foco a ese botón.
export function Ventana({ titulo, subtitulo, icono, onCerrar, bloqueada = false, amplia = false, pie, children }: {
    titulo: string; subtitulo?: ReactNode; icono: string; onCerrar: () => void; bloqueada?: boolean;
    /** Casi toda la pantalla y el cuerpo sin relleno ni desplazamiento propio (p. ej. ver un PDF). */
    amplia?: boolean;
    pie: ReactNode; children: ReactNode;
}) {
    const caja = useRef<HTMLDivElement>(null);
    const saliendo = useSaliendo();
    // Quién la abrió (el botón que se tocó): de ahí crece y a él vuelve el foco.
    const origen = useRef<HTMLElement | null | undefined>(undefined);
    if (origen.current === undefined) origen.current = elementoQueAbrio();
    useLayoutEffect(() => {
        const el = caja.current, o = origen.current;
        if (!el || !o) return;
        const r = o.getBoundingClientRect();
        // offsetLeft/Top: la posición sin la escala de la entrada (la capa es fixed en 0,0).
        el.style.transformOrigin = `${r.left + r.width / 2 - el.offsetLeft}px ${r.top + r.height / 2 - el.offsetTop}px`;
    }, []);
    useEffect(() => () => { if (origen.current?.isConnected) origen.current.focus({ preventScroll: true }); }, []);
    // El foco entra UNA vez, al abrir. Si dependiera de onCerrar (una función nueva en cada
    // render del padre), cada render —el tablero se repinta cada segundo— le quitaría el foco
    // al campo en que se está escribiendo.
    useEffect(() => { caja.current?.focus(); }, []);
    const cerrar = useRef(onCerrar);
    cerrar.current = onCerrar;
    useEffect(() => {
        const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape' && !bloqueada && !saliendo) cerrar.current(); };
        document.addEventListener('keydown', tecla);
        return () => document.removeEventListener('keydown', tecla);
    }, [bloqueada, saliendo]);

    return (
        <div className="gh-capa fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-md"
            data-saliendo={saliendo || undefined} inert={saliendo || undefined}
            onMouseDown={(e) => { if (e.target === e.currentTarget && !bloqueada && !saliendo) onCerrar(); }}>
            <div ref={caja} tabIndex={-1} role="dialog" aria-modal="true" aria-label={titulo}
                className={`gh-ventana bg-white rounded-3xl shadow-2xl flex flex-col overflow-hidden outline-none ${amplia ? 'w-[90vw] h-[90vh]' : 'w-full max-w-3xl max-h-[90vh]'}`}>
                <div className="flex items-center justify-between gap-4 px-7 py-5 border-b border-slate-100">
                    <div className="flex items-center gap-4 min-w-0">
                        <span className="w-10 h-10 rounded-2xl bg-gh-primary flex items-center justify-center shadow-lg shadow-gh-primary/30 flex-shrink-0">
                            <i className={`fi ${icono} text-white leading-none`} aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                            <h2 className="text-lg font-bold text-slate-800 truncate">{titulo}</h2>
                            {subtitulo && <div className="text-sm text-slate-500">{subtitulo}</div>}
                        </div>
                    </div>
                    <button type="button" onClick={onCerrar} disabled={bloqueada} aria-label="Cerrar"
                        className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-xl cursor-pointer disabled:opacity-40">
                        <i className="fi fi-rr-cross-small text-xl leading-none" aria-hidden="true" />
                    </button>
                </div>
                <div className={amplia ? 'flex-1 min-h-0 flex flex-col bg-slate-100' : 'flex-1 overflow-y-auto px-7 py-6'}>{children}</div>
                <div className="flex items-center justify-end gap-3 px-7 py-4 border-t border-slate-100">{pie}</div>
            </div>
        </div>
    );
}
