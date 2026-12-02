import { useState, type ReactNode } from 'react';
import { ErrorApi } from './api';

// Marco de una app de React con sesión: barra con el logo, la ruta de la pantalla (migas), un
// espacio a la derecha (`extra`: p. ej. el estado del canal en vivo), quién está adentro y
// "Salir". Una sola copia para los portales (operador hoy; los que vengan). Tokens del panel.
//
// `salir` es la llamada a la API de esa app; `alSalir` vuelve a preguntar la sesión.
export function MarcoApp({ migas, usuario, rol, extra, salir, alSalir, children }: {
    migas: string[]; usuario: string; rol?: string; extra?: ReactNode;
    salir: () => Promise<unknown>; alSalir: () => void; children: ReactNode;
}) {
    const [saliendo, setSaliendo] = useState(false);
    const [error, setError] = useState('');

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
        <div className="min-h-screen">
            <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
                <div className="max-w-[1400px] mx-auto px-4 sm:px-8 h-16 flex items-center gap-3">
                    <img src="/img/logo.png" width={36} height={36} alt="Grupo GH" className="rounded-full flex-shrink-0" />
                    <nav aria-label="Ubicación" className="min-w-0 flex-1 flex items-center gap-2 text-sm">
                        {migas.map((m, i) => (
                            <span key={m} className="flex items-center gap-2 min-w-0">
                                {i > 0 && <i className="fi fi-rr-angle-small-right text-slate-400 leading-none" aria-hidden="true" />}
                                <span className={i === 0 ? 'font-bold text-gh-primaryHover' : i === migas.length - 1
                                    ? 'font-semibold text-slate-900 bg-slate-100 rounded-lg px-2.5 py-1 truncate' : 'hidden sm:inline text-slate-600'}>{m}</span>
                            </span>
                        ))}
                    </nav>
                    {extra}
                    {error && <p className="hidden md:block text-xs font-semibold text-rose-600" role="alert">{error}</p>}
                    <span className="hidden sm:inline-flex items-center gap-2 h-9 px-3.5 rounded-full border border-gh-primary/40 bg-gh-primarySoft/60 text-sm font-semibold text-gh-primaryHover">
                        <i className="fi fi-rr-user leading-none" aria-hidden="true" />
                        {usuario}{rol ? ` · ${rol}` : ''}
                    </span>
                    <button type="button" onClick={cerrarSesion} disabled={saliendo} title="Cerrar sesión"
                        className="h-9 px-3 rounded-full border border-slate-200 text-sm font-semibold text-slate-600 hover:text-gh-primaryHover hover:border-gh-primary cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5">
                        <i className="fi fi-rr-sign-out-alt leading-none" aria-hidden="true" />
                        <span className="hidden sm:inline">{saliendo ? 'Saliendo…' : 'Salir'}</span>
                    </button>
                </div>
            </header>
            <main className="max-w-[1400px] mx-auto px-4 sm:px-8 py-8 flex flex-col gap-8">{children}</main>
        </div>
    );
}
