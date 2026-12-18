import { useEffect, useRef, useState, type ReactNode } from 'react';
import { nombrePdfCorte, pasarACortar, pdfCorte, type OrdenCorte, type RolloCorte } from './api';
import { PiezasRollo } from './PiezasRollo';
import { ancho, cuando, dia, Estado, Muestra, plural, reposo, tonoColor, type Tono } from './formato';
import { ErrorApi, guardarArchivo } from '../../compartido/api';
import { Bloque, CabeceraDetalle, Datos, Detalle, FilaLista } from '../../compartido/ListaDetalle';
import { Aviso, Boton } from '../../compartido/formulario';
import { Ventana } from '../../compartido/Ventana';
import { TarjetaSeparable, type RolloSeparable } from './SepararRollos';
import { CapasDelRollo, capasQueCaben, cm, LargoRollo, leerLargo, metros } from './largoRollo';

// "Órdenes de corte" (decidido con el dueño el 2026-12-02): las órdenes que salen del panel
// (admin/procesos/cortes) para que el cortador vea qué cortar. Por cortar arriba, la que se
// necesita antes primero; abajo, las cortadas de los últimos 7 días. Solo lectura: el corte se
// registra en el panel. El detalle trae las notas, las referencias (prendas por talla) y los
// rollos agrupados por tono y ancho, seleccionables ("Pasar a corte" todavía no existe).

const vencida = (aaaammdd: string | null, reloj: number) => !!aaaammdd && new Date(`${aaaammdd}T23:59:59`).getTime() < reloj;

/** El ícono de la orden: tijeras si falta cortarla, chulo si ya se cortó. */
const IconoCorte = ({ porCortar, grande = false }: { porCortar: boolean; grande?: boolean }) => (
    <span className={`${grande ? 'w-14 h-14 rounded-2xl' : 'w-10 h-10 rounded-xl'} flex items-center justify-center flex-shrink-0 ${porCortar ? 'bg-gh-primarySoft text-gh-primaryHover' : 'bg-emerald-50 text-emerald-600'}`} aria-hidden="true">
        <i className={`fi ${porCortar ? 'fi-rr-scissors' : 'fi-rr-check'} ${grande ? 'text-2xl' : 'text-lg'} leading-none`} />
    </span>
);

/** `separados`: códigos de los rollos en reposo apartados para este corte sin tela (2026-12-11). */
export function FilaCorte({ c, reloj, separados = [], elegida, onElegir }: { c: OrdenCorte; reloj: number; separados?: string[]; elegida: boolean; onElegir: () => void }) {
    const porCortar = c.estado === 'borrador';
    const listos = c.rollos.filter(r => r.listo).length;
    const atrasada = porCortar && vencida(c.fechaRequerida, reloj);
    return (
        <FilaLista elegida={elegida} onElegir={onElegir} inicio={<IconoCorte porCortar={porCortar} />}
            titulo={<><span className="font-mono">{c.numero}</span> · {c.tela}</>}
            sub={`${c.sinTela ? (separados.length ? `Separados ${separados.join(', ')}` : 'Sin tela') : plural(c.prendas, 'prenda', 'prendas')} · ${c.referencias.map(r => r.estilo).join(', ') || 'Sin referencias'}`}
            fin={porCortar
                ? <>
                    {c.sinTela
                        ? (separados.length
                            ? <span className="block text-[13px] font-bold text-gh-primaryHover whitespace-nowrap">{plural(separados.length, 'separado', 'separados')}</span>
                            : <span className="block text-[13px] font-bold text-amber-700">Sin tela</span>)
                        : <span className={`block text-[13px] font-bold tabular-nums ${listos === c.rollos.length ? 'text-emerald-700' : 'text-amber-700'}`}>{listos}/{c.rollos.length} listos</span>}
                    {c.fechaRequerida && <span className={`block text-xs font-semibold ${atrasada ? 'text-rose-600' : 'text-slate-500'}`}>{atrasada ? 'Atrasada' : dia(c.fechaRequerida, reloj)}</span>}
                </>
                : c.cortadaEn && <span className="text-xs text-slate-500">{cuando(c.cortadaEn, reloj).split(",")[0]}</span>} />
    );
}

