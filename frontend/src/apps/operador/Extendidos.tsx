import { useState } from 'react';
import type { LoteExtendido, RolloExtendido } from './api';
import type { TipoAccion } from './AccionRollos';
import { ancho, cuando, cuentaRegresiva, duracion, kilos, Muestra, reposo, telaColor } from './formato';

// Lotes en reposo (rediseño del 2026-12-02, pensado para tablet): una fila compacta
// por lote, la que queda lista primero arriba, en una caja de alto fijo con su propio scroll,
// para que muchos lotes nunca empujen la tabla de lotes por medir. Al tocar un lote se
// despliegan sus rollos (la fila muestra cuántos ya están listos), cada uno con cuánto le falta para terminar el reposo (cuenta
// regresiva que corre cada segundo) y, mientras reposa, su botón "Finalizar reposo"
// (2026-12-02) para dejarlo listo ya si hace falta en un corte.

export function ListaExtendidos({ lotes, total, reloj, vacio, onAccion }: {
    lotes: LoteExtendido[]; total: number; reloj: number; vacio: string; onAccion: (tipo: TipoAccion, l: LoteExtendido, rollos: RolloExtendido[]) => void;
}) {
    const [abierto, setAbierto] = useState<string | null>(null);
    const listos = lotes.filter(l => reposo(l.tendidoEn, l.listoDesde, reloj).listo).length;
    return (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <header className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-bold text-slate-900 flex items-center gap-3">
                    Lotes en reposo
                    <span className="text-sm font-semibold border rounded-full px-3 py-0.5 bg-emerald-50 text-emerald-700 border-emerald-200">{total} en reposo o listos</span>
                </h2>
                <p className="text-sm text-slate-500">{listos ? `${listos} listo${listos === 1 ? '' : 's'} para cortar` : 'Toca un lote para ver cuánto le falta a cada rollo'}</p>
            </header>
            {lotes.length ? (
                // Alto fijo con scroll propio: la tabla de abajo no se mueve aunque haya muchos.
                <ul className="max-h-[26rem] overflow-y-auto divide-y divide-slate-100">
                    {lotes.map(l => {
                        const clave = `${l.lote}|${l.mesa ?? ''}`;
                        return <FilaLote key={clave} l={l} reloj={reloj} abierto={abierto === clave} onAlternar={() => setAbierto(a => (a === clave ? null : clave))} onAccion={(tipo, rollos) => onAccion(tipo, l, rollos)} />;
                    })}
                </ul>
            ) : <p className="text-sm text-slate-400 text-center py-10">{vacio}</p>}
        </section>
    );
}

