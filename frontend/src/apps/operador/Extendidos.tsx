import type { LoteExtendido, OrdenCorte, RolloExtendido } from './api';
import { BotonDevolver, type TipoAccion } from './AccionRollos';
import { ancho, BarraAvance, cuando, cuentaRegresiva, duracion, Estado, fraccionEntre, kilos, Muestra, plural, porcentaje, reposo, Rollo, Rollos, telaColor } from './formato';
import { Bloque, CabeceraDetalle, Datos, Detalle, FilaLista } from '../../compartido/ListaDetalle';
import { Boton } from '../../compartido/formulario';

// Lotes tendidos en mesa: "Listo para cortar" (los que tienen algún rollo que terminó el reposo)
// y "En reposo" (los que tienen alguno reposando). Un lote a medias sale en las dos, y cada
// vista pone primero los rollos de lo suyo. La cuenta regresiva de cada rollo corre cada segundo
// ("Falta 2 h 10 min 05 s"). Mientras un rollo reposa se puede finalizar a mano (2026-12-02) y,
// listo o no, devolver si tiene un defecto.

export type ModoMesa = 'listo' | 'reposo';

/** Cuántos rollos del lote ya terminaron el reposo. */
export const listosDe = (l: LoteExtendido, reloj: number) => l.rollos.filter(x => reposo(x.tendidoEn, x.listoDesde, reloj).listo).length;

/** El rollo del lote que primero termina su reposo (el que manda en la fila de "En reposo"). */
const proximo = (l: LoteExtendido, reloj: number) => l.rollos
    .map(x => reposo(x.tendidoEn, x.listoDesde, reloj))
    .filter(r => !r.listo)
    .sort((a, b) => a.falta - b.falta)[0];

export function FilaMesa({ l, modo, reloj, elegida, onElegir }: { l: LoteExtendido; modo: ModoMesa; reloj: number; elegida: boolean; onElegir: () => void }) {
    const listos = listosDe(l, reloj);
    const sig = proximo(l, reloj);
    return (
        <FilaLista elegida={elegida} onElegir={onElegir} inicio={<Muestra hex={l.colorHex} tam="w-10 h-10" />}
            titulo={telaColor(l)} sub={<><span className="font-mono">{l.lote}</span>{l.orden ? ` · ${l.orden}` : ''}{l.mesa ? ` · ${l.mesa}` : ''}</>}
            abajo={<RollosListos avances={l.rollos.map(x => reposo(x.tendidoEn, x.listoDesde, reloj))} />}
            fin={modo === 'listo' || !sig
                ? <span className="text-[13px] font-bold text-emerald-700 tabular-nums">{listos} de {l.rollos.length}</span>
                : <span className="block text-[13px] font-bold text-amber-700 tabular-nums">{duracion(sig.falta)}</span>} />
    );
}

/**
 * Cuántos rollos del lote ya están listos (2026-12-02): un segmento por rollo. Desde el
 * 2026-12-11 cada segmento se llena con el avance de SU reposo (ámbar) y queda verde al terminar,
 * así la fila dice de un vistazo cuánto le falta al lote. Con muchos rollos, una barra continua.
 */
function RollosListos({ avances }: { avances: { listo: boolean; fraccion: number }[] }) {
    const total = avances.length;
    const listos = avances.filter(a => a.listo).length;
    const orden = [...avances].sort((a, b) => b.fraccion - a.fraccion);
    return (
        <span className="mt-1.5 flex h-1.5 max-w-[11rem] gap-0.5" role="img" aria-label={`${listos} de ${total} rollos listos para cortar`}>
            {total <= 24
                ? orden.map((a, i) => (
                    <span key={i} className="relative flex-1 h-full overflow-hidden bg-slate-900/[0.07] first:rounded-l-full last:rounded-r-full">
                        <span className={`absolute inset-y-0 left-0 transition-[width,background-color] duration-1000 ease-linear motion-reduce:transition-none ${a.listo ? 'bg-emerald-500' : 'bg-amber-400'}`}
                            style={{ width: `${(a.listo ? 1 : a.fraccion) * 100}%` }} />
                    </span>
                ))
                : <span className="flex-1 h-full rounded-full bg-amber-300 overflow-hidden">
                    <span className="block h-full bg-emerald-500 transition-[width] duration-700 ease-out" style={{ width: `${(listos / Math.max(total, 1)) * 100}%` }} />
                </span>}
        </span>
    );
}

/**
 * Reposo del lote entero: del primer rollo tendido al último que termina. Va bajo los datos del
 * detalle mientras quede algún rollo reposando.
 */
