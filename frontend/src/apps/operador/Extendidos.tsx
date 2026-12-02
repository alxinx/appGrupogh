import { useState } from 'react';
import type { LoteExtendido } from './api';
import { ancho, cuando, duracion, kilos, Muestra, telaColor } from './formato';

// Lotes extendidos en mesa (rediseño del 2026-12-02, pensado para tablet): una fila compacta
// por lote, la que queda lista primero arriba, en una caja de alto fijo con su propio scroll,
// para que muchos lotes nunca empujen la tabla de lotes por medir. Al tocar un lote se
// despliegan sus rollos, cada uno con cuánto le falta para terminar el reposo.

/** Avance del reposo (0–100) y si ya terminó, de un rollo o de un lote. */
const reposo = (tendidoEn: string | null, listoDesde: string | null, reloj: number) => {
    const desde = tendidoEn ? new Date(tendidoEn).getTime() : reloj;
    const listo = listoDesde ? new Date(listoDesde).getTime() : reloj;
    return {
        listo: reloj >= listo,
        falta: listo - reloj,
        avance: Math.min(100, Math.max(0, Math.round(((reloj - desde) / Math.max(listo - desde, 1)) * 100)))
    };
};

export function ListaExtendidos({ lotes, total, reloj, vacio }: { lotes: LoteExtendido[]; total: number; reloj: number; vacio: string }) {
    const [abierto, setAbierto] = useState<string | null>(null);
    const listos = lotes.filter(l => reposo(l.tendidoEn, l.listoDesde, reloj).listo).length;
    return (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <header className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-bold text-slate-900 flex items-center gap-3">
                    Lotes extendidos
                    <span className="text-sm font-semibold border rounded-full px-3 py-0.5 bg-emerald-50 text-emerald-700 border-emerald-200">{total} en reposo o listos</span>
                </h2>
                <p className="text-sm text-slate-500">{listos ? `${listos} listo${listos === 1 ? '' : 's'} para cortar` : 'Toca un lote para ver cuánto le falta a cada rollo'}</p>
            </header>
            {lotes.length ? (
                // Alto fijo con scroll propio: la tabla de abajo no se mueve aunque haya muchos.
                <ul className="max-h-[26rem] overflow-y-auto divide-y divide-slate-100">
                    {lotes.map(l => {
                        const clave = `${l.lote}|${l.mesa ?? ''}`;
                        return <FilaLote key={clave} l={l} reloj={reloj} abierto={abierto === clave} onAlternar={() => setAbierto(a => (a === clave ? null : clave))} />;
                    })}
                </ul>
            ) : <p className="text-sm text-slate-400 text-center py-10">{vacio}</p>}
        </section>
    );
}

function FilaLote({ l, reloj, abierto, onAlternar }: { l: LoteExtendido; reloj: number; abierto: boolean; onAlternar: () => void }) {
    const r = reposo(l.tendidoEn, l.listoDesde, reloj);
    return (
        <li>
            <button type="button" onClick={onAlternar} aria-expanded={abierto}
                className={`w-full text-left px-6 py-4 flex items-center gap-4 cursor-pointer transition-colors ${abierto ? 'bg-slate-50' : 'hover:bg-slate-50/70'}`}>
                <Muestra hex={l.colorHex} tam="w-10 h-10" />
                <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold text-slate-900 truncate">{telaColor(l)}</span>
                    <span className="block text-sm text-slate-500 truncate">
                        <span className="font-mono">{l.lote}</span>{l.orden ? ` · ${l.orden}` : ''}{l.mesa ? ` · ${l.mesa}` : ''} · {l.rollos.length} rollo{l.rollos.length === 1 ? '' : 's'} · {kilos(l.kg)}
                    </span>
                </span>
                <span className="hidden md:block w-40 flex-shrink-0">
                    <span className="block h-2 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={r.avance} aria-valuemin={0} aria-valuemax={100} aria-label="Avance del reposo">
                        <span className={`block h-full rounded-full ${r.listo ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${r.avance}%` }} />
                    </span>
                    <span className="block text-xs text-slate-500 mt-1 tabular-nums">{r.avance}% del reposo ({l.reposoHoras} h)</span>
                </span>
                <span className="w-44 flex-shrink-0 text-right">
                    {r.listo
                        ? <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold px-3 py-1"><i className="fi fi-rr-scissors leading-none" aria-hidden="true" />Listo para cortar</span>
                        : <>
                            <span className="block text-lg font-black text-amber-600 tabular-nums leading-tight">Falta {duracion(r.falta)}</span>
                            {l.listoDesde && <span className="block text-xs text-slate-500">Listo {cuando(l.listoDesde, reloj).toLowerCase()}</span>}
                        </>}
                </span>
                <i className={`fi fi-rr-angle-small-down text-slate-400 text-xl leading-none transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {abierto && <RollosDelLote l={l} reloj={reloj} />}
        </li>
    );
}

function RollosDelLote({ l, reloj }: { l: LoteExtendido; reloj: number }) {
    return (
        <div className="px-6 pb-5 bg-slate-50">
            <p className="text-xs text-slate-500 mb-2">
                {l.tendidoEn ? `Tendido ${cuando(l.tendidoEn, reloj).toLowerCase()}` : 'Tendido'}{l.responsable ? ` por ${l.responsable}` : ''}
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {l.rollos.map(x => {
                    const r = reposo(x.tendidoEn, x.listoDesde, reloj);
                    return (
                        <li key={x.codigo} className={`rounded-xl border bg-white px-4 py-3 flex items-center justify-between gap-3 ${r.listo ? 'border-emerald-200' : 'border-amber-200'}`}>
                            <span className="min-w-0">
                                <span className="block font-mono text-lg font-black text-slate-900 leading-tight">{x.codigo}</span>
                                <span className="block text-xs text-slate-500 tabular-nums">
                                    {[x.anchoM !== null ? `Ancho ${ancho(x.anchoM)}` : 'Ancho sin medir', x.kg !== null ? kilos(x.kg) : null, x.metros !== null ? `${x.metros} m` : 'Sin medir'].filter(Boolean).join(' · ')}
                                </span>
                            </span>
                            <span className="text-right flex-shrink-0">
                                {r.listo
                                    ? <span className="text-sm font-bold text-emerald-700">Listo</span>
                                    : <>
                                        <span className="block text-sm font-bold text-amber-600 tabular-nums">Falta {duracion(r.falta)}</span>
                                        {x.listoDesde && <span className="block text-[11px] text-slate-500">{cuando(x.listoDesde, reloj)}</span>}
                                    </>}
                            </span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
