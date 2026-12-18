import { useState } from 'react';
import { Ventana } from '../../compartido/Ventana';
import { Aviso, Boton } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { MOTIVO_MAX, MOTIVO_MIN, quitarRollo, registrarPiezas, type PiezaCorte, type RolloCorte } from './api';
import { CampoMotivo } from './CampoMotivo';
import { Muestra, plural } from './formato';
import { metros } from './largoRollo';

// Las piezas que salieron de un rollo de la orden de corte (decidido con el dueño el 2026-12-15).
// Por cada pieza del trazo se espera capas del rollo × las que salen por capa; el cortador
// corrige las que salieron de menos y, si faltó alguna, dice por qué. Solo constancia: no cambia
// la orden de confección. El servidor revalida todo (registrarPiezasRollo) y deja la bitácora.

const MOTIVOS = ['Defecto en la tela', 'Se acabó el rollo', 'Error al cortar', 'Tela manchada'];

// Corregir cuántas piezas salieron de cada una (y por qué faltaron) está oculto por ahora, a
// pedido del dueño (2026-12-18): "Guardar piezas" confirma que el rollo se despiezó completo.
// Todo el código sigue: ponerla en true vuelve a mostrar los campos, "Todas completas" y el motivo.
const PUEDE_CORREGIR_PIEZAS = false;