type Grupo = { clave: string; tono: Tono | null; anchoMin: number | null; anchoMax: number | null; rollos: RolloCorte[] };

/** Diferencia de ancho que todavía cuenta como el mismo grupo (decidido con el dueño el 2026-12-02). */
const TOLERANCIA_ANCHO_CM = 2;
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

/**
 * El resumen de una orden de corte: sus cifras, las notas y las referencias con sus prendas por
 * talla. Una sola copia para el detalle de la orden y para la ventana "Ver corte" que abre la
 * ventana de largo y corte (2026-12-18). `separadosAqui`: los rollos en reposo apartados para ella.
 */
export function ResumenCorte({ c, reloj, separadosAqui = 0 }: { c: OrdenCorte; reloj: number; separadosAqui?: number }) {
    const seleccionable = c.estado === 'borrador';
    const listos = c.rollos.filter(r => r.listo).length;
    const atrasada = seleccionable && vencida(c.fechaRequerida, reloj);
    return (
        <>
            <Datos items={[
                ['Prendas', c.sinTela ? '—' : c.prendas.toLocaleString('es-CO')],
                ['Capas', c.sinTela ? '—' : c.capas.toLocaleString('es-CO')],
                c.sinTela
                    ? ['Rollos', separadosAqui ? `${separadosAqui} ${separadosAqui === 1 ? 'separado' : 'separados'}` : 'Sin tela', separadosAqui ? 'text-gh-primaryHover' : 'text-amber-700']
                    : seleccionable
                    ? ['Rollos listos', `${listos} de ${c.rollos.length}`, listos === c.rollos.length ? 'text-emerald-700' : 'text-amber-700']
                    : ['Rollos', String(c.rollos.length)],
                seleccionable
                    ? ['Para', c.fechaRequerida ? dia(c.fechaRequerida, reloj) : 'Sin fecha', atrasada ? 'text-rose-600' : undefined]
                    : ['Cortada', c.cortadaEn ? cuando(c.cortadaEn, reloj) : '—']
            ]} />
            {c.notas && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[15px] text-amber-950 text-pretty">
                    <span className="font-bold">Notas: </span>{c.notas}
                </p>
            )}
            <Bloque titulo="Referencias">
                <ul className="grid sm:grid-cols-2 gap-2.5">
                    {c.referencias.map(r => (
                        <li key={r.estilo} className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
                            <span className="flex items-baseline justify-between gap-3">
                                <span className="font-bold text-slate-900">{r.estilo}</span>
                                <span className="text-sm font-semibold text-slate-600 tabular-nums whitespace-nowrap">{c.sinTela ? '—' : plural(r.prendas, 'prenda', 'prendas')}</span>
                            </span>
                            <span className="mt-2 flex flex-wrap gap-1.5">
                                {r.tallas.map(t => (
                                    <span key={t.talla} className="rounded-md bg-slate-100 px-2 py-0.5 text-[13px] font-semibold text-slate-700 tabular-nums">
                                        {c.sinTela ? t.talla : `${t.talla} · ${t.prendas.toLocaleString('es-CO')}`}
                                    </span>
                                ))}
                            </span>
                        </li>
                    ))}
                </ul>
            </Bloque>
        </>
    );
}

/**
 * El detalle de una orden. Se monta con `key` = número de orden: la selección de rollos es de
 * esa orden y arranca vacía al cambiar de orden.
 */
