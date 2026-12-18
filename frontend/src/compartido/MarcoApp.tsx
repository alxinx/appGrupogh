import { useState, type ReactNode } from 'react';
import { ErrorApi } from './api';
import { useIndicador } from './movimiento';

// Marco de una app de React con sesión (rediseño del 2026-12-11, vista dividida como las apps
// de iPad): barra lateral con el nombre de la app, sus secciones agrupadas con su cuenta, y al
// pie quién está adentro, un espacio libre (`extra`: el estado del canal en vivo) y "Salir".
// El contenido de la sección va a la derecha. Una sola copia para los portales. Tokens del panel.
//
// Por debajo de 1024 px la barra se vuelve un riel de íconos con su etiqueta corta.
// `salir` es la llamada a la API de esa app; `alSalir` vuelve a preguntar la sesión.

export type SeccionMarco<T extends string> = {
    id: T; texto: string; corto: string; icono: string;
    /** Lo que hay en la sección (null mientras carga). */
    cuenta: number | null;
    /** Pide atención: la cuenta va en el globo rojo mientras la sección no está abierta. */
    globo?: boolean;
    /** Qué cuenta, para el lector de pantalla ("por cortar"). */
    que?: string;
};

export function MarcoApp<T extends string>({ titulo, grupos, activa, onCambiar, usuario, rol, extra, cinta, salir, alSalir, children }: {
    titulo: string; grupos: { nombre: string; secciones: SeccionMarco<T>[] }[]; activa: T; onCambiar: (id: T) => void;
    usuario: string; rol?: string; extra?: ReactNode;
    /** Franja sobre el contenido, en todos los anchos (p. ej. "Sin conexión"). */
    cinta?: ReactNode;
    salir: () => Promise<unknown>; alSalir: () => void; children: ReactNode;
}) {
    const [saliendo, setSaliendo] = useState(false);
    const [error, setError] = useState('');
    // La selección rosa se desliza de una sección a otra (useIndicador vertical). Es el rosa de
    // marca claro (gh-primary) con texto oscuro: blanco sobre gh-primaryHover da 3,7:1 y no se
    // lee con la luz fuerte del taller (2026-12-11).
    const { contenedor, estilo } = useIndicador<HTMLDivElement>(activa, 'y');

    const cerrarSesion = async () => {
        setSaliendo(true);
        setError('');
        try {
            await salir();
            alSalir();
        } catch (e) {
            setError(e instanceof ErrorApi ? e.message : 'No se pudo cerrar la sesión. Intenta de nuevo.');
            setSaliendo(false);
        }
    };

    return (
        <div className="fixed inset-0 flex bg-white text-slate-900 selection:bg-gh-primarySoft selection:text-slate-900">
            <aside className="w-[84px] lg:w-[244px] flex-shrink-0 bg-slate-100 border-r border-slate-200 flex flex-col pt-5 pb-4 px-2 lg:px-3">
                <div className="flex items-center gap-3 px-2 lg:px-3 pb-5 justify-center lg:justify-start">
                    <img src="/img/logo.png" width={36} height={36} alt="Grupo GH" className="rounded-full flex-shrink-0" />
                    <span className="hidden lg:block text-[17px] font-bold tracking-[-0.01em] leading-tight">{titulo}</span>
                </div>
                <nav aria-label="Secciones" className="flex-1 overflow-y-auto">
                    <div ref={contenedor} className="relative flex flex-col">
                        <span className="gh-indicador gh-indicador-y rounded-xl bg-gh-primary shadow-sm shadow-gh-primaryHover/25" style={estilo} aria-hidden="true" />
                        {grupos.map((g) => (
                            <div key={g.nombre} className="contents">
                                <p className="hidden lg:block px-3 pt-4 pb-1.5 text-xs font-semibold text-slate-500 first:pt-0">{g.nombre}</p>
                                <span className="lg:hidden block h-3 first:h-0" aria-hidden="true" />
                                {g.secciones.map((s) => {
                                    const esta = s.id === activa;
                                    const globo = !!s.globo && !esta && !!s.cuenta;
                                    return (
                                        <button key={s.id} type="button" onClick={() => onCambiar(s.id)} data-activo={esta}
                                            aria-current={esta ? 'page' : undefined}
                                            aria-label={`${s.texto}${s.cuenta ? `, ${s.cuenta}${s.que ? ` ${s.que}` : ''}` : ''}`}
                                            className={`relative mb-0.5 rounded-xl flex items-center cursor-pointer transition-[color,background-color,transform] duration-150 active:scale-[0.97]
                                                flex-col justify-center gap-1 h-[62px] lg:flex-row lg:justify-start lg:gap-3 lg:h-12 lg:px-3
                                                ${esta ? 'text-slate-900' : 'text-slate-700 hover:bg-slate-200/70'}`}>
                                            <span className="relative">
                                                <i className={`fi ${s.icono} text-[19px] leading-none block ${esta ? '' : 'text-slate-500'}`} aria-hidden="true" />
                                                {globo && <Globo n={s.cuenta!} className="inline-flex lg:hidden absolute -top-2 -right-3" />}
                                            </span>
                                            <span className="lg:hidden text-[11px] font-semibold leading-none" aria-hidden="true">{s.corto}</span>
                                            <span className="hidden lg:block flex-1 text-left text-[15px] font-semibold" aria-hidden="true">{s.texto}</span>
                                            {s.cuenta !== null && s.cuenta > 0 && (globo
                                                ? <Globo n={s.cuenta} className="hidden lg:inline-flex" />
                                                : <span className={`hidden lg:block text-sm font-semibold tabular-nums ${esta ? 'text-slate-900' : 'text-slate-500'}`} aria-hidden="true">{s.cuenta}</span>)}
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                    </div>
                </nav>
                <div className="pt-3 mt-3 border-t border-slate-200 flex flex-col gap-2 items-center lg:items-stretch px-1 lg:px-2">
                    {extra}
                    <p className="hidden lg:block text-sm font-semibold text-slate-800 truncate" title={usuario}>
                        {usuario}{rol && <span className="font-normal text-slate-500"> · {rol}</span>}
                    </p>
                    {error && <p className="text-xs font-semibold text-rose-600" role="alert">{error}</p>}
                    <button type="button" onClick={cerrarSesion} disabled={saliendo} title="Cerrar sesión"
                        className="h-10 lg:h-9 w-full rounded-xl text-sm font-semibold text-slate-600 hover:text-gh-primaryHover hover:bg-white inline-flex items-center justify-center lg:justify-start gap-2 lg:px-2 cursor-pointer disabled:opacity-50 active:scale-[0.97] transition-[color,background-color,transform] duration-150">
                        <i className="fi fi-rr-sign-out-alt leading-none" aria-hidden="true" />
                        <span className="hidden lg:inline">{saliendo ? 'Saliendo…' : 'Salir'}</span>
                    </button>
                </div>
            </aside>
            <div className="flex-1 min-w-0 flex flex-col">
                {cinta}
                <div className="flex-1 min-h-0 flex">{children}</div>
            </div>
        </div>
    );
}

/** El globo rojo de las notificaciones (como los de Apple). `className` trae su display. */
const Globo = ({ n, className = '' }: { n: number; className?: string }) => (
    <span aria-hidden="true"
        className={`gh-aparece min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#FF3B30] text-white text-xs font-bold leading-none items-center justify-center tabular-nums ring-2 ring-slate-100 ${className}`}>
        {n > 99 ? '99+' : n}
    </span>
);