function ReposoDelLote({ l, reloj }: { l: LoteExtendido; reloj: number }) {
    const desdes = l.rollos.map(x => x.tendidoEn).filter((v): v is string => !!v).map(v => new Date(v).getTime());
    const hastas = l.rollos.map(x => x.listoDesde).filter((v): v is string => !!v).map(v => new Date(v).getTime());
    if (!desdes.length || !hastas.length) return null;
    const hasta = Math.max(...hastas);
    if (reloj >= hasta) return null;
    const fraccion = fraccionEntre(Math.min(...desdes), hasta, reloj);
    return (
        <section className="rounded-2xl border border-slate-200 px-5 py-4" aria-label="Reposo del lote">
            <div className="flex items-baseline justify-between gap-4 mb-3">
                <div className="min-w-0">
                    <h2 className="text-[17px] font-bold text-slate-900">Reposo del lote</h2>
                    <p className="text-sm text-slate-500">Todo el lote queda listo {cuando(new Date(hasta).toISOString(), reloj).toLowerCase()}</p>
                </div>
                <span className="text-[26px] font-extrabold tracking-[-0.02em] tabular-nums text-amber-700">{porcentaje(fraccion)}</span>
            </div>
            <BarraAvance fraccion={fraccion} listo={false} grande etiqueta={`Reposo del lote ${l.lote}`} />
        </section>
    );
}

