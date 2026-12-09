import { useState } from 'react';
import type { OrdenCorte } from './api';
import { ancho, cuando, Muestra, tonoColor, type Tono } from './formato';
import { mostrar } from '../../compartido/numeros';

// "Órdenes de corte" (decidido con el dueño el 2026-12-02): las órdenes que salen del panel
// (admin/procesos/cortes) para que el cortador vea qué cortar. Por cortar arriba, la que se
// necesita antes primero; abajo, las cortadas de los últimos días. Solo lectura: el corte se
// registra en el panel. Al tocar una orden se ven sus notas, referencias (prendas por talla) y
// los rollos por color con sus capas, metros y si ya están listos.

const metros = (m: number) => `${mostrar(m, 2)} m`;
const plural = (n: number, una: string, varias: string) => `${n.toLocaleString('es-CO')} ${n === 1 ? una : varias}`;
/** "Hoy", "Mañana", "mié 3 dic"… de una fecha sin hora (AAAA-MM-DD). */
const dia = (aaaammdd: string, reloj: number) => cuando(`${aaaammdd}T12:00:00`, reloj).split(',')[0];
const vencida = (aaaammdd: string | null, reloj: number) => !!aaaammdd && new Date(`${aaaammdd}T23:59:59`).getTime() < reloj;

export function ListaOrdenesCorte({ cortes, reloj, vacio }: { cortes: OrdenCorte[]; reloj: number; vacio: string }) {
    const porCortar = cortes.filter(c => c.estado === 'borrador');
    const cortadas = cortes.filter(c => c.estado === 'cortada');
    return (
        <div className="flex flex-col gap-6">
            <Seccion titulo="Por cortar" chip={`${porCortar.length} pendiente${porCortar.length === 1 ? '' : 's'}`} tono="amber"
                cortes={porCortar} reloj={reloj} vacio={vacio} />
            {cortadas.length > 0 && (
                <Seccion titulo="Cortadas" chip="últimos 7 días" tono="emerald" cortes={cortadas} reloj={reloj} vacio="" />
            )}
        </div>
    );
}

function Seccion({ titulo, chip, tono, cortes, reloj, vacio }: {
    titulo: string; chip: string; tono: 'amber' | 'emerald'; cortes: OrdenCorte[]; reloj: number; vacio: string;
}) {
    const [abierta, setAbierta] = useState<string | null>(null);
    const color = tono === 'amber' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200';
    return (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <header className="px-6 py-4 border-b border-slate-100 flex items-center gap-3">
                <h2 className="text-xl font-bold text-slate-900">{titulo}</h2>
                <span className={`text-sm font-semibold border rounded-full px-3 py-0.5 ${color}`}>{chip}</span>
            </header>
            {cortes.length ? (
                <ul className="divide-y divide-slate-100">
                    {cortes.map(c => (
                        <FilaCorte key={c.numero} c={c} reloj={reloj} abierta={abierta === c.numero}
                            onAlternar={() => setAbierta(a => (a === c.numero ? null : c.numero))} />
                    ))}
                </ul>
            ) : <p className="text-sm text-slate-400 text-center py-10">{vacio}</p>}
        </section>
    );
}

