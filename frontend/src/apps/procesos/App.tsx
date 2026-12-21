import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { mensajeDeError } from '../../compartido/api';
import { usePanelEnVivo } from '../../compartido/enVivo';
import { Boton } from '../../compartido/formulario';
import { Presencia } from '../../compartido/movimiento';
import { Muestra, haceDias, plural } from '../../compartido/formato';
import { Miniatura } from '../../compartido/Miniatura';
import { pedirTablero, unidadDe, type Referencia, type Tablero } from './api';
import { AvanceTelas } from './AvanceTelas';
import { VentanaReferencia } from './VentanaReferencia';

// Tablero de lo cortado (admin/procesos): dos bandejas, "En corte" y "Cortadas", con una
// tarjeta por referencia. Tocar una abre su detalle por orden de corte → color → lote.
// Se vuelve a pedir al volver a la pestaña y cada minuto mientras se ve.

const CADA = 60_000;
type Columna = 'enCorte' | 'cortadas';

export function App() {
    const [tablero, setTablero] = useState<Tablero | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [abierta, setAbierta] = useState<{ ref: Referencia; columna: Columna } | null>(null);
    const [ahora, setAhora] = useState(() => Date.now());
    const [reintentando, setReintentando] = useState(false);

    const cargar = useCallback(async () => {
        try {
            const datos = await pedirTablero();
            setTablero({ enCorte: datos.enCorte, cortadas: datos.cortadas });
            setError(null);
            setAhora(Date.now());
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo cargar lo cortado.'));
        }
    }, []);

    const reintentar = async () => {
        setReintentando(true);
        await cargar();
        setReintentando(false);
    };

    useEffect(() => {
        cargar();
        const visible = () => { if (document.visibilityState === 'visible') cargar(); };
        const intervalo = setInterval(visible, CADA);
        document.addEventListener('visibilitychange', visible);
        return () => { clearInterval(intervalo); document.removeEventListener('visibilitychange', visible); };
    }, [cargar]);

    // En vivo: cada vez que un corte se crea, recibe rollos, se registra, se cancela o le anotan
    // piezas, el servidor avisa por el canal del panel (avisarPanelCorte, helpers/tableroCorte.js)
    // y el tablero se vuelve a pedir. La recarga de cada minuto queda de respaldo.
    usePanelEnVivo('rollos_corte', cargar);

    // Si la referencia abierta cambió con una recarga, la ventana muestra la versión nueva.
    const actual = abierta && tablero
        ? { ...abierta, ref: tablero[abierta.columna].find(r => r.clave === abierta.ref.clave) ?? abierta.ref }
        : abierta;

    return (
        <div className="@container flex flex-col gap-4">
            {error && (
                <div role="alert" className="gh-aparece flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-700">
                    <span>{error}{tablero && ' Lo que ves puede no estar al día.'}</span>
                    <Boton variante="secondary" icono="fi-rr-refresh" cargando={reintentando} onClick={reintentar}>Reintentar</Boton>
                </div>
            )}
            {/* Si la primera carga falló, no se pintan bandejas "cargando" que nunca llegan: solo el aviso. */}
            {!(error && !tablero) && <div className="grid grid-cols-1 @3xl:grid-cols-2 gap-4 items-start">
                <Bandeja
                    titulo="En corte" icono="fi-rr-scissors" tono="reposo"
                    referencias={tablero?.enCorte}
                    vacio={{ titulo: 'Nada en corte', texto: 'Una referencia aparece aquí cuando su orden de corte recibe la tela.' }}
                    tarjeta={(r) => (
                        <TarjetaReferencia key={r.clave} referencia={r} onAbrir={() => setAbierta({ ref: r, columna: 'enCorte' })}
                            nota={notaEnCorte(r)} />
                    )} />
                <Bandeja
                    titulo="Cortadas" icono="fi-rr-check-circle" tono="listo"
                    referencias={tablero?.cortadas}
                    vacio={{
                        titulo: 'Todavía no hay referencias cortadas',
                        texto: 'Aparecen al registrar el corte en Órdenes de corte.',
                        accion: <a href="/admin/procesos/cortes" className="text-sm font-semibold text-gh-primaryHover hover:underline underline-offset-4">Ir a Órdenes de corte</a>
                    }}
                    tarjeta={(r) => (
                        <TarjetaReferencia key={r.clave} referencia={r} onAbrir={() => setAbierta({ ref: r, columna: 'cortadas' })}
                            nota={r.desde ? `lista ${haceDias(r.desde, ahora)}` : null} />
                    )} />
            </div>}
            <Presencia valor={actual}>
                {(a) => <VentanaReferencia referencia={a.ref} cortada={a.columna === 'cortadas'} ahora={ahora} onCerrar={() => setAbierta(null)} onCambio={cargar} />}
            </Presencia>
        </div>
    );
}