export function DetalleMesa({ l, modo, reloj, cortes, onVolver, volverTexto, onAccion, onIrACorte, onSeparar, onAsignar, onCorregirAncho }: {
    l: LoteExtendido; modo: ModoMesa; reloj: number;
    /** Órdenes por cortar que llevan rollos de este lote. */
    cortes: OrdenCorte[];
    onVolver: () => void; volverTexto: string;
    onAccion: (tipo: TipoAccion, rollos: RolloExtendido[]) => void;
    /** Abre esa orden en "Órdenes de corte". */
    onIrACorte: (numero: string) => void;
    /** Separar un rollo en reposo para un corte sin tela, o soltarlo (2026-12-11). */
    onSeparar: (modo: 'separar' | 'soltar', rollo: RolloExtendido) => void;
    /** Un rollo listo: su largo y el corte al que va (2026-12-15). */
    onAsignar: (rollo: RolloExtendido) => void;
    /** Corregir el ancho escrito al tender (2026-12-16): no en un rollo que ya está en una orden. */
    onCorregirAncho: (rollo: RolloExtendido) => void;
}) {
    const estados = new Map(l.rollos.map(x => [x.codigo, reposo(x.tendidoEn, x.listoDesde, reloj)]));
    const listos = l.rollos.filter(x => estados.get(x.codigo)!.listo);
    const enReposo = l.rollos.filter(x => !estados.get(x.codigo)!.listo);
    // Primero los de la vista: en "Listo para cortar", los listos; en "En reposo", los que reposan.
    const rollos = modo === 'listo' ? [...listos, ...enReposo] : [...enReposo, ...listos];
    const anchoTexto = l.anchoMinM === null ? 'Sin medir'
        : l.anchoMaxM !== null && Math.round(l.anchoMaxM * 100) !== Math.round(l.anchoMinM * 100)
            ? `${ancho(l.anchoMinM).replace(' m', '')}–${ancho(l.anchoMaxM)}` : ancho(l.anchoMinM);
    const sig = proximo(l, reloj);
    return (
        <Detalle clave={`${l.lote}|${l.mesa ?? ''}`} onVolver={onVolver} volverTexto={volverTexto}
            cabecera={<CabeceraDetalle inicio={<Muestra hex={l.colorHex} tam="w-14 h-14" />} titulo={telaColor(l)}
                contexto={<><span className="font-mono">{l.lote}</span>{[l.orden, l.proveedor, l.mesa].filter(Boolean).map(v => ` · ${v}`).join('')}</>}
                estado={enReposo.length
                    ? <Estado tono="reposo" icono="fi-rr-hourglass-end">{listos.length ? `${listos.length} de ${l.rollos.length} listos` : 'En reposo'}</Estado>
                    : <Estado tono="listo" icono="fi-rr-scissors">Listo para cortar</Estado>} />}
            pie={enReposo.length > 1 ? (
                <Boton variante="secondary" icono="fi-rr-hourglass-end" onClick={() => onAccion('finalizar', enReposo)}>
                    Finalizar los {enReposo.length} en reposo
                </Boton>
            ) : undefined}>
            <Datos items={[
                ['Rollos listos', `${listos.length} de ${l.rollos.length}`, listos.length ? 'text-emerald-700' : undefined],
                sig ? ['Próximo listo en', duracion(sig.falta), 'text-amber-700'] : [`Reposo de ${l.reposoHoras} h`, 'Cumplido', 'text-emerald-700'],
                ['Peso', kilos(l.kg)],
                ['Ancho', anchoTexto]
            ]} />
            <ReposoDelLote l={l} reloj={reloj} />
            {cortes.length > 0 && (
                <Bloque titulo="Va en las órdenes de corte">
                    <ul className="flex flex-wrap gap-2">
                        {cortes.map(c => (
                            <li key={c.numero}>
                                <button type="button" onClick={() => onIrACorte(c.numero)}
                                    className="h-11 rounded-xl border border-slate-200 bg-white px-3.5 text-sm inline-flex items-center gap-1 cursor-pointer transition-[border-color,background-color,transform] duration-150 hover:border-gh-primary active:scale-[0.97] active:bg-gh-primarySoft">
                                    <span className="font-mono font-bold">{c.numero}</span>
                                    <span className="text-slate-500"> · {plural(c.rollos.filter(r => r.lote === l.lote).length, 'rollo', 'rollos')} de este lote</span>
                                    <i className="fi fi-rr-angle-small-right text-slate-400 leading-none" aria-hidden="true" />
                                </button>
                            </li>
                        ))}
                    </ul>
                </Bloque>
            )}
            <Bloque titulo="Rollos" lado={<p className="text-sm text-slate-500">
                {l.tendidoEn ? `Tendido ${cuando(l.tendidoEn, reloj).toLowerCase()}` : 'Tendido'}{l.responsable ? ` por ${l.responsable}` : ''} · reposo de {l.reposoHoras} h
            </p>}>
                <Rollos>
                    {rollos.map(x => {
                        const r = estados.get(x.codigo)!;
                        // Listo y todavía sin orden: tocarlo pide su largo y el corte al que va. Si ya
                        // tiene largo y está separado, no queda nada que asignar: abre su orden.
                        const tocar = !r.listo || x.enCorte ? undefined
                            : x.separadoPara && x.metros !== null ? () => onIrACorte(x.separadoPara!) : () => onAsignar(x);
                        return (
                            <Rollo key={x.codigo} codigo={x.codigo} tono={r.listo ? 'listo' : 'reposo'} onTocar={tocar}
                                ayudaTocar={tocar ? (x.separadoPara && x.metros !== null ? `Abrir la orden de corte ${x.separadoPara}` : `Largo y corte de ${x.codigo}`) : undefined}
                                medidas={[x.anchoM !== null ? ancho(x.anchoM) : 'Ancho sin medir', x.kg !== null ? kilos(x.kg) : null, x.metros !== null ? `${x.metros.toLocaleString('es-CO')} m de largo` : null].filter(Boolean).join(' · ')}
                                estado={r.listo
                                    ? <span className="text-sm font-bold text-emerald-700 inline-flex items-center gap-1">Listo{tocar && <i className="fi fi-rr-angle-small-right leading-none" aria-hidden="true" />}</span>
                                    : x.listoDesde && <span className="text-xs text-slate-500">{cuando(x.listoDesde, reloj)}</span>}
                                tiempo={r.listo ? (tocar && !x.separadoPara && (
                                    <span className="text-[13px] font-semibold text-gh-primaryHover">
                                        {x.metros === null ? 'Toca para escribir su largo y asignarle un corte' : 'Toca para asignarle un corte'}
                                    </span>
                                )) : (
                                    <span className="flex flex-col gap-2">
                                        <span className="flex items-baseline justify-between gap-3 text-sm font-bold tabular-nums text-amber-800">
                                            <span>Falta {cuentaRegresiva(r.falta)}</span>
                                            <span className="text-[13px] text-amber-700/80">{porcentaje(r.fraccion)}</span>
                                        </span>
                                        <BarraAvance fraccion={r.fraccion} listo={false} etiqueta={`Reposo de ${x.codigo}`} />
                                    </span>
                                )}
                                nota={(x.separadoPara || (r.listo && x.finalizadoManual)) && <>
                                    {/* Apartado para un corte sin tela: ninguna otra orden lo toma. */}
                                    {x.separadoPara && (
                                        <p className="flex items-center gap-2 rounded-xl bg-gh-primarySoft pl-3 pr-1 py-1 text-sm font-semibold text-slate-900">
                                            <i className="fi fi-rr-bookmark leading-none text-gh-primaryHover" aria-hidden="true" />
                                            <button type="button" onClick={() => onIrACorte(x.separadoPara!)} title={`Abrir la orden de corte ${x.separadoPara}`}
                                                className="min-w-0 flex-1 min-h-11 text-left cursor-pointer rounded-lg hover:underline underline-offset-2">
                                                Separado para <span className="font-mono">{x.separadoPara}</span>
                                            </button>
                                            <button type="button" onClick={() => onSeparar('soltar', x)} aria-label={`Soltar ${x.codigo} de ${x.separadoPara}`}
                                                className="h-11 px-3 rounded-lg text-sm font-semibold text-gh-primaryHover cursor-pointer transition-[background-color,transform] duration-150 hover:bg-white/70 active:scale-[0.97]">
                                                Soltar
                                            </button>
                                        </p>
                                    )}
                                    {r.listo && x.finalizadoManual && (
                                        <p className="text-xs font-semibold text-amber-800 bg-amber-100/70 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                                            <i className="fi fi-rr-hand leading-none mt-0.5" aria-hidden="true" />
                                            <span>Finalizado a mano{x.finalizadoManual.por ? ` por ${x.finalizadoManual.por}` : ''}, {duracion(x.finalizadoManual.antesMin * 60_000)} antes de lo recomendado</span>
                                        </p>
                                    )}
                                </>}
                                acciones={<>
                                    {/* Le sirve (por ancho) a un corte que espera tela: se aparta para él. */}
                                    {!r.listo && x.aptoPara.length > 0 && (
                                        <button type="button" onClick={() => onSeparar('separar', x)}
                                            className="basis-full h-11 px-3 rounded-xl inline-flex items-center justify-center gap-2 bg-gh-primarySoft text-sm font-bold text-gh-primaryHover cursor-pointer transition-[background-color,transform] duration-150 hover:bg-gh-primary/30 active:scale-[0.97]">
                                            <i className="fi fi-rr-bookmark leading-none" aria-hidden="true" />
                                            {x.aptoPara.length === 1 ? <>Separar para <span className="font-mono">{x.aptoPara[0]}</span></> : `Separar para un corte (${x.aptoPara.length})`}
                                        </button>
                                    )}
                                    {/* Finalizar solo mientras reposa: uno listo ya entra a la orden de corte. */}
                                    {!r.listo && (
                                        <button type="button" onClick={() => onAccion('finalizar', [x])} aria-label={`Finalizar el reposo de ${x.codigo}`}
                                            className="btn btn-secondary flex-1 min-w-0 !h-11 !px-3">
                                            <i className="fi fi-rr-hourglass-end leading-none" aria-hidden="true" />Finalizar
                                        </button>
                                    )}
                                    {/* Al tender aparece un defecto: el rollo vuelve al proveedor (2026-12-02). Es la
                                        acción rara, así que va pequeña y a la derecha. */}
                                    {/* Ancho mal escrito al tender (2026-12-16). En una orden ya no se cambia. */}
                                    {!x.enCorte && (
                                        <button type="button" onClick={() => onCorregirAncho(x)} title={`Corregir el ancho de ${x.codigo}`}
                                            className="flex-shrink-0 h-11 px-3 rounded-xl inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-slate-100 active:scale-[0.97]">
                                            <i className="fi fi-rr-ruler-horizontal leading-none" aria-hidden="true" />Ancho
                                        </button>
                                    )}
                                    {/* Ya es de una orden de corte (2026-12-12): no se devuelve, se corta ahí. */}
                                    {x.enCorte
                                        ? <button type="button" onClick={() => onIrACorte(x.enCorte!)} title={`Abrir la orden de corte ${x.enCorte}`}
                                            className="ml-auto flex-shrink-0 h-11 px-3 -mr-2 rounded-xl inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-emerald-100/70 active:scale-[0.97]">
                                            <i className="fi fi-rr-scissors leading-none" aria-hidden="true" />En <span className="font-mono underline decoration-emerald-700/40 underline-offset-2">{x.enCorte}</span>
                                            <i className="fi fi-rr-angle-small-right leading-none" aria-hidden="true" />
                                        </button>
                                        : <BotonDevolver codigo={x.codigo} onClick={() => onAccion('devolver', [x])} className="ml-auto" />}
                                </>} />
                        );
                    })}
                </Rollos>
            </Bloque>
        </Detalle>
    );
}