function FilaCorte({ c, reloj, abierta, onAlternar }: { c: OrdenCorte; reloj: number; abierta: boolean; onAlternar: () => void }) {
    const porCortar = c.estado === 'borrador';
    const listos = c.rollos.filter(r => r.listo).length;
    const atrasada = porCortar && vencida(c.fechaRequerida, reloj);
    return (
        <li>
            <button type="button" onClick={onAlternar} aria-expanded={abierta}
                className={`w-full text-left px-6 py-4 flex items-center gap-4 cursor-pointer transition-colors ${abierta ? 'bg-slate-50' : 'hover:bg-slate-50/70'}`}>
                <span className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${porCortar ? 'bg-gh-primarySoft text-gh-primaryHover' : 'bg-emerald-50 text-emerald-600'}`}>
                    <i className={`fi ${porCortar ? 'fi-rr-scissors' : 'fi-rr-check'} text-xl leading-none`} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold text-slate-900 truncate">
                        <span className="font-mono">{c.numero}</span> · {c.tela}
                    </span>
                    <span className="block text-sm text-slate-500 truncate">
                        Trazo {metros(c.largoM)} × {metros(c.anchoM)} · {c.referencias.map(r => r.estilo).join(', ') || 'Sin referencias'}
                    </span>
                </span>
                <span className="hidden sm:block w-36 flex-shrink-0">
                    <span className="block text-base font-bold text-slate-900 tabular-nums">{plural(c.prendas, 'prenda', 'prendas')}</span>
                    <span className="block text-xs text-slate-500 tabular-nums">{plural(c.capas, 'capa', 'capas')} · {plural(c.rollos.length, 'rollo', 'rollos')}</span>
                </span>
                <span className="w-52 flex-shrink-0 text-right">
                    {porCortar ? (
                        <>
                            <span className={`inline-flex items-center gap-1.5 rounded-full border text-sm font-bold px-3 py-1 ${listos === c.rollos.length ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
                                {listos} de {c.rollos.length} rollos listos
                            </span>
                            {c.fechaRequerida && (
                                <span className={`block text-xs font-semibold mt-1 ${atrasada ? 'text-rose-600' : 'text-slate-600'}`}>
                                    {atrasada ? 'Atrasada · ' : ''}Para {dia(c.fechaRequerida, reloj).toLowerCase()}
                                </span>
                            )}
                        </>
                    ) : (
                        <>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold px-3 py-1">Cortada</span>
                            {c.cortadaEn && <span className="block text-xs text-slate-500 mt-1">{cuando(c.cortadaEn, reloj)}</span>}
                        </>
                    )}
                </span>
                <i className={`fi fi-rr-angle-small-down text-slate-400 text-xl leading-none transition-transform ${abierta ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {abierta && <DetalleCorte c={c} />}
        </li>
    );
}

type RolloCorte = OrdenCorte['rollos'][number];
type Grupo = { clave: string; tono: Tono | null; anchoMin: number | null; anchoMax: number | null; rollos: RolloCorte[] };

/** Diferencia de ancho que todavía cuenta como el mismo grupo (decidido con el dueño el 2026-12-02). */
const TOLERANCIA_ANCHO_CM = 2;
const cm = (m: number) => Math.round(m * 100);
const ORDEN_TONO = (t: Tono | null) => (t === 'claro' ? 0 : t === 'oscuro' ? 1 : 2);
const NOMBRE_TONO = (t: Tono | null) => (t === 'claro' ? 'Claros' : t === 'oscuro' ? 'Oscuros' : 'Sin tono');

/**
 * Los rollos por [tono del color][ancho] (2026-12-02): claros con claros y oscuros con oscuros
 * (tonoColor), y dentro de cada tono por el ancho medido al tender, no el largo. De menor a
 * mayor ancho, un rollo entra al grupo si no se pasa más de TOLERANCIA_ANCHO_CM del más angosto
 * del grupo (ningún grupo abre más de 2 cm). Sin ancho medido van en su propio grupo, al final
 * de su tono; un color sin muestra va en "Sin tono".
 */
function agruparRollos(rollos: RolloCorte[]): Grupo[] {
    const ordenados = rollos.map(r => ({ r, tono: tonoColor(r.colorHex) }))
        .sort((a, b) => ORDEN_TONO(a.tono) - ORDEN_TONO(b.tono)
            || (a.r.anchoM ?? Infinity) - (b.r.anchoM ?? Infinity)
            || (a.r.color ?? '').localeCompare(b.r.color ?? '', 'es')
            || a.r.codigo.localeCompare(b.r.codigo, 'es', { numeric: true }));
    const grupos: Grupo[] = [];
    for (const { r, tono } of ordenados) {
        const g = grupos[grupos.length - 1];
        const cabe = g && g.tono === tono && (r.anchoM === null
            ? g.anchoMin === null
            : g.anchoMin !== null && cm(r.anchoM) - cm(g.anchoMin) <= TOLERANCIA_ANCHO_CM);
        if (cabe) {
            g.rollos.push(r);
            if (r.anchoM !== null) g.anchoMax = r.anchoM;
        } else {
            grupos.push({ clave: `${tono ?? ''}|${r.anchoM ?? ''}`, tono, anchoMin: r.anchoM, anchoMax: r.anchoM, rollos: [r] });
        }
    }
    return grupos;
}

/** Los colores de un grupo, sin repetir, con su muestra. */
const coloresDe = (g: Grupo) => [...new Map(g.rollos.map(r => [r.color ?? '', { color: r.color, colorHex: r.colorHex }])).values()];

/** "Ancho 1,50 m" o, si el grupo junta anchos cercanos, "Ancho 1,50–1,52 m". */
const textoAncho = (g: Grupo) => (g.anchoMin === null || g.anchoMax === null ? 'Ancho sin medir'
    : cm(g.anchoMin) === cm(g.anchoMax) ? `Ancho ${ancho(g.anchoMin)}` : `Ancho ${ancho(g.anchoMin).replace(' m', '')}–${ancho(g.anchoMax)}`);

function DetalleCorte({ c }: { c: OrdenCorte }) {
    const grupos = agruparRollos(c.rollos);
    const porCapa = c.capas ? c.prendas / c.capas : 0;
    const seleccionable = c.estado === 'borrador';
    // Rollos elegidos (por código). Arranca vacío; se elige uno a uno o el grupo entero.
    const [elegidos, setElegidos] = useState<Set<string>>(() => new Set());
    const alternar = (codigos: string[], marcar: boolean) => setElegidos(prev => {
        const sig = new Set(prev);
        codigos.forEach(cod => (marcar ? sig.add(cod) : sig.delete(cod)));
        return sig;
    });
    const sel = c.rollos.filter(r => elegidos.has(r.codigo));
    const capasSel = sel.reduce((s, r) => s + r.capas, 0);
    return (
        <div className="px-6 pb-6 bg-slate-50 flex flex-col gap-5">
            {c.notas && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <span className="font-bold">Notas: </span>{c.notas}
                </p>
            )}
            <div>
                <h3 className="text-sm font-bold text-slate-700 mb-2">Referencias</h3>
                <ul className="grid sm:grid-cols-2 gap-2">
                    {c.referencias.map(r => (
                        <li key={r.estilo} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                            <span className="flex items-baseline justify-between gap-3">
                                <span className="font-bold text-slate-900">{r.estilo}</span>
                                <span className="text-sm font-semibold text-slate-600 tabular-nums whitespace-nowrap">{plural(r.prendas, 'prenda', 'prendas')}</span>
                            </span>
                            <span className="mt-2 flex flex-wrap gap-1.5">
                                {r.tallas.map(t => (
                                    <span key={t.talla} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                                        {t.talla} · {t.prendas.toLocaleString('es-CO')}
                                    </span>
                                ))}
                            </span>
                        </li>
                    ))}
                </ul>
            </div>
            <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                    <h3 className="text-sm font-bold text-slate-700">Rollos por tono y ancho</h3>
                    {seleccionable && (
                        <span className="flex items-center gap-3 text-sm">
                            <span className={`font-semibold tabular-nums ${sel.length ? 'text-gh-primaryHover' : 'text-slate-400'}`} role="status">
                                {sel.length ? `${plural(sel.length, 'rollo elegido', 'rollos elegidos')} · ${plural(capasSel, 'capa', 'capas')} · ${plural(Math.round(porCapa * capasSel), 'prenda', 'prendas')}` : 'Ningún rollo elegido'}
                            </span>
                            {sel.length > 0 && (
                                <button type="button" onClick={() => setElegidos(new Set())} className="font-semibold text-slate-500 hover:text-slate-800 underline underline-offset-2 cursor-pointer">Quitar todos</button>
                            )}
                        </span>
                    )}
                </div>
                <div className="flex flex-col gap-4">
                    {grupos.map(g => {
                        const codigos = g.rollos.map(r => r.codigo);
                        const marcados = codigos.filter(cod => elegidos.has(cod)).length;
                        const capas = g.rollos.reduce((s, r) => s + r.capas, 0);
                        return (
                            <div key={g.clave}>
                                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 mb-1.5">
                                    {seleccionable && (
                                        <input type="checkbox" className="w-5 h-5 accent-[var(--color-gh-primaryHover)] cursor-pointer"
                                            aria-label={`Elegir todos los rollos ${NOMBRE_TONO(g.tono).toLowerCase()}, ${textoAncho(g).toLowerCase()}`}
                                            checked={marcados === codigos.length}
                                            ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < codigos.length; }}
                                            onChange={(e) => alternar(codigos, e.target.checked)} />
                                    )}
                                    <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${g.tono === 'oscuro' ? 'bg-slate-700 text-white' : g.tono === 'claro' ? 'bg-white text-slate-700 ring-1 ring-slate-300' : 'bg-slate-100 text-slate-500'}`}>{NOMBRE_TONO(g.tono)}</span>
                                    <span className={`rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${g.anchoMin !== null ? 'bg-slate-800 text-white' : 'bg-amber-100 text-amber-800'}`}>
                                        {textoAncho(g)}
                                    </span>
                                    <span className="text-slate-500 font-normal">· {plural(g.rollos.length, 'rollo', 'rollos')} · {plural(capas, 'capa', 'capas')} · {plural(Math.round(porCapa * capas), 'prenda', 'prendas')}</span>
                                </div>
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 mb-2 pl-7">
                                    {coloresDe(g).map(x => (
                                        <span key={x.color ?? ''} className="inline-flex items-center gap-1.5"><Muestra hex={x.colorHex} tam="w-4 h-4" />{x.color || 'Sin color'}</span>
                                    ))}
                                </p>
                                <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                                    {g.rollos.map(r => <TarjetaRollo key={r.codigo} r={r} cortada={!seleccionable}
                                        elegido={elegidos.has(r.codigo)} onAlternar={() => alternar([r.codigo], !elegidos.has(r.codigo))} />)}
                                </ul>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

function TarjetaRollo({ r, cortada, elegido, onAlternar }: { r: RolloCorte; cortada: boolean; elegido: boolean; onAlternar: () => void }) {
    const cuerpo = (
        <>
            <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-lg font-black text-slate-900 leading-tight">{r.codigo}</span>
                {!cortada && (
                    <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 ${elegido ? 'bg-gh-primaryHover border-gh-primaryHover text-white' : 'border-slate-300 bg-white'}`} aria-hidden="true">
                        {elegido && <i className="fi fi-rr-check text-[10px] leading-none" />}
                    </span>
                )}
            </span>
            <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 mt-0.5"><Muestra hex={r.colorHex} tam="w-4 h-4" /><span className="truncate">{r.color || 'Sin color'}</span></span>
            <span className="block text-sm font-semibold text-slate-600 tabular-nums">{plural(r.capas, 'capa', 'capas')} · {metros(r.metros)}</span>
            {r.anchoM !== null && <span className="block text-xs text-slate-500 tabular-nums">Ancho {ancho(r.anchoM)}</span>}
            {!cortada && <span className={`block text-xs font-semibold mt-0.5 ${r.listo ? 'text-emerald-700' : 'text-amber-700'}`}>{r.estado}</span>}
        </>
    );
    if (cortada) return <li className="rounded-xl border border-slate-200 bg-white px-4 py-3">{cuerpo}</li>;
    return (
        <li>
            <button type="button" onClick={onAlternar} aria-pressed={elegido}
                className={`w-full text-left rounded-xl border-2 bg-white px-4 py-3 cursor-pointer transition-colors ${elegido ? 'border-gh-primaryHover bg-gh-primarySoft/40' : r.listo ? 'border-slate-200 hover:border-slate-400' : 'border-amber-200 hover:border-amber-400'}`}>
                {cuerpo}
            </button>
        </li>
    );
}
