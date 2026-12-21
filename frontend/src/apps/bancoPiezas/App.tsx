import { useCallback, useEffect, useMemo, useState } from 'react';
import { mensajeDeError, pedir } from '../../compartido/api';
import { usePanelEnVivo } from '../../compartido/enVivo';
import { Boton } from '../../compartido/formulario';
import { Muestra, haceDias, plural } from '../../compartido/formato';
import { Miniatura } from '../../compartido/Miniatura';
import { Ventana } from '../../compartido/Ventana';

// Banco de piezas (decidido con el dueño el 2026-12-20): lo que sobró al pasar una prenda a
// confección. Van a ser muchas prendas, así que la pantalla es la del tablero de Procesos: una
// tarjeta por prenda (total, telas y colores) que se filtra por tela y se busca, y al tocarla
// una ventana con cada pieza, su color, talla, rollo, lote y corte. Solo consulta: las piezas
// entran y salen con "Pasar a proceso de confección" (helpers/bancoPiezas.js). En vivo con el
// aviso rollos_corte.

type Fila = { id: string; pieza: string; talla: string; cantidad: number; tela: string; color: string; hex: string | null; rollo: string; lote: string; corte: string; desde: string };
type Prenda = {
    idFicha: string; prenda: string; imagen: string; piezas: number; desde: string;
    telas: { tela: string; piezas: number }[]; colores: { color: string; hex: string | null; piezas: number }[]; filas: Fila[];
};
const MAX_COLORES = 6;

export function App() {
    const [prendas, setPrendas] = useState<Prenda[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busqueda, setBusqueda] = useState('');
    const [tela, setTela] = useState<string | null>(null);
    const [abierta, setAbierta] = useState<string | null>(null);
    const ahora = Date.now();

    const cargar = useCallback(async () => {
        try {
            const r = await pedir<{ ok: true; prendas: Prenda[] }>('/admin/insumos/banco-piezas/api');
            setPrendas(r.prendas);
            setError(null);
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo cargar el Banco de piezas.'));
        }
    }, []);
    useEffect(() => { void cargar(); }, [cargar]);
    usePanelEnVivo('rollos_corte', cargar);

    // Las telas del banco, de la que más piezas tiene a la que menos (el filtro).
    const telas = useMemo(() => {
        const m = new Map<string, number>();
        for (const p of prendas || []) for (const t of p.telas) m.set(t.tela, (m.get(t.tela) || 0) + t.piezas);
        return [...m].sort((a, b) => b[1] - a[1]);
    }, [prendas]);

    // Buscar por prenda, color, pieza, rollo, lote o corte; el filtro de tela acota las tarjetas.
    const visibles = useMemo(() => {
        const q = busqueda.trim().toLowerCase();
        return (prendas || []).filter(p => {
            if (tela && !p.telas.some(t => t.tela === tela)) return false;
            if (!q) return true;
            return p.prenda.toLowerCase().includes(q)
                || p.filas.some(f => [f.color, f.pieza, f.rollo, f.lote, f.corte, f.tela].some(t => t.toLowerCase().includes(q)));
        });
    }, [prendas, busqueda, tela]);

    if (error && !prendas) {
        return (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800 flex items-center justify-between gap-4" role="alert">
                {error}<Boton variante="secondary" onClick={() => void cargar()}>Reintentar</Boton>
            </div>
        );
    }
    if (!prendas) return <Esqueleto />;
    if (!prendas.length) {
        return (
            <div className="rounded-2xl bg-white/70 backdrop-blur-md px-6 py-10 text-center">
                <i className="fi fi-rr-layers text-3xl text-slate-300" aria-hidden="true" />
                <p className="mt-3 text-[15px] font-semibold text-slate-800">El banco está vacío</p>
                <p className="mt-1 text-sm text-slate-500">Cuando una prenda pase a confección, las piezas que no completen una prenda quedan aquí.</p>
            </div>
        );
    }
    const total = prendas.reduce((s, p) => s + p.piezas, 0);
    const prendaAbierta = prendas.find(p => p.idFicha === abierta) || null;
    const chip = (activo: boolean) => `inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 active:scale-[0.97]
        ${activo ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`;
    return (
        <div className="rounded-2xl bg-white/70 backdrop-blur-md p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600 tabular-nums">
                    <b className="text-slate-900">{plural(total, 'pieza', 'piezas')}</b> de {plural(prendas.length, 'prenda', 'prendas')}
                </p>
                <input type="search" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar prenda, color, pieza, rollo…"
                    className="field-text w-full sm:!w-72 text-sm" aria-label="Buscar en el Banco de piezas" />
            </div>
            {telas.length > 1 && (
                <div role="group" aria-label="Filtrar por tela" className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-500 mr-1">Tela</span>
                    <button type="button" aria-pressed={!tela} onClick={() => setTela(null)} className={chip(!tela)}>Todas</button>
                    {telas.map(([nombre, n]) => (
                        <button key={nombre} type="button" aria-pressed={tela === nombre} onClick={() => setTela(tela === nombre ? null : nombre)} className={chip(tela === nombre)}>
                            {nombre}<span className={`tabular-nums ${tela === nombre ? 'text-white/80' : 'text-slate-400'}`}>{n.toLocaleString('es-CO')}</span>
                        </button>
                    ))}
                </div>
            )}
            {visibles.length
                ? <ul className="grid gap-2.5 grid-cols-1 md:grid-cols-2 2xl:grid-cols-3">
                    {visibles.map(p => <TarjetaPrenda key={p.idFicha} prenda={p} ahora={ahora} onAbrir={() => setAbierta(p.idFicha)} />)}
                </ul>
                : <p className="text-sm text-slate-500 px-1">Nada coincide con la búsqueda.</p>}
            {prendaAbierta && <VentanaPrenda prenda={prendaAbierta} ahora={ahora} onCerrar={() => setAbierta(null)} />}
        </div>
    );
}

