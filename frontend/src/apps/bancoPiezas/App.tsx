import { useCallback, useEffect, useMemo, useState } from 'react';
import { mensajeDeError, pedir } from '../../compartido/api';
import { usePanelEnVivo } from '../../compartido/enVivo';
import { Boton } from '../../compartido/formulario';
import { Muestra, haceDias, plural } from '../../compartido/formato';

// Banco de piezas (decidido con el dueño el 2026-12-20): lo que sobró al pasar una prenda a
// confección, por tela → prenda → color, con cada pieza, su talla y el rollo y lote de donde
// salió. Solo consulta: las piezas entran y salen con "Pasar a proceso de confección"
// (helpers/bancoPiezas.js). Se actualiza en vivo con el aviso rollos_corte.

type Fila = { id: string; pieza: string; talla: string; cantidad: number; rollo: string; lote: string; corte: string; desde: string };
type Color = { color: string; hex: string | null; piezas: number; filas: Fila[] };
type Prenda = { prenda: string; piezas: number; colores: Color[] };
type Tela = { tela: string; piezas: number; prendas: Prenda[] };

export function App() {
    const [telas, setTelas] = useState<Tela[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [filtro, setFiltro] = useState('');
    const ahora = Date.now();

    const cargar = useCallback(async () => {
        try {
            const r = await pedir<{ ok: true; telas: Tela[] }>('/admin/insumos/api/banco-piezas');
            setTelas(r.telas);
            setError(null);
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudo cargar el Banco de piezas.'));
        }
    }, []);
    useEffect(() => { void cargar(); }, [cargar]);
    usePanelEnVivo('rollos_corte', cargar);

    // Buscar por prenda, color, pieza, rollo, lote o corte.
    const visibles = useMemo(() => {
        const q = filtro.trim().toLowerCase();
        if (!q || !telas) return telas;
        const pasa = (...textos: string[]) => textos.some(t => t.toLowerCase().includes(q));
        return telas.map(t => ({
            ...t,
            prendas: t.prendas.map(p => ({
                ...p,
                colores: p.colores.map(c => ({ ...c, filas: c.filas.filter(f => pasa(t.tela, p.prenda, c.color, f.pieza, f.rollo, f.lote, f.corte)) })).filter(c => c.filas.length)
            })).filter(p => p.colores.length)
        })).filter(t => t.prendas.length);
    }, [telas, filtro]);

    if (error && !telas) {
        return (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800 flex items-center justify-between gap-4" role="alert">
                {error}<Boton variante="secondary" onClick={() => void cargar()}>Reintentar</Boton>
            </div>
        );
    }
    if (!telas) return <p className="text-sm text-slate-500 px-1">Cargando el Banco de piezas…</p>;
    if (!telas.length) {
        return (
            <div className="rounded-2xl bg-white/70 backdrop-blur-md px-6 py-10 text-center">
                <i className="fi fi-rr-layers text-3xl text-slate-300" aria-hidden="true" />
                <p className="mt-3 text-[15px] font-semibold text-slate-800">El banco está vacío</p>
                <p className="mt-1 text-sm text-slate-500">Cuando una prenda pase a confección, las piezas que no completen una prenda quedan aquí.</p>
            </div>
        );
    }
    const total = telas.reduce((s, t) => s + t.piezas, 0);
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600"><b className="text-slate-900 tabular-nums">{plural(total, 'pieza', 'piezas')}</b> en {plural(telas.length, 'tela', 'telas')}</p>
                <input type="search" value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar prenda, color, pieza, rollo…"
                    className="field-text w-full sm:!w-72 text-sm" aria-label="Buscar en el Banco de piezas" />
            </div>
            {visibles?.length === 0 && <p className="text-sm text-slate-500 px-1">Nada coincide con "{filtro}".</p>}
            {visibles?.map(t => (
                <section key={t.tela} aria-label={t.tela} className="rounded-2xl bg-white/70 backdrop-blur-md p-5 flex flex-col gap-4">
                    <header className="flex items-baseline justify-between gap-3">
                        <h2 className="text-[17px] font-bold text-slate-900">{t.tela}</h2>
                        <span className="text-sm text-slate-500 tabular-nums">{plural(t.piezas, 'pieza', 'piezas')}</span>
                    </header>
                    {t.prendas.map(p => (
                        <div key={p.prenda} className="rounded-2xl border border-slate-200 bg-white">
                            <div className="flex items-baseline justify-between gap-3 px-4 pt-3.5 pb-2">
                                <h3 className="text-[15px] font-semibold text-slate-900">{p.prenda}</h3>
                                <span className="text-sm font-bold text-slate-900 tabular-nums">{p.piezas.toLocaleString('es-CO')}</span>
                            </div>
                            {p.colores.map(c => (
                                <div key={`${c.color}|${c.hex}`} className="border-t border-slate-100 px-4 py-3">
                                    <p className="flex items-center gap-2 text-sm font-medium text-slate-800 mb-2">
                                        <Muestra hex={c.hex} tam="w-4 h-4" />{c.color}
                                        <span className="ml-auto text-slate-500 tabular-nums">{c.piezas.toLocaleString('es-CO')}</span>
                                    </p>
                                    <table className="w-full text-sm">
                                        <thead className="sr-only"><tr><th>Pieza</th><th>Talla</th><th>Rollo y lote</th><th>Corte</th><th>Cantidad</th></tr></thead>
                                        <tbody>
                                            {c.filas.map(f => (
                                                <tr key={f.id} className="text-slate-700">
                                                    <td className="py-1 pr-3 font-semibold text-slate-900">{f.pieza}</td>
                                                    <td className="py-1 pr-3 text-slate-500">{f.talla}</td>
                                                    <td className="py-1 pr-3"><span className="font-mono text-[13px] font-bold text-slate-900">{f.rollo}</span> <span className="font-mono text-xs text-slate-500">{f.lote}</span></td>
                                                    <td className="py-1 pr-3 text-xs text-slate-500">{f.corte} · {haceDias(f.desde, ahora)}</td>
                                                    <td className="py-1 text-right font-bold text-slate-900 tabular-nums">{f.cantidad.toLocaleString('es-CO')}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ))}
                        </div>
                    ))}
                </section>
            ))}
        </div>
    );
}