export function DetalleCorte({ c, reloj, onVolver, volverTexto, separables, onSeparar, onCorregirLargo, onMoverRollo, onListo, onSesionCerrada }: {
    c: OrdenCorte; reloj: number; onVolver: () => void; volverTexto: string;
    /** Rollos en reposo de todas las mesas (para un corte sin tela: los que le sirven y los separados). */
    separables: RolloSeparable[];
    onSeparar: (modo: 'separar' | 'soltar', codigos: string[]) => void;
    /** Corregir el largo de un rollo de la orden, antes de confirmar su despiece (2026-12-18). */
    onCorregirLargo: (rollo: RolloCorte, numero: string) => void;
    /** Pasar un rollo de esta orden a otro corte de su tela (2026-12-18). */
    onMoverRollo: (rollo: RolloCorte, numero: string) => void;
    /** "Pasar a cortar" salió bien: el aviso y recargar el tablero. */
    onListo: (mensaje: string) => void; onSesionCerrada: () => void;
}) {
    const grupos = agruparRollos(c.rollos);
    const porCapa = c.capas ? c.prendas / c.capas : 0;
    const seleccionable = c.estado === 'borrador';
    const atrasada = seleccionable && vencida(c.fechaRequerida, reloj);
    // Rollos elegidos (por código). Arranca vacío; se elige uno a uno o el grupo entero.
    const [elegidos, setElegidos] = useState<Set<string>>(() => new Set());
    const alternar = (codigos: string[], marcar: boolean) => setElegidos(prev => {
        const sig = new Set(prev);
        codigos.forEach(cod => (marcar ? sig.add(cod) : sig.delete(cod)));
        return sig;
    });
    // Los rollos ya despiezados no se eligen para el resumen (ya se cortaron): ni solos ni con su grupo.
    const sel = c.rollos.filter(r => r.piezas === null && elegidos.has(r.codigo));
    const capasSel = sel.reduce((s, r) => s + r.capas, 0);
    const separadosAqui = separables.filter(r => r.separadoPara === c.numero).length;
    // El rollo al que se le están anotando las piezas que salieron (2026-12-15).
    const [anotando, setAnotando] = useState<RolloCorte | null>(null);
    return (
        <Detalle clave={c.numero} onVolver={onVolver} volverTexto={volverTexto}
            cabecera={<CabeceraDetalle inicio={<IconoCorte porCortar={seleccionable} grande />}
                titulo={<><span className="font-mono">{c.numero}</span> · {c.tela}</>}
                contexto={`Trazo de ${metros(c.largoM)} × ${metros(c.anchoM)}${c.creadaEn ? ` · creada ${cuando(c.creadaEn, reloj).toLowerCase()}` : ''}`}
                estado={<div className="flex flex-col items-end gap-2">
                    {seleccionable
                        ? (atrasada ? <Estado tono="alerta" icono="fi-rr-alarm-clock">Atrasada</Estado> : <Estado tono="reposo">Por cortar</Estado>)
                        : <Estado tono="listo" icono="fi-rr-check">Cortada</Estado>}
                    <BotonPdf numero={c.numero} onSesionCerrada={onSesionCerrada} />
                </div>} />}
            pie={seleccionable && sel.length > 0 ? <>
                <p className="mr-auto text-sm font-semibold text-gh-primaryHover tabular-nums" role="status">
                    {plural(sel.length, 'rollo elegido', 'rollos elegidos')} · {plural(capasSel, 'capa', 'capas')} · {plural(Math.round(porCapa * capasSel), 'prenda', 'prendas')}
                </p>
                <button type="button" onClick={() => setElegidos(new Set())} className="btn btn-secondary">Quitar todos</button>
            </> : undefined}>
            <ResumenCorte c={c} reloj={reloj} separadosAqui={separadosAqui} />
            {c.sinTela && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[15px] text-amber-950 text-pretty">
                    <span className="font-bold">Esta orden todavía no tiene tela. </span>
                    Se guardó sin rollos porque no había de {c.tela} listos. Sepárale los que reposan y le sirven: al quedar listos, escribe su largo y pásala a cortar.
                </p>
            )}
            {c.sinTela && seleccionable && <SeparadosDelCorte c={c} reloj={reloj} separables={separables} onSeparar={onSeparar} onListo={onListo} onSesionCerrada={onSesionCerrada} />}
            {!c.sinTela && <Bloque titulo="Rollos por tono y ancho" lado={seleccionable && !sel.length ? <p className="text-sm text-slate-500">Toca un rollo o un grupo para elegirlo</p> : undefined}>
                <div className="flex flex-col gap-5">
                    {grupos.map(g => {
                        const codigos = g.rollos.filter(r => r.piezas === null).map(r => r.codigo);
                        const marcados = codigos.filter(cod => elegidos.has(cod)).length;
                        const capas = g.rollos.reduce((s, r) => s + r.capas, 0);
                        return (
                            <div key={g.clave}>
                                {/* Con la orden por cortar, toda la cabecera del grupo es la casilla (blanco de 44 px). */}
                                <Cabecera seleccionable={seleccionable}>
                                    {seleccionable && codigos.length > 0 && (
                                        <input type="checkbox" className="w-6 h-6 accent-[var(--color-gh-primaryHover)] cursor-pointer"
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
                                </Cabecera>
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-600 mb-2">
                                    {coloresDe(g).map(x => (
                                        <span key={x.color ?? ''} className="inline-flex items-center gap-1.5"><Muestra hex={x.colorHex} tam="w-4 h-4" />{x.color || 'Sin color'}</span>
                                    ))}
                                </p>
                                <ul className="grid grid-cols-2 xl:grid-cols-3 gap-2.5">
                                    {g.rollos.map(r => <TarjetaRollo key={r.codigo} r={r} cortada={!seleccionable} porCapa={c.piezas.reduce((t, p) => t + p.porCapa, 0)}
                                        elegido={r.piezas === null && elegidos.has(r.codigo)} onAlternar={() => alternar([r.codigo], !elegidos.has(r.codigo))}
                                        onAnotar={c.piezas.length && (r.listo || !seleccionable) ? () => setAnotando(r) : undefined} />)}
                                </ul>
                            </div>
                        );
                    })}
                </div>
            </Bloque>}
            {anotando && (() => {
                // Corregir el largo, pasarlo a otro corte o devolverlo solo antes de confirmar su despiece. Se mira el
                // rollo vivo del tablero (no la copia con que se abrió la ventana): si otro cortador lo confirma
                // mientras esta ventana sigue abierta, las acciones desaparecen en cuanto llega el aviso.
                const vivo = c.rollos.find(x => x.codigo === anotando.codigo) ?? anotando;
                const sinDespiezar = c.estado === 'borrador' && !vivo.piezas;
                return <PiezasRollo numero={c.numero} rollo={anotando} piezas={c.piezas} onCerrar={() => setAnotando(null)}
                    onCorregirLargo={sinDespiezar ? () => { onCorregirLargo(vivo, c.numero); setAnotando(null); } : undefined}
                    onMover={sinDespiezar ? () => { onMoverRollo(vivo, c.numero); setAnotando(null); } : undefined}
                    onSesionCerrada={onSesionCerrada} onListo={(m) => { setAnotando(null); onListo(m); }} />;
            })()}
        </Detalle>
    );
}

function Cabecera({ seleccionable, children }: { seleccionable: boolean; children: ReactNode }) {
    const clase = 'flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800 mb-1.5';
    return seleccionable
        ? <label className={`${clase} min-h-11 -mx-2 px-2 rounded-xl cursor-pointer transition-colors duration-150 hover:bg-slate-50 active:bg-slate-100`}>{children}</label>
        : <div className={clase}>{children}</div>;
}

/**
 * Un rollo de la orden. Tocarlo (ya listo, o con la orden cortada) abre las piezas que salieron
 * de él (2026-12-15); con la orden por cortar, el círculo de la esquina lo elige para el resumen.
 */
function TarjetaRollo({ r, cortada, porCapa, elegido, onAlternar, onAnotar }: {
    r: RolloCorte; cortada: boolean; porCapa: number; elegido: boolean; onAlternar: () => void; onAnotar?: () => void;
}) {
    const esperadas = porCapa * r.capas;
    const despiezado = r.piezas !== null;
    const sacadas = r.piezas ? Object.values(r.piezas.sacadas).reduce((s, n) => s + n, 0) : null;
    const cuerpo = (
        <>
            <span className="flex items-center justify-between gap-2 pr-8">
                <span className="font-mono text-[20px] font-black tracking-[-0.02em] text-slate-900 leading-tight">{r.codigo}</span>
            </span>
            <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 mt-1"><Muestra hex={r.colorHex} tam="w-4 h-4" /><span className="truncate">{r.color || 'Sin color'}</span></span>
            <span className="block text-[13px] text-slate-600 tabular-nums">{plural(r.capas, 'capa', 'capas')} · {metros(r.metros)}{r.anchoM !== null ? ` · ${ancho(r.anchoM)}` : ''}</span>
            {!cortada && <span className={`block text-xs font-semibold mt-0.5 ${r.listo ? 'text-emerald-700' : 'text-amber-700'}`}>{r.estado}</span>}
            {/* Las piezas que salieron: anotadas (completas o cuántas faltan) o la invitación a anotarlas. */}
            {sacadas !== null
                ? <span className={`mt-1.5 flex items-center gap-1 text-xs font-bold tabular-nums ${sacadas < esperadas ? 'text-amber-700' : 'text-emerald-700'}`}>
                    <i className={`fi ${sacadas < esperadas ? 'fi-rr-triangle-warning' : 'fi-rr-check'} leading-none`} aria-hidden="true" />
                    {sacadas < esperadas ? `Faltan ${esperadas - sacadas} de ${esperadas} piezas` : `${esperadas} piezas completas`}
                </span>
                : onAnotar && <span className="mt-1.5 block text-xs font-semibold text-gh-primaryHover">Toca para anotar las piezas</span>}
        </>
    );
    // Un rollo ya despiezado no se elige para el resumen: ya se cortó, así que no lleva círculo (2026-12-18).
    const circulo = !cortada && r.piezas === null && (
        <span className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors duration-150 ${elegido ? 'bg-gh-primaryHover border-gh-primaryHover text-white' : 'border-slate-300 bg-white'}`} aria-hidden="true">
            {elegido && <i className="fi fi-rr-check text-[11px] leading-none" />}
        </span>
    );
    // Ya despiezado (sus piezas se guardaron): un check encima y el borde verde, para que se vea de un golpe que ese rollo se cortó.
    const marco = `rounded-2xl border-2 transition-[background-color,border-color,transform] duration-150 ${elegido ? 'border-gh-primaryHover bg-gh-primarySoft' : despiezado ? 'border-emerald-300 bg-emerald-50/60 hover:border-emerald-500' : r.listo || cortada ? 'border-slate-200 bg-white hover:border-slate-400' : 'border-amber-200 bg-white hover:border-amber-400'}`;
    const check = despiezado && (
        <span className="absolute -top-2.5 -left-2.5 z-10 w-7 h-7 rounded-full bg-emerald-600 text-white border-2 border-white flex items-center justify-center shadow-sm pointer-events-none" role="img" aria-label={`${r.codigo} ya se despiezó`}>
            <i className="fi fi-rr-check text-xs leading-none" aria-hidden="true" />
        </span>
    );
    // Sin piezas que anotar (en reposo): toda la tarjeta elige, como antes.
    if (!onAnotar) return (
        <li>
            <button type="button" onClick={onAlternar} aria-pressed={elegido} className={`relative w-full text-left px-4 py-3 cursor-pointer active:scale-[0.98] ${marco}`}>
                {cuerpo}
                <span className="absolute top-3 right-3">{circulo}</span>
                {check}
            </button>
        </li>
    );
    return (
        <li className={`relative ${marco}`}>
            {check}
            <button type="button" onClick={onAnotar} aria-label={`Piezas que salieron de ${r.codigo}`}
                className="w-full text-left px-4 py-3 rounded-2xl cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-gh-primary/30">
                {cuerpo}
            </button>
            {/* Elegir para el resumen: un blanco propio de 44 px en la esquina. */}
            {!cortada && !despiezado && (
                <button type="button" onClick={onAlternar} aria-pressed={elegido} aria-label={`Elegir ${r.codigo}`}
                    className="absolute top-1 right-1 w-11 h-11 flex items-center justify-center rounded-xl cursor-pointer active:scale-[0.94]">
                    {circulo}
                </button>
            )}
        </li>
    );
}

/**
 * Un corte sin tela (2026-12-11): los rollos separados para él y los que reposan y le sirven
 * por ancho, para apartarlos. Lo que se aparta y se suelta pasa por la ventana con código.
 * Cuando los separados quedan listos (2026-12-12) el cortador escribe su largo, ve cuántas capas
 * del trazo le caben y "Pasa a cortar": la orden toma esos rollos con todas sus capas.
 */
function SeparadosDelCorte({ c, reloj, separables, onSeparar, onListo, onSesionCerrada }: {
    c: OrdenCorte; reloj: number; separables: RolloSeparable[]; onSeparar: (modo: 'separar' | 'soltar', codigos: string[]) => void;
    onListo: (mensaje: string) => void; onSesionCerrada: () => void;
}) {
    const destino = { numero: c.numero, anchoM: c.anchoM, largoM: c.largoM, fechaRequerida: c.fechaRequerida };
    const separados = separables.filter(r => r.separadoPara === c.numero);
    const sirven = separables.filter(r => r.aptoPara.includes(c.numero) && !reposo(r.tendidoEn, r.listoDesde, reloj).listo);
    // El largo escrito de cada rollo separado sin medir (por código).
    const [largos, setLargos] = useState<Record<string, string>>({});
    const [confirmando, setConfirmando] = useState(false);
    const listos = separados.filter(r => reposo(r.tendidoEn, r.listoDesde, reloj).listo);
    const enReposo = separados.filter(r => !listos.includes(r));
    // Cada listo con su largo (el medido o el escrito) y las capas que le caben.
    const cuentas = listos.map(r => {
        const escrito = r.metros === null ? leerLargo(largos[r.codigo] ?? '') : null;
        const metros = r.metros ?? escrito;
        return { r, escrito, metros, capas: metros === null ? null : capasQueCaben(metros, c.largoM) };
    });
    const faltan = cuentas.filter(x => x.metros === null);
    const sinCapa = cuentas.filter(x => x.capas === 0);
    const capas = cuentas.reduce((s, x) => s + (x.capas ?? 0), 0);
    const puede = listos.length > 0 && !faltan.length && !sinCapa.length;

    // @container: dos columnas solo si el detalle es ancho (la tarjeta necesita ~330 px).
    return (
        <div className="@container flex flex-col gap-6">
            {separados.length > 0 && (
                <Bloque titulo={`Separados para ${c.numero}`} lado={separados.length > 1 ? (
                    <button type="button" onClick={() => onSeparar('soltar', separados.map(r => r.codigo))}
                        className="h-11 px-3 rounded-xl text-sm font-semibold text-gh-primaryHover cursor-pointer transition-[background-color,transform] duration-150 hover:bg-gh-primarySoft active:scale-[0.97]">
                        Soltar los {separados.length}
                    </button>
                ) : undefined}>
                    <ul className="grid @2xl:grid-cols-2 gap-2.5">
                        {separados.map(r => {
                            const cuenta = cuentas.find(x => x.r === r);
                            return (
                                <li key={r.codigo}>
                                    <TarjetaSeparable r={r} corte={destino} reloj={reloj} accion={<>
                                        {cuenta && (r.metros === null
                                            ? <LargoRollo codigo={r.codigo} valor={largos[r.codigo] ?? ''} capas={cuenta.capas} largoTrazoM={c.largoM}
                                                onCambio={(v) => setLargos(prev => ({ ...prev, [r.codigo]: v }))} />
                                            : <CapasDelRollo metros={r.metros} largoTrazoM={c.largoM} />)}
                                        <button type="button" onClick={() => onSeparar('soltar', [r.codigo])} aria-label={`Soltar ${r.codigo} de ${c.numero}`}
                                            className="-mb-1 -mr-2 self-end h-11 px-3 rounded-xl inline-flex items-center gap-1.5 text-sm font-semibold text-gh-primaryHover cursor-pointer transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.97]">
                                            <i className="fi fi-rr-bookmark-slash leading-none" aria-hidden="true" />Soltar
                                        </button>
                                    </>} />
                                </li>
                            );
                        })}
                    </ul>
                    {listos.length > 0 && (
                        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-gh-primary/40 bg-gh-primarySoft/60 px-4 py-3">
                            <p className="mr-auto text-sm font-semibold text-slate-900 text-pretty" role="status">
                                {faltan.length
                                    ? `Escribe el largo de ${faltan.map(x => x.r.codigo).join(', ')} para pasar a cortar.`
                                    : sinCapa.length
                                    ? `A ${sinCapa.map(x => x.r.codigo).join(', ')} no le cabe ni una capa: suéltalo para pasar a cortar.`
                                    : <>{plural(listos.length, 'rollo', 'rollos')} · <span className="tabular-nums">{plural(capas, 'capa', 'capas')}</span> del trazo de {metros(c.largoM)}</>}
                            </p>
                            <Boton variante="danger" icono="fi-rr-scissors" disabled={!puede} onClick={() => setConfirmando(true)}>Pasar a cortar</Boton>
                        </div>
                    )}
                </Bloque>
            )}
            <Bloque titulo="Rollos en reposo que le sirven" lado={sirven.length > 0 ? (
                <Boton variante="danger" icono="fi-rr-bookmark" onClick={() => onSeparar('separar', sirven.length === 1 ? [sirven[0].codigo] : [])}>
                    {sirven.length === 1 ? `Separar ${sirven[0].codigo}` : `Separar rollos (${sirven.length})`}
                </Boton>
            ) : undefined}>
                {sirven.length
                    ? <ul className="grid @2xl:grid-cols-2 gap-2.5">
                        {sirven.map(r => <li key={r.codigo}><TarjetaSeparable r={r} corte={destino} reloj={reloj} /></li>)}
                    </ul>
                    : <p className="text-[15px] text-slate-600 text-pretty">
                        Ningún rollo de {c.tela} en reposo le sirve todavía. Solo se ofrecen los que tienen el ancho medido y no son más angostos que el trazo ({ancho(c.anchoM)}).
                    </p>}
            </Bloque>
            {confirmando && puede && (
                <ConfirmarPasarACortar numero={c.numero} largoTrazoM={c.largoM} capas={capas} enReposo={enReposo.map(r => r.codigo)}
                    rollos={cuentas.map(x => ({ codigo: x.r.codigo, metros: x.metros!, capas: x.capas!, escrito: x.escrito }))}
                    onCerrar={() => setConfirmando(false)} onSesionCerrada={onSesionCerrada}
                    onListo={(m) => { setConfirmando(false); setLargos({}); onListo(m); }} />
            )}
        </div>
    );
}

/**
 * Confirmar "Pasar a cortar": la orden toma estos rollos con todas sus capas, sus largos quedan
 * guardados y ya no se devuelven. Los separados que siguen en reposo se sueltan.
 */
function ConfirmarPasarACortar({ numero, largoTrazoM, capas, rollos, enReposo, onCerrar, onListo, onSesionCerrada }: {
    numero: string; largoTrazoM: number; capas: number; enReposo: string[];
    rollos: { codigo: string; metros: number; capas: number; escrito: number | null }[];
    onCerrar: () => void; onListo: (mensaje: string) => void; onSesionCerrada: () => void;
}) {
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');
    const enviar = async () => {
        setError('');
        setGuardando(true);
        try {
            const r = await pasarACortar(numero, rollos.map(x => ({ codigo: x.codigo, ...(x.escrito !== null ? { metros: String(x.escrito) } : {}) })));
            onListo(r.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setError(e instanceof ErrorApi ? e.message : 'No se pudo pasar a cortar. Intenta de nuevo.');
            setGuardando(false);
        }
    };
    const uno = rollos.length === 1;
    return (
        <Ventana titulo={`Pasar ${numero} a cortar`} icono="fi-rr-scissors" onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={`${plural(rollos.length, 'rollo', 'rollos')} · ${plural(capas, 'capa', 'capas')} del trazo de ${metros(largoTrazoM)}`}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono="fi-rr-scissors" cargando={guardando} textoCargando="Guardando…" onClick={enviar}>Pasar a cortar</Boton>
            </>}>
            <div className="flex flex-col gap-5">
                <ul className="flex flex-col divide-y divide-slate-100 rounded-2xl border border-slate-200">
                    {rollos.map(x => (
                        <li key={x.codigo} className="flex items-baseline justify-between gap-3 px-4 py-3">
                            <span className="font-mono text-lg font-black text-slate-900">{x.codigo}</span>
                            <span className="text-[15px] font-semibold text-slate-700 tabular-nums">{metros(x.metros)} · {plural(x.capas, 'capa', 'capas')}</span>
                        </li>
                    ))}
                </ul>
                <p className="text-sm text-slate-600 text-pretty">
                    {numero} toma {uno ? 'este rollo' : 'estos rollos'} con todas las capas que {uno ? 'le caben' : 'les caben'} y queda lista para cortar.
                    {' '}{uno ? 'Su largo queda guardado y ya no se puede devolver' : 'Sus largos quedan guardados y ya no se pueden devolver'} al proveedor.
                    {enReposo.length > 0 && <> {enReposo.join(', ')} {enReposo.length === 1 ? 'sigue en reposo y se suelta' : 'siguen en reposo y se sueltan'}: {enReposo.length === 1 ? 'queda libre' : 'quedan libres'} para otro corte.</>}
                </p>
                <Aviso>{error}</Aviso>
            </div>
        </Ventana>
    );
}

/**
 * "Orden de corte": abre la hoja en PDF (la misma de admin/procesos/cortes/:id/pdf) en una
 * ventana para verla antes; desde ahí se descarga (2026-12-12).
 */
function BotonPdf({ numero, onSesionCerrada }: { numero: string; onSesionCerrada: () => void }) {
    const [abierta, setAbierta] = useState(false);
    return (
        <>
            <Boton variante="secondary" icono="fi-rr-file-pdf" onClick={() => setAbierta(true)}
                aria-label={`Ver la orden de corte ${numero} en PDF`} className="!h-11 whitespace-nowrap">
                Orden de corte
            </Boton>
            {abierta && <VistaPdfCorte numero={numero} onCerrar={() => setAbierta(false)} onSesionCerrada={onSesionCerrada} />}
        </>
    );
}

/** La ventana con el PDF: se pide al abrirla y su única acción es descargarlo. */
function VistaPdfCorte({ numero, onCerrar, onSesionCerrada }: { numero: string; onCerrar: () => void; onSesionCerrada: () => void }) {
    const [url, setUrl] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [intento, setIntento] = useState(0);
    // El tablero se repinta cada segundo con funciones nuevas: el PDF se pide solo al abrir o reintentar.
    const sesionCerrada = useRef(onSesionCerrada);
    sesionCerrada.current = onSesionCerrada;
    useEffect(() => {
        let vigente = true, objeto: string | null = null;
        setError('');
        pdfCorte(numero)
            .then(blob => {
                if (!vigente) return;
                objeto = URL.createObjectURL(blob);
                setUrl(objeto);
            })
            .catch(e => {
                if (!vigente) return;
                if (e instanceof ErrorApi && e.status === 401) return sesionCerrada.current();
                setError(e instanceof ErrorApi ? e.message : 'No se pudo abrir la orden. Intenta de nuevo.');
            });
        // Al cerrar (o reintentar) se libera el archivo de la memoria.
        return () => { vigente = false; if (objeto) URL.revokeObjectURL(objeto); };
    }, [numero, intento]);

    return (
        <Ventana titulo={`Orden de corte ${numero}`} icono="fi-rr-file-pdf" onCerrar={onCerrar} amplia
            pie={<Boton variante="danger" icono="fi-rr-download" disabled={!url} onClick={() => url && guardarArchivo(url, nombrePdfCorte(numero))}>Descargar</Boton>}>
            {url
                ? <iframe src={url} title={`Orden de corte ${numero}`} className="flex-1 w-full border-0 bg-white" />
                : <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
                    {error
                        ? <>
                            <p role="alert" className="text-[15px] font-semibold text-rose-600 text-pretty">{error}</p>
                            <Boton variante="secondary" icono="fi-rr-refresh" onClick={() => setIntento(n => n + 1)}>Reintentar</Boton>
                        </>
                        : <p role="status" className="text-[15px] font-semibold text-slate-500">Preparando la orden…</p>}
                </div>}
        </Ventana>
    );
}