/** En corte: para cuándo se necesita la más urgente de sus órdenes. */
function notaEnCorte(r: Referencia) {
    const fecha = r.cortes.map(c => c.fechaRequerida).filter(Boolean).sort()[0];
    if (!fecha) return null;
    return `para el ${new Date(`${fecha}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}`;
}

const TONO_ICONO = {
    reposo: 'bg-amber-100 text-amber-700',
    listo: 'bg-emerald-100 text-emerald-700'
};

function Bandeja({ titulo, icono, tono, referencias, vacio, tarjeta }: {
    titulo: string; icono: string; tono: keyof typeof TONO_ICONO;
    referencias: Referencia[] | undefined;
    vacio: { titulo: string; texto: string; accion?: ReactNode };
    tarjeta: (r: Referencia) => ReactNode;
}) {
    const total = referencias?.reduce((s, r) => s + r.prendas, 0) ?? 0;
    return (
        <section aria-labelledby={`bandeja-${tono}`} className="@container rounded-2xl bg-white/70 backdrop-blur-md border border-white p-4 sm:p-5 flex flex-col gap-4">
            <header className="flex items-center gap-3 px-1">
                <span className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${TONO_ICONO[tono]}`}>
                    <i className={`fi ${icono} text-lg leading-none`} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                    <h2 id={`bandeja-${tono}`} className="text-[17px] font-bold text-slate-900 tracking-[-0.01em]">{titulo}</h2>
                    <p className="text-[13px] text-slate-500 tabular-nums">
                        {referencias ? (referencias.length ? `${plural(referencias.length, 'referencia', 'referencias')} · ${plural(total, 'prenda', 'prendas')}` : 'Sin referencias') : 'Cargando…'}
                    </p>
                </div>
            </header>
            {!referencias ? <Esqueleto /> : referencias.length ? (
                <ul className="flex flex-col gap-2.5">{referencias.map(tarjeta)}</ul>
            ) : (
                <div className="rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center flex flex-col items-center gap-1.5">
                    <p className="text-[15px] font-semibold text-slate-700">{vacio.titulo}</p>
                    <p className="text-sm text-slate-500 max-w-[36ch] text-pretty">{vacio.texto}</p>
                    {vacio.accion && <div className="mt-2">{vacio.accion}</div>}
                </div>
            )}
        </section>
    );
}

const MAX_COLORES = 6;

function TarjetaReferencia({ referencia: r, nota, onAbrir }: { referencia: Referencia; nota: string | null; onAbrir: () => void }) {
    const otros = r.colores.length - MAX_COLORES;
    return (
        <li className="gh-aparece">
            <button type="button" onClick={onAbrir} aria-haspopup="dialog"
                className="group w-full text-left rounded-2xl border border-slate-200 bg-white px-4 py-3.5 flex items-start gap-3.5 cursor-pointer
                           transition-[border-color,background-color,transform] duration-150 hover:border-gh-primary hover:bg-gh-primarySoft/40 active:scale-[0.985]
                           focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gh-primary focus-visible:ring-offset-2">
                <Miniatura imagen={r.imagen} tam="w-12 h-12" />
                <div className="min-w-0 flex-1 flex flex-col gap-2">
                    <div className="min-w-0">
                        <p className="text-[15px] font-semibold leading-snug text-slate-900 line-clamp-2 text-pretty">{r.nombre}</p>
                        {/* En una bandeja angosta la cifra va bajo el nombre y le deja el ancho. */}
                        <p className="@md:hidden mt-1 text-[17px] font-extrabold leading-none text-slate-900 tabular-nums tracking-[-0.02em]">
                            {r.prendas.toLocaleString('es-CO')}<span className="ml-1.5 text-xs font-semibold tracking-normal text-slate-500">{unidadDe(r, r.prendas)}</span>
                        </p>
                        <p className="mt-0.5 text-[13px] text-slate-500 tabular-nums">
                            {[r.telas.join(', '), r.cortes.map(c => c.numero).join(', '), nota].filter(Boolean).join(' · ')}
                        </p>
                    </div>
                    {(r.variasTelas || r.telasSinConfirmar) && <AvanceTelas referencia={r} />}
                    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5" aria-label="Prendas por color">
                        {r.colores.slice(0, MAX_COLORES).map(c => (
                            <li key={`${c.color}|${c.hex}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-700 tabular-nums" title={c.color}>
                                <Muestra hex={c.hex} tam="w-4 h-4" />
                                <span className="sr-only">{c.color}:</span>{c.prendas.toLocaleString('es-CO')}
                            </li>
                        ))}
                        {otros > 0 && <li className="text-[13px] text-slate-500">+{otros}</li>}
                    </ul>
                </div>
                <p className="hidden @md:flex flex-col items-end flex-shrink-0 self-start pt-0.5 leading-none">
                    <span className="text-[26px] font-extrabold text-slate-900 tabular-nums tracking-[-0.02em]">{r.prendas.toLocaleString('es-CO')}</span>
                    <span className="mt-1 text-xs font-semibold text-slate-500">{unidadDe(r, r.prendas)}</span>
                </p>
                <i className="fi fi-rr-angle-small-right self-center text-xl leading-none text-slate-300 group-hover:text-gh-primaryHover transition-colors" aria-hidden="true" />
            </button>
        </li>
    );
}

function Esqueleto() {
    return (
        <ul className="flex flex-col gap-2.5" aria-hidden="true">
            {[0, 1].map(i => (
                <li key={i} className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 flex items-start gap-3.5">
                    <span className="w-12 h-12 flex-shrink-0 rounded-xl bg-slate-100 animate-pulse" />
                    <span className="flex-1 flex flex-col gap-2 pt-0.5">
                        <span className="h-4 w-3/5 rounded bg-slate-100 animate-pulse" />
                        <span className="h-3 w-2/5 rounded bg-slate-100 animate-pulse" />
                        <span className="mt-1 h-4 w-1/2 rounded bg-slate-100 animate-pulse" />
                    </span>
                    <span className="hidden @md:block h-7 w-12 rounded bg-slate-100 animate-pulse" />
                </li>
            ))}
        </ul>
    );
}