function FilaLote({ l, reloj, abierto, onAlternar, onAccion }: { l: LoteExtendido; reloj: number; abierto: boolean; onAlternar: () => void; onAccion: (tipo: TipoAccion, rollos: RolloExtendido[]) => void }) {
    const r = reposo(l.tendidoEn, l.listoDesde, reloj);
    const listos = l.rollos.filter(x => reposo(x.tendidoEn, x.listoDesde, reloj).listo).length;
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
                    <RollosListos listos={listos} total={l.rollos.length} />
                </span>
                <span className="hidden md:block w-40 flex-shrink-0">
                    <span className="block h-2 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={r.avance} aria-valuemin={0} aria-valuemax={100} aria-label="Avance del reposo">
                        <span className={`block h-full rounded-full ${r.listo ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${r.avance}%` }} />
                    </span>
                    <span className="block text-xs text-slate-500 mt-1 tabular-nums">{r.avance}% del reposo ({l.reposoHoras} h)</span>
                </span>
                <span className="w-56 flex-shrink-0 text-right">
                    {r.listo
                        ? <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold px-3 py-1"><i className="fi fi-rr-scissors leading-none" aria-hidden="true" />Listo para cortar</span>
                        : <>
                            <span className="block text-lg font-black text-amber-600 tabular-nums leading-tight">Falta {cuentaRegresiva(r.falta)}</span>
                            {l.listoDesde && <span className="block text-xs text-slate-500">Listo {cuando(l.listoDesde, reloj).toLowerCase()}</span>}
                        </>}
                </span>
                <i className={`fi fi-rr-angle-small-down text-slate-400 text-xl leading-none transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {abierto && <RollosDelLote l={l} reloj={reloj} onAccion={onAccion} />}
        </li>
    );
}

/**
 * Cuántos rollos del lote ya están listos para cortar (2026-12-02): un segmento por rollo, verde
 * los listos y ámbar los que reposan (con muchos rollos, una barra continua). Se ve también en
 * tablet: es lo primero que busca el cortador para saber si ya puede usar el lote.
 */
function RollosListos({ listos, total }: { listos: number; total: number }) {
    const segmentos = total <= 24;
    return (
        <span className="flex items-center gap-3 mt-2">
            <span className="flex-1 max-w-xs h-2.5 flex gap-0.5" role="progressbar" aria-valuenow={listos} aria-valuemin={0} aria-valuemax={total}
                aria-label={`${listos} de ${total} rollos listos para cortar`}>
                {segmentos
                    ? Array.from({ length: total }, (_, i) => (
                        <span key={i} className={`flex-1 h-full first:rounded-l-full last:rounded-r-full ${i < listos ? 'bg-emerald-500' : 'bg-amber-200'}`} />
                    ))
                    : <span className="flex-1 h-full rounded-full bg-amber-200 overflow-hidden">
                        <span className="block h-full bg-emerald-500" style={{ width: `${(listos / Math.max(total, 1)) * 100}%` }} />
                    </span>}
            </span>
            <span className={`text-xs font-bold tabular-nums whitespace-nowrap ${listos === total ? 'text-emerald-700' : 'text-slate-600'}`}>
                {listos} de {total} listo{total === 1 ? '' : 's'}
            </span>
        </span>
    );
}

function RollosDelLote({ l, reloj, onAccion }: { l: LoteExtendido; reloj: number; onAccion: (tipo: TipoAccion, rollos: RolloExtendido[]) => void }) {
    const enReposo = l.rollos.filter(x => !reposo(x.tendidoEn, x.listoDesde, reloj).listo);
    return (
        <div className="px-6 pb-5 bg-slate-50">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <p className="text-xs text-slate-500">
                    {l.tendidoEn ? `Tendido ${cuando(l.tendidoEn, reloj).toLowerCase()}` : 'Tendido'}{l.responsable ? ` por ${l.responsable}` : ''}
                </p>
                {/* Todos los del lote a la vez: solo si hay más de uno en reposo (con uno, su tarjeta basta). */}
                {enReposo.length > 1 && (
                    <button type="button" onClick={() => onAccion('finalizar', enReposo)} className="btn btn-secondary">
                        <i className="fi fi-rr-hourglass-end leading-none" aria-hidden="true" />Finalizar los {enReposo.length} en reposo
                    </button>
                )}
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {l.rollos.map(x => {
                    const r = reposo(x.tendidoEn, x.listoDesde, reloj);
                    return (
                        <li key={x.codigo} className={`rounded-xl border bg-white px-4 py-3 flex flex-col gap-2.5 ${r.listo ? 'border-emerald-200' : 'border-amber-200'}`}>
                            <div className="flex items-center justify-between gap-3">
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
                                            <span className="block text-sm font-bold text-amber-600 tabular-nums">Falta {cuentaRegresiva(r.falta)}</span>
                                            {x.listoDesde && <span className="block text-[11px] text-slate-500">{cuando(x.listoDesde, reloj)}</span>}
                                        </>}
                                </span>
                            </div>
                            {/* Terminado a mano mucho antes de lo recomendado: que se note en la tarjeta. */}
                            {r.listo && x.finalizadoManual && (
                                <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                                    <i className="fi fi-rr-hand leading-none mt-0.5" aria-hidden="true" />
                                    <span>Finalizado manualmente{x.finalizadoManual.por ? ` por ${x.finalizadoManual.por}` : ''}, {duracion(x.finalizadoManual.antesMin * 60_000)} antes de lo recomendado</span>
                                </p>
                            )}
                            <div className="flex items-center gap-2">
                                {/* Finalizar solo mientras reposa: uno listo ya entra a la orden de corte. */}
                                {!r.listo && (
                                    <button type="button" onClick={() => onAccion('finalizar', [x])} className="btn btn-secondary flex-1">
                                        <i className="fi fi-rr-hourglass-end leading-none" aria-hidden="true" />Finalizar reposo
                                    </button>
                                )}
                                {/* Al tender aparece un defecto: el rollo vuelve al proveedor (2026-12-02). */}
                                <button type="button" onClick={() => onAccion('devolver', [x])} title={`Devolver ${x.codigo} al proveedor`}
                                    className={`btn btn-secondary !text-rose-600 hover:!border-rose-300 ${r.listo ? 'flex-1' : ''}`}>
                                    <i className="fi fi-rr-undo leading-none" aria-hidden="true" />Devolver
                                </button>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