function TarjetaPrenda({ prenda: p, ahora, onAbrir }: { prenda: Prenda; ahora: number; onAbrir: () => void }) {
    const otros = p.colores.length - MAX_COLORES;
    return (
        <li className="gh-aparece">
            <button type="button" onClick={onAbrir} aria-haspopup="dialog"
                className="group w-full h-full text-left rounded-2xl border border-slate-200 bg-white px-4 py-3.5 flex items-start gap-3.5 cursor-pointer
                           transition-[border-color,background-color,transform] duration-150 hover:border-gh-primary hover:bg-gh-primarySoft/40 active:scale-[0.985]
                           focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gh-primary focus-visible:ring-offset-2">
                <Miniatura imagen={p.imagen} tam="w-12 h-12" />
                <div className="min-w-0 flex-1 flex flex-col gap-2">
                    <div className="min-w-0">
                        <p className="text-[15px] font-semibold leading-snug text-slate-900 line-clamp-2 text-pretty">{p.prenda}</p>
                        <p className="mt-0.5 text-[13px] text-slate-500 tabular-nums">
                            {p.telas.map(t => t.tela).join(', ')} · desde {haceDias(p.desde, ahora)}
                        </p>
                    </div>
                    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5" aria-label="Piezas por color">
                        {p.colores.slice(0, MAX_COLORES).map(c => (
                            <li key={`${c.color}|${c.hex}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-700 tabular-nums" title={c.color}>
                                <Muestra hex={c.hex} tam="w-4 h-4" /><span className="sr-only">{c.color}:</span>{c.piezas.toLocaleString('es-CO')}
                            </li>
                        ))}
                        {otros > 0 && <li className="text-[13px] text-slate-500">+{otros}</li>}
                    </ul>
                </div>
                <p className="flex flex-col items-end flex-shrink-0 self-start pt-0.5 leading-none">
                    <span className="text-[26px] font-extrabold text-slate-900 tabular-nums tracking-[-0.02em]">{p.piezas.toLocaleString('es-CO')}</span>
                    <span className="mt-1 text-xs font-semibold text-slate-500">{p.piezas === 1 ? 'pieza' : 'piezas'}</span>
                </p>
            </button>
        </li>
    );
}

// El detalle de una prenda: por color, cada pieza con su cantidad, talla, tela, rollo y corte.
function VentanaPrenda({ prenda: p, ahora, onCerrar }: { prenda: Prenda; ahora: number; onCerrar: () => void }) {
    const porColor = p.colores.map(c => ({ ...c, filas: p.filas.filter(f => f.color === c.color && f.hex === c.hex) }));
    return (
        <Ventana titulo={p.prenda} subtitulo={`${plural(p.piezas, 'pieza', 'piezas')} en el banco · ${p.telas.map(t => t.tela).join(', ')}`}
            icono="fi-rr-layers" onCerrar={onCerrar} pie={<Boton variante="secondary" onClick={onCerrar}>Cerrar</Boton>}>
            <div className="flex flex-col gap-5">
                <p className="text-xs text-slate-500">Se suman solas la próxima vez que esta prenda pase a confección, con lo del rollo más viejo primero.</p>
                {porColor.map(c => (
                    <section key={`${c.color}|${c.hex}`} aria-label={c.color} className="rounded-2xl border border-slate-200">
                        <header className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-100">
                            <Muestra hex={c.hex} tam="w-4 h-4" />
                            <h3 className="text-[15px] font-semibold text-slate-900">{c.color}</h3>
                            <span className="ml-auto text-sm font-bold text-slate-900 tabular-nums">{plural(c.piezas, 'pieza', 'piezas')}</span>
                        </header>
                        <table className="w-full text-sm">
                            <thead className="sr-only"><tr><th>Cantidad</th><th>Pieza y talla</th><th>Tela</th><th>Rollo y lote</th><th>Corte</th></tr></thead>
                            <tbody className="divide-y divide-slate-50">
                                {c.filas.map(f => (
                                    <tr key={f.id} className="text-slate-700">
                                        <td className="py-2 pl-4 pr-3 w-16 text-right font-bold text-slate-900 tabular-nums">{f.cantidad.toLocaleString('es-CO')}</td>
                                        <td className="py-2 pr-3"><span className="font-semibold text-slate-900">{f.pieza}</span> <span className="ml-1 text-slate-500">{f.talla}</span></td>
                                        <td className="py-2 pr-3 text-slate-500">{f.tela}</td>
                                        <td className="py-2 pr-3 whitespace-nowrap"><span className="font-mono text-[13px] font-bold text-slate-900">{f.rollo}</span> <span className="font-mono text-xs text-slate-500">{f.lote}</span></td>
                                        <td className="py-2 pr-4 text-right text-xs text-slate-500 whitespace-nowrap">{f.corte} · {haceDias(f.desde, ahora)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </section>
                ))}
            </div>
        </Ventana>
    );
}

function Esqueleto() {
    return (
        <ul className="rounded-2xl bg-white/70 p-5 grid gap-2.5 grid-cols-1 md:grid-cols-2" aria-hidden="true">
            {[0, 1].map(i => (
                <li key={i} className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 flex items-start gap-3.5">
                    <span className="w-12 h-12 flex-shrink-0 rounded-xl bg-slate-100 animate-pulse" />
                    <span className="flex-1 flex flex-col gap-2 pt-0.5">
                        <span className="h-4 w-3/5 rounded bg-slate-100 animate-pulse" />
                        <span className="h-3 w-2/5 rounded bg-slate-100 animate-pulse" />
                    </span>
                    <span className="h-7 w-12 rounded bg-slate-100 animate-pulse" />
                </li>
            ))}
        </ul>
    );
}
