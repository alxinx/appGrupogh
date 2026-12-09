import { useState } from 'react';
import type { LotePorLlegar } from './api';
import { cuando, kilos, Muestra, telaColor } from './formato';

// "Por llegar" (decidido con el dueño el 2026-12-02): los lotes de tela que un proveedor ya
// despachó desde su portal y que todavía no se reciben en bodega. Solo lectura: se reciben en
// la orden de compra ("Recibir y verificar"); al recibirlos pasan solos a "por medir y reposar".
// Kilos y rollos son los que declaró el proveedor. Al tocar un lote se ven sus rollos (código
// R-N y kilos), los mismos de la etiqueta, para reconocerlos cuando lleguen.

/** "Hoy", "Mañana", "mié 3 dic"… de una fecha sin hora (AAAA-MM-DD). */
const dia = (aaaammdd: string, reloj: number) => cuando(`${aaaammdd}T12:00:00`, reloj).split(',')[0];

export function ListaPorLlegar({ lotes, total, reloj, vacio }: { lotes: LotePorLlegar[]; total: number; reloj: number; vacio: string }) {
    const [abierto, setAbierto] = useState<string | null>(null);
    const rollos = lotes.reduce((s, l) => s + l.rollos.length, 0);
    return (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <header className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-bold text-slate-900 flex items-center gap-3">
                    Lotes por llegar
                    <span className="text-sm font-semibold border rounded-full px-3 py-0.5 bg-sky-50 text-sky-700 border-sky-200">{total} en camino</span>
                </h2>
                <p className="text-sm text-slate-500">{lotes.length ? `${rollos} rollo${rollos === 1 ? '' : 's'} despachado${rollos === 1 ? '' : 's'} por el proveedor` : ''}</p>
            </header>
            {lotes.length ? (
                <ul className="divide-y divide-slate-100">
                    {lotes.map(l => (
                        <FilaPorLlegar key={l.lote} l={l} reloj={reloj} abierto={abierto === l.lote}
                            onAlternar={() => setAbierto(a => (a === l.lote ? null : l.lote))} />
                    ))}
                </ul>
            ) : <p className="text-sm text-slate-400 text-center py-10">{vacio}</p>}
        </section>
    );
}

function FilaPorLlegar({ l, reloj, abierto, onAlternar }: { l: LotePorLlegar; reloj: number; abierto: boolean; onAlternar: () => void }) {
    return (
        <li>
            <button type="button" onClick={onAlternar} aria-expanded={abierto}
                className={`w-full text-left px-6 py-4 flex items-center gap-4 cursor-pointer transition-colors ${abierto ? 'bg-slate-50' : 'hover:bg-slate-50/70'}`}>
                <Muestra hex={l.colorHex} tam="w-10 h-10" />
                <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold text-slate-900 truncate">{telaColor(l)}</span>
                    <span className="block text-sm text-slate-500 truncate">
                        <span className="font-mono">{l.lote}</span>{[l.orden, l.proveedor].filter(Boolean).map(v => ` · ${v}`).join('')}
                    </span>
                </span>
                <span className="hidden sm:block w-36 flex-shrink-0">
                    <span className="block text-base font-bold text-slate-900 tabular-nums">{l.rollos.length} rollo{l.rollos.length === 1 ? '' : 's'}</span>
                    <span className="block text-xs text-slate-500 tabular-nums">{kilos(l.kg)} declarados</span>
                </span>
                <span className="w-52 flex-shrink-0 text-right">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-sm font-bold px-3 py-1">
                        <i className="fi fi-rr-truck-side leading-none" aria-hidden="true" />En camino
                    </span>
                    <span className="block text-xs text-slate-500 mt-1">
                        {l.enviadoEn ? `Despacho ${l.despacho} · enviado ${cuando(l.enviadoEn, reloj).toLowerCase()}` : `Despacho ${l.despacho}`}
                    </span>
                    {l.fechaEstimada && <span className="block text-xs font-semibold text-slate-600">Llega {dia(l.fechaEstimada, reloj).toLowerCase()}</span>}
                </span>
                <i className={`fi fi-rr-angle-small-down text-slate-400 text-xl leading-none transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {abierto && (
                <div className="px-6 pb-5 bg-slate-50">
                    <p className="text-xs text-slate-500 mb-2">Kilos que declaró el proveedor. Se confirman al recibir la orden en bodega.</p>
                    <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                        {l.rollos.map(r => (
                            <li key={r.codigo} className="rounded-xl border border-sky-200 bg-white px-4 py-3">
                                <span className="block font-mono text-lg font-black text-slate-900 leading-tight">{r.codigo}</span>
                                <span className="block text-sm font-semibold text-slate-600 tabular-nums">{kilos(r.kg)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </li>
    );
}
