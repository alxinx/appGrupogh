import { useState } from 'react';
import { Ventana } from '../../compartido/Ventana';
import { Aviso, Boton } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { leerDecimal } from '../../compartido/numeros';
import { asignarRollo, moverRollo } from './api';
import { ancho, dia, Estado, kilos } from './formato';
import { CampoLargo, capasQueCaben, cm, leerLargo, MedidaGrande, metros, TarjetaRolloConMedida, textoCapas } from './largoRollo';
import type { CorteDestino, RolloSeparable } from './SepararRollos';

// Un rollo que ya terminó su reposo, desde su tarjeta (decidido con el dueño el 2026-12-15):
// 1) se le escribe el largo (si estaba sin medir) y 2) se le asigna el corte al que va. Solo se
// ofrecen los cortes por cortar de ESA tela a los que el rollo les sirve por ancho (aptoPara del
// tablero, la misma regla que el servidor); con el largo, cuántas capas le caben a cada uno.
// En un corte sin tela el rollo queda apartado y se pasa a cortar desde la orden; en uno que ya
// lleva rollos (`conTela`, 2026-12-18) se suma de una vez. El servidor revalida todo
// (asignarRolloListo).

export function AsignarRollo({ rollo: r, tela, cortes, angostos = [], reloj, onCerrar, onListo, onSesionCerrada, onCorregirAncho, onCorregirLargo, onVerCorte, desde }: {
    rollo: RolloSeparable; tela: string;
    /** Los cortes por cortar a los que les sirve (si ya está separado, solo el suyo). */
    cortes: CorteDestino[];
    /** Los de su tela que esperan pero con un trazo más ancho que el rollo: solo para explicar. */
    angostos?: CorteDestino[]; reloj: number;
    onCerrar: () => void; onListo: (mensaje: string) => void; onSesionCerrada: () => void;
    /** Abre "Corregir ancho" de este rollo (2026-12-16). */
    onCorregirAncho: () => void;
    /** Abre "Corregir largo" de este rollo ya medido (2026-12-18). */
    onCorregirLargo: () => void;
    /** Abre el resumen de un corte (2026-12-18), para saber cuál es antes de elegirlo. */
    onVerCorte: (numero: string) => void;
    /** El rollo ya está en esta orden por cortar y se pasa a otra (2026-12-18): sale de `desde` y entra al corte elegido. */
    desde?: string;
}) {
    const fijo = r.separadoPara;
    const [largo, setLargo] = useState('');
    const [numero, setNumero] = useState<string | null>(fijo ?? (cortes.length === 1 ? cortes[0].numero : null));
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');

    const escrito = r.metros === null ? leerLargo(largo) : null;
    const largoM = r.metros ?? escrito;
    const corte = cortes.find(c => c.numero === numero) ?? null;
    const capas = corte && largoM !== null ? capasQueCaben(largoM, corte.largoM) : null;
    // Qué falta para el botón (también es el texto del botón deshabilitado).
    const falta = r.metros === null && escrito === null ? (largo ? 'Revisa el largo' : 'Escribe el largo')
        : corte && capas === 0 ? 'No le cabe ni una capa'
        : !corte && r.metros !== null ? 'Elige un corte'
        : null;

    const enviar = async () => {
        if (falta) return setError(`${falta}.`);
        setError('');
        setGuardando(true);
        try {
            const res = desde
                ? await moverRollo(desde, r.codigo, corte!.numero)
                : await asignarRollo(r.codigo, {
                    ...(escrito !== null ? { metros: leerDecimal(largo)! } : {}),
                    ...(corte ? { corte: corte.numero } : {})
                });
            onListo(res.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setError(e instanceof ErrorApi ? e.message : 'No se pudo guardar. Intenta de nuevo.');
            setGuardando(false);
        }
    };

    return (
        <Ventana titulo={desde ? `${r.codigo} · pasar a otro corte` : `${r.codigo} · largo y corte`} icono="fi-rr-scissors" onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={<>{tela} · {r.color ?? 'Sin color'} · <span className="font-mono">{r.lote}</span></>}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono={corte ? 'fi-rr-scissors' : 'fi-rr-ruler-horizontal'} cargando={guardando} textoCargando="Guardando…"
                    onClick={enviar} disabled={!!falta}>
                    {falta ?? (corte ? `${desde ? 'Pasar a' : corte.conTela ? 'Sumar a' : 'Asignar a'} ${corte.numero}` : 'Guardar largo')}
                </Boton>
            </>}>
            <div className="flex flex-col gap-6">
                {/* La tarjeta del rollo y, en la misma fila, su largo: corto y con los números grandes. */}
                <TarjetaRolloConMedida codigo={r.codigo} colorHex={r.colorHex} estado={<Estado tono="listo">Listo</Estado>}
                    datos={[r.anchoM !== null ? `Ancho ${ancho(r.anchoM)}` : 'Ancho sin medir', r.kg !== null ? kilos(r.kg) : null].filter(Boolean).join(' · ')}
                    rotulo="Largo del rollo" rotuloPara="largo-asignar" ayudaId="largo-asignar-ayuda" ayudaError={r.metros === null && !!largo && escrito === null}
                    campo={r.metros !== null
                        ? <MedidaGrande>{metros(r.metros)}</MedidaGrande>
                        : <CampoLargo id="largo-asignar" grande valor={largo} onCambio={(v) => { setLargo(v); setError(''); }} autoFocus describe="largo-asignar-ayuda" />}
                    ayuda={r.metros !== null ? 'Medido: ya está guardado'
                        : largo && escrito === null ? 'Mayor a 0, con máximo 2 decimales' : 'En metros · queda guardado en el rollo'} />

                {r.metros !== null && !fijo && !desde && (
                    <button type="button" onClick={onCorregirLargo} disabled={guardando}
                        className="-mt-3 self-end h-11 px-4 rounded-xl inline-flex items-center gap-2 border border-slate-200 bg-white text-sm font-bold text-slate-700 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-slate-50 active:scale-[0.97] disabled:opacity-50">
                        <i className="fi fi-rr-ruler-horizontal leading-none" aria-hidden="true" />Corregir largo de {r.codigo}
                    </button>
                )}

                {/* 2. El corte */}
                <fieldset className="flex flex-col gap-2">
                    <legend className="text-sm font-bold text-slate-800 mb-2">¿A qué corte va?</legend>
                    {fijo && <p className="text-sm text-slate-600 -mt-1 mb-1">Ya está separado para <b className="font-mono">{fijo}</b>.</p>}
                    {desde && <p className="text-sm text-slate-600 -mt-1 mb-1">Está en <b className="font-mono">{desde}</b> y todavía no se despieza: sale de ahí y entra al corte que elijas.</p>}
                    {cortes.length
                        ? <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {cortes.map(c => {
                                const n = largoM !== null ? capasQueCaben(largoM, c.largoM) : null;
                                const elegido = c.numero === numero;
                                return (
                                    <div key={c.numero} className="relative">
                                    <button type="button" aria-pressed={elegido} disabled={guardando || !!fijo}
                                        onClick={() => { setNumero(elegido ? null : c.numero); setError(''); }}
                                        className={`w-full min-h-16 rounded-2xl border-2 px-4 py-2.5 text-left transition-[border-color,background-color,transform] duration-150 enabled:cursor-pointer enabled:active:scale-[0.98] ${elegido ? 'border-gh-primaryHover bg-gh-primarySoft' : 'border-slate-200 bg-white enabled:hover:border-slate-400'}`}>
                                        <span className="flex items-baseline justify-between gap-2 pr-10">
                                            <span className="font-mono text-lg font-black text-slate-900 leading-tight">{c.numero}</span>
                                            {c.fechaRequerida && <span className="text-xs text-slate-500">para {dia(c.fechaRequerida, reloj).toLowerCase()}</span>}
                                        </span>
                                        {c.conTela && <span className="block text-[13px] font-semibold text-slate-700">Ya lleva rollos: se suma</span>}
                                        <span className="block text-[13px] text-slate-600 tabular-nums">Trazo {metros(c.largoM)} × {ancho(c.anchoM)}</span>
                                        <span className={`block text-[13px] font-bold tabular-nums ${n === null ? 'text-slate-400' : n ? 'text-emerald-700' : 'text-rose-600'}`}>
                                            {n === null ? 'Escribe el largo para ver las capas'
                                                : n ? `${textoCapas(n)[0].toUpperCase()}${textoCapas(n).slice(1)} (sobran ${metros((cm(largoM!) - n * cm(c.largoM)) / 100)})`
                                                : 'No le cabe ni una capa'}
                                        </span>
                                    </button>
                                    <button type="button" onClick={() => onVerCorte(c.numero)} disabled={guardando}
                                        aria-label={`Ver el resumen de ${c.numero}`} title={`Ver el resumen de ${c.numero}`}
                                        className="absolute top-1.5 right-1.5 h-11 w-11 rounded-xl inline-flex items-center justify-center text-slate-600 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-slate-100 active:scale-[0.94] disabled:opacity-50">
                                        <i className="fi fi-rr-eye text-lg leading-none" aria-hidden="true" />
                                    </button>
                                    </div>
                                );
                            })}
                        </div>
                        : angostos.length && r.anchoM !== null
                            ? <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-center gap-3">
                                <i className="fi fi-rr-triangle-warning text-xl leading-none text-amber-700 flex-shrink-0" aria-hidden="true" />
                                <p className="min-w-0 flex-1 text-[15px] text-amber-900 text-pretty tabular-nums">
                                    <b>Muy angosto:</b> {r.codigo} mide {ancho(r.anchoM!)}
                                    {angostos.slice(0, 3).map((c, i) => <span key={c.numero}>{i ? ', ' : '; '}<b className="font-mono">{c.numero}</b> pide {ancho(c.anchoM)}</span>)}
                                    {angostos.length > 3 && <span> y {angostos.length - 3} más</span>}.
                                </p>
                                <button type="button" onClick={onCorregirAncho} disabled={guardando}
                                    className="flex-shrink-0 h-11 px-3 rounded-xl inline-flex items-center gap-2 bg-white border border-amber-300 text-sm font-bold text-amber-900 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-amber-100 active:scale-[0.97]">
                                    <i className="fi fi-rr-ruler-horizontal leading-none" aria-hidden="true" />Corregir ancho
                                </button>
                            </div>
                            : <p className="text-[15px] text-slate-600 text-pretty">
                                {desde ? `Ningún otro corte de ${tela} por cortar le sirve a ${r.codigo}.` : `Ninguna orden por cortar necesita ${tela}. Guarda el largo y asígnalo cuando haya una.`}
                            </p>}
                    {corte && capas !== null && capas > 0 && (
                        <p className="text-sm text-slate-600 text-pretty mt-1">
                            {corte.conTela
                                ? <>Se suma a <b className="font-mono">{corte.numero}</b> con {capas === 1 ? '1 capa' : `${capas} capas`}, junto a los rollos que ya lleva: ninguna otra orden lo toma y ya no se devuelve.</>
                                : <>Queda en <b className="font-mono">{corte.numero}</b> con {capas === 1 ? '1 capa' : `${capas} capas`}: ninguna otra orden lo toma y ya no se devuelve al pasar a cortar. Desde la orden la pasas a cortar.</>}
                        </p>
                    )}
                </fieldset>
                <Aviso>{error}</Aviso>
            </div>
        </Ventana>
    );
}