export function PiezasRollo({ numero, rollo: r, piezas, onCerrar, onListo, onSesionCerrada, onCorregirLargo, onMover }: {
    numero: string; rollo: RolloCorte; piezas: PiezaCorte[];
    /** Solo antes de confirmar el despiece de este rollo y con la orden por cortar (2026-12-18). */
    onCorregirLargo?: () => void;
    /** Pasar el rollo a otro corte de su tela; con él también se puede devolver a listo (2026-12-18). Mismas condiciones. */
    onMover?: () => void;
    onCerrar: () => void; onListo: (mensaje: string) => void; onSesionCerrada: () => void;
}) {
    const esperadas = (p: PiezaCorte) => p.porCapa * r.capas;
    // Arranca con lo ya anotado o, si es la primera vez, con todas completas.
    const [valores, setValores] = useState<Record<string, string>>(() => Object.fromEntries(piezas.map(p => [p.clave, String(r.piezas?.sacadas[p.clave] ?? esperadas(p))])));
    const [motivo, setMotivo] = useState(r.piezas?.motivo ?? '');
    const [intento, setIntento] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');
    const [confirmandoQuitar, setConfirmandoQuitar] = useState(false);
    // Las referencias (cajones) abiertas: todas cerradas al entrar.
    const [abiertos, setAbiertos] = useState<Set<string>>(() => new Set());
    const alternarCajon = (estilo: string) => setAbiertos(prev => {
        const sig = new Set(prev);
        if (!sig.delete(estilo)) sig.add(estilo);
        return sig;
    });

    const sacadas = (p: PiezaCorte) => (valores[p.clave] === '' ? null : Number(valores[p.clave]));
    const vacias = piezas.filter(p => sacadas(p) === null);
    const faltan = piezas.reduce((s, p) => s + Math.max(0, esperadas(p) - (sacadas(p) ?? esperadas(p))), 0);
    const total = piezas.reduce((s, p) => s + esperadas(p), 0);
    const largoMotivo = motivo.trim().length;
    const fallaMotivo = faltan > 0 && (largoMotivo < MOTIVO_MIN || largoMotivo > MOTIVO_MAX);
    // Mientras se escribe: solo dígitos y nunca más de las esperadas (no salen piezas de más).
    const escribir = (p: PiezaCorte, texto: string) => {
        const d = texto.replace(/\D/g, '').slice(0, 6);
        setValores(v => ({ ...v, [p.clave]: d === '' ? '' : String(Math.min(Number(d), esperadas(p))) }));
        setError('');
    };
    const estilos = [...new Set(piezas.map(p => p.estilo))];

    // Devolverlo a "listo para cortar": sale de la orden (quitarRolloDeCorte).
    const quitar = async () => {
        setError('');
        setGuardando(true);
        try {
            const res = await quitarRollo(numero, r.codigo);
            onListo(res.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setError(e instanceof ErrorApi ? e.message : 'No se pudo guardar. Intenta de nuevo.');
            setGuardando(false);
            setConfirmandoQuitar(false);
        }
    };

    const enviar = async () => {
        setIntento(true);
        setError('');
        if (vacias.length) return setError(`Escribe cuántas piezas de ${vacias[0].pieza} (${vacias[0].talla}) salieron.`);
        if (fallaMotivo) return setError(`Escribe por qué faltaron (de ${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres).`);
        setGuardando(true);
        try {
            const res = await registrarPiezas(numero, r.codigo, {
                piezas: piezas.map(p => ({ clave: p.clave, sacadas: sacadas(p)! })),
                motivo: faltan ? motivo.trim() : ''
            });
            onListo(res.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setError(e instanceof ErrorApi ? e.message : 'No se pudieron guardar las piezas. Intenta de nuevo.');
            setGuardando(false);
        }
    };

    return (
        <Ventana titulo={`Piezas de ${r.codigo}`} icono="fi-rr-scissors" onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={<><span className="font-mono">{numero}</span> · {r.color ?? 'Sin color'} · {plural(r.capas, 'capa', 'capas')}</>}
            pie={<>
                <p className={`mr-auto text-sm font-bold tabular-nums ${faltan ? 'text-amber-700' : 'text-emerald-700'}`} role="status">
                    {faltan ? `Faltan ${faltan} de ${total}` : `${total} de ${total} piezas`}
                </p>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono="fi-rr-check" cargando={guardando} textoCargando="Guardando…" onClick={enviar}>
                    {r.piezas ? 'Corregir piezas' : 'Guardar piezas'}
                </Boton>
            </>}>
            <div className="flex flex-col gap-6">
                <div className="flex items-center gap-4">
                    <Muestra hex={r.colorHex} tam="w-12 h-12" />
                    <p className="text-sm text-slate-600 text-pretty">
                        Cada pieza viene con lo que debería salir de <b className="font-mono">{r.codigo}</b> ({r.capas} {r.capas === 1 ? 'capa' : 'capas'} × las que trae una capa). {PUEDE_CORREGIR_PIEZAS ? 'Cambia solo las que salieron de menos.' : 'Al guardar queda anotado que el rollo se despiezó.'}
                    </p>
                    {PUEDE_CORREGIR_PIEZAS && faltan > 0 && (
                        <button type="button" onClick={() => setValores(Object.fromEntries(piezas.map(p => [p.clave, String(esperadas(p))])))}
                            className="flex-shrink-0 h-11 px-3 rounded-xl text-sm font-semibold text-gh-primaryHover cursor-pointer hover:bg-gh-primarySoft active:scale-[0.97]">
                            Todas completas
                        </button>
                    )}
                </div>

                {(onCorregirLargo || onMover) && (
                    <div className="flex flex-wrap items-center justify-center gap-2 -mt-2" role="group" aria-label={`Acciones de ${r.codigo} antes de despiezarlo`}>
                        {onCorregirLargo && <AccionRollo icono="fi-rr-ruler-horizontal" onClick={onCorregirLargo} disabled={guardando}>Corregir largo ({metros(r.metros)})</AccionRollo>}
                        {onMover && <AccionRollo icono="fi-rr-exchange" onClick={onMover} disabled={guardando}>Pasar a otro corte</AccionRollo>}
                        {onMover && (confirmandoQuitar
                            ? <span className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 pl-3 pr-1 h-11">
                                <span className="text-sm font-semibold text-amber-900">¿Devolverlo a Listo para cortar?</span>
                                <button type="button" onClick={quitar} disabled={guardando}
                                    className="h-9 px-3 rounded-lg bg-amber-600 text-sm font-bold text-white cursor-pointer active:scale-[0.97] disabled:opacity-50">Sí, devolver</button>
                                <button type="button" onClick={() => setConfirmandoQuitar(false)} disabled={guardando}
                                    className="h-9 px-3 rounded-lg text-sm font-semibold text-amber-900 cursor-pointer hover:bg-amber-100 active:scale-[0.97]">No</button>
                            </span>
                            : <AccionRollo icono="fi-rr-undo" onClick={() => setConfirmandoQuitar(true)} disabled={guardando}>Devolver a listo</AccionRollo>)}
                    </div>
                )}

                {/* Cajones: una referencia por cajón, cerrados al abrir, para no alargar la ventana. */}
                <div className="flex flex-col gap-2 -mt-2">
                    {estilos.length > 1 && (
                        <div className="flex items-center justify-between gap-3 px-1">
                            <p className="text-sm text-slate-600 tabular-nums">{plural(estilos.length, 'referencia', 'referencias')} · {plural(total, 'pieza', 'piezas')}</p>
                            <button type="button" onClick={() => setAbiertos(abiertos.size === estilos.length ? new Set() : new Set(estilos))}
                                className="h-11 px-3 rounded-xl text-sm font-semibold text-gh-primaryHover cursor-pointer hover:bg-gh-primarySoft active:scale-[0.97]">
                                {abiertos.size === estilos.length ? 'Cerrar todas' : 'Abrir todas'}
                            </button>
                        </div>
                    )}
                    {estilos.map(estilo => {
                        const delEstilo = piezas.filter(p => p.estilo === estilo);
                        const abierto = abiertos.has(estilo);
                        const totalEstilo = delEstilo.reduce((t, p) => t + esperadas(p), 0);
                        const faltanEstilo = delEstilo.reduce((t, p) => t + Math.max(0, esperadas(p) - (sacadas(p) ?? esperadas(p))), 0);
                        const idCajon = `cajon-${estilo}`;
                        return (
                            <section key={estilo} className={`rounded-2xl border bg-white overflow-hidden transition-colors duration-150 ${abierto ? 'border-slate-300' : 'border-slate-200'}`}>
                                <button type="button" aria-expanded={abierto} aria-controls={idCajon} onClick={() => alternarCajon(estilo)}
                                    className="w-full min-h-14 px-4 py-2 flex items-center gap-3 text-left cursor-pointer transition-colors duration-150 hover:bg-slate-50 active:bg-slate-100">
                                    <span className="min-w-0 flex-1">
                                        <span className="block font-bold text-slate-900 truncate">{estilo}</span>
                                        <span className="block text-[13px] text-slate-500 tabular-nums">{plural(delEstilo.length, 'tipo de pieza', 'tipos de pieza')} · {totalEstilo.toLocaleString('es-CO')} en el rollo</span>
                                    </span>
                                    {faltanEstilo > 0 && <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 tabular-nums">Faltan {faltanEstilo}</span>}
                                    <i className={`fi fi-rr-angle-small-down text-2xl leading-none text-slate-500 transition-transform duration-200 ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
                                </button>
                                {abierto && (
                                    <ul id={idCajon} className={`border-t border-slate-100 p-2 grid gap-1.5 ${PUEDE_CORREGIR_PIEZAS ? '' : 'sm:grid-cols-2'}`}>
                        {delEstilo.map(p => {
                            const n = sacadas(p);
                            const falta = n === null ? 0 : esperadas(p) - n;
                            const id = `pieza-${p.clave}`;
                            return (
                                <li key={p.clave} className={`flex items-center gap-3 rounded-xl border px-3 py-2 transition-colors duration-150 ${falta > 0 ? 'border-amber-300 bg-amber-50' : n === null ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
                                    <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                                        <span className="block font-semibold text-slate-900 truncate">{p.pieza}</span>
                                        <span className="block text-[13px] text-slate-500 tabular-nums">Talla {p.talla} · {p.porCapa} por capa</span>
                                    </label>
                                    <span className={`text-[13px] font-bold tabular-nums whitespace-nowrap ${falta > 0 ? 'text-amber-700' : 'text-transparent'}`} aria-live="polite">
                                        {falta > 0 ? `Faltan ${falta}` : '·'}
                                    </span>
                                    {PUEDE_CORREGIR_PIEZAS ? (<>
                                        <input id={id} type="text" inputMode="numeric" autoComplete="off" value={valores[p.clave]}
                                        onChange={(e) => escribir(p, e.target.value)} onFocus={(e) => e.target.select()}
                                        aria-invalid={intento && n === null}
                                        className="field-text w-20 h-11 text-center text-lg font-bold tabular-nums" />
                                        <span className="w-12 text-sm font-semibold text-slate-500 tabular-nums">de {esperadas(p)}</span>
                                    </>) : (
                                        <span className="w-20 text-center text-lg font-bold tabular-nums text-slate-900">{valores[p.clave]}</span>
                                    )}
                                </li>
                            );
                        })}
                                    </ul>
                                )}
                            </section>
                        );
                    })}
                </div>

                {PUEDE_CORREGIR_PIEZAS && faltan > 0 && (
                    <CampoMotivo id="motivo-piezas" etiqueta="¿Por qué faltaron?" motivos={MOTIVOS} valor={motivo} onCambio={setMotivo}
                        placeholder="Ej. La tela traía un hueco a la mitad del rollo" error={intento && fallaMotivo} />
                )}
                {r.piezas?.en && (
                    <p className="text-xs text-slate-500">Anotadas{r.piezas.por ? ` por ${r.piezas.por}` : ''}.{PUEDE_CORREGIR_PIEZAS ? ' Si las corriges, queda constancia de las dos.' : ''}</p>
                )}
                <Aviso>{error}</Aviso>
            </div>
        </Ventana>
    );
}

function AccionRollo({ icono, onClick, disabled, children }: { icono: string; onClick: () => void; disabled: boolean; children: React.ReactNode }) {
    return (
        <button type="button" onClick={onClick} disabled={disabled}
            className="h-11 px-3 rounded-xl inline-flex items-center gap-2 text-sm font-semibold text-slate-700 border border-slate-200 bg-white cursor-pointer transition-[background-color,transform] duration-150 hover:bg-slate-50 active:scale-[0.97] disabled:opacity-50">
            <i className={`fi ${icono} leading-none`} aria-hidden="true" />{children}
        </button>
    );
}
