import { useEffect, useState, type ReactNode } from 'react';
import { Ventana } from '../../compartido/Ventana';
import { Aviso, Boton, Interruptor } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { decimales, formatearAncho, leerDecimal, mostrar } from '../../compartido/numeros';
import { BotonDevolver } from './AccionRollos';
import { tenderLote, type LotePendiente } from './api';

// "Medir y Tender" un lote (decidido con el dueño el 2026-12-02): solo el ANCHO de cada rollo
// (cada rollo mide distinto). Sin mesa y sin metros: los metros se miden al elegir el rollo en
// la orden de corte. Cada rollo se muestra con su código grande y la muestra de su color, para
// reconocerlo en la bodega.
//
// Las horas de reposo vienen con las recomendadas de la tela (MATERIAL.reposoHoras) y el
// cortador las cambia si lo considera necesario: valen solo para este tendido.
//
// Arriba van el ancho de referencia y su tolerancia: marcan en ámbar los rollos que se salen
// del margen (un AVISO, no un bloqueo). La tolerancia es SOLO hacia abajo (decidido con el
// dueño el 2026-12-02): una tela encoge, no ensancha. Un rollo más ancho que la referencia no
// se avisa: al trazo le sobra tela. Con "Aplicar a todos" prendido (apagado por defecto),
// el ancho de referencia se copia a todos los rollos y los sigue mientras cambie. Los rollos
// arrancan sin marcar: el cortador marca los que tiende (2026-12-02).
//
// Valida lo mismo que el servidor (helpers/rollosTela.js validarMedirYTender), que revalida
// siempre (CLAUDE.md §5.3).
const ANCHO_MIN_M = 0.3;
const ANCHO_MAX_M = 4;
const TOLERANCIA_DEFECTO_CM = '2';
const TOLERANCIA_MAX_CM = 30;
const REPOSO_MAX_H = 720;   // helpers/rollosTela.js REPOSO_HORAS_MAX

const errorReposo = (texto: string) =>
    /^\d{1,3}$/.test(texto.trim()) && Number(texto) <= REPOSO_MAX_H ? '' : `Horas enteras, de 0 a ${REPOSO_MAX_H}.`;

/** Un ancho siempre como 1,XX (dos decimales), igual que se escribe. */
const anchoTexto = (m: number) => m.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const errorAncho = (texto: string) => {
    const n = leerDecimal(texto);
    if (!n) return 'Escribe el ancho.';
    if (decimales(n) > 2 || Number(n) < ANCHO_MIN_M || Number(n) > ANCHO_MAX_M) return `Entre ${mostrar(ANCHO_MIN_M)} y ${mostrar(ANCHO_MAX_M)} m.`;
    return '';
};

export function MedirYTender({ lote, inicial, onCerrar, onListo, onDevolver }: {
    lote: LotePendiente; onCerrar: () => void; onListo: (mensaje: string) => void;
    /** Devolver un rollo del lote al proveedor (2026-12-17): abre la ventana de devolver, la misma de todo el portal. */
    onDevolver: (rollo: LotePendiente['rollos'][number]) => void;
    /** Rollo que se tocó en el detalle: llega marcado y con el cursor en su ancho. */
    inicial?: string;
}) {
    const [reposo, setReposo] = useState(String(lote.reposoHoras));
    const [referencia, setReferencia] = useState('');
    const [tolerancia, setTolerancia] = useState(TOLERANCIA_DEFECTO_CM);
    const [anchos, setAnchos] = useState<Record<string, string>>({});
    const [aplicarATodos, setAplicarATodos] = useState(false);
    const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(inicial ? [inicial] : []));
    const [intento, setIntento] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');

    const refM = Number(leerDecimal(referencia) || 0);
    const tolCm = Number(leerDecimal(tolerancia) || 0);
    const hayMargen = refM > 0 && !errorAncho(referencia);
    /** cm que le faltan para el mínimo (referencia − tolerancia), o 0 si llega o no hay referencia. */
    const fueraDeMargen = (texto: string) => {
        const a = Number(leerDecimal(texto) || 0);
        if (!hayMargen || !a) return 0;
        const falta = (refM - a) * 100 - tolCm;
        return falta > 1e-9 ? Math.round(falta * 10) / 10 : 0;
    };

    // La referencia llena el ancho de los rollos que nadie ha escrito a mano.
    // El ancho se escribe como 1,XX: la coma se pone sola (formatearAncho).
    const copiarATodos = (texto: string) => setAnchos(Object.fromEntries(lote.rollos.map(r => [r.codigo, texto])));
    const cambiarReferencia = (crudo: string) => {
        const texto = formatearAncho(crudo);
        setReferencia(texto);
        if (aplicarATodos) copiarATodos(texto);
    };
    const cambiarAplicar = (activo: boolean) => {
        setAplicarATodos(activo);
        if (activo && referencia) copiarATodos(referencia);
    };
    const cambiarAncho = (codigo: string, crudo: string) => setAnchos(a => ({ ...a, [codigo]: formatearAncho(crudo) }));
    // Al marcar un rollo el cursor salta a su ancho: marcar y escribir es un solo gesto.
    const enfocarAncho = (codigo: string) => requestAnimationFrame(() => document.getElementById(idAncho(codigo))?.focus({ preventScroll: false }));
    const alternar = (codigo: string) => {
        const marcar = !elegidos.has(codigo);
        setElegidos(prev => {
            const s = new Set(prev);
            if (marcar) s.add(codigo); else s.delete(codigo);
            return s;
        });
        if (marcar) enfocarAncho(codigo);
    };
    // La ventana toma el foco al abrir (Ventana); después se lo pasa al rollo tocado.
    useEffect(() => {
        if (!inicial) return;
        const t = setTimeout(() => enfocarAncho(inicial), 60);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const activos = lote.rollos.filter(r => elegidos.has(r.codigo));
    const fallas = Object.fromEntries(activos.map(r => [r.codigo, errorAncho(anchos[r.codigo] || '')]).filter(([, e]) => e));
    const fallaTolerancia = tolerancia.trim() && (leerDecimal(tolerancia) === null || tolCm > TOLERANCIA_MAX_CM) ? `Entre 0 y ${TOLERANCIA_MAX_CM} cm.` : '';
    const fallaReposo = errorReposo(reposo);
    const reposoCambiado = !fallaReposo && Number(reposo) !== lote.reposoHoras;
    const fuera = activos.filter(r => fueraDeMargen(anchos[r.codigo] || '')).length;

    const enviar = async () => {
        setIntento(true);
        setError('');
        if (!activos.length) return setError('Marca al menos un rollo.');
        if (Object.keys(fallas).length) return setError('Escribe el ancho de cada rollo marcado.');
        if (fallaReposo) return setError('Revisa las horas de reposo.');
        setGuardando(true);
        try {
            const r = await tenderLote(lote.lote, { reposoHoras: Number(reposo), rollos: activos.map(x => ({ codigo: x.codigo, anchoM: leerDecimal(anchos[x.codigo] || '')! })) });
            onListo(r.mensaje);
        } catch (e) {
            setError(e instanceof ErrorApi ? e.message : 'No se pudo poner el lote a reposar. Intenta de nuevo.');
            setGuardando(false);
        }
    };

    return (
        <Ventana titulo={`Medir y Reposar · ${lote.lote}`} icono="fi-rr-ruler-combined" onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={<>{lote.color ? `${lote.tela} · ${lote.color}` : lote.tela}{lote.orden ? ` · ${lote.orden}` : ''}</>}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono="fi-rr-check" cargando={guardando} textoCargando="Tendiendo…" onClick={enviar} disabled={!activos.length}>
                    {activos.length ? `Reposar ${activos.length} rollo${activos.length === 1 ? '' : 's'}` : 'Marca los rollos a reposar'}
                </Boton>
            </>}>
            <div className="flex flex-col gap-6">
                {/* Una sola tarjeta: reposo del tendido y la referencia del ancho. */}
                <div className={`rounded-2xl border p-4 flex flex-col gap-3 ${reposoCambiado ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex flex-wrap items-end gap-4">
                        <CampoNumero etiqueta="Horas de reposo" valor={reposo} unidad="h" modo="numeric" ancho="w-32" error={!!fallaReposo}
                            onCambio={(v) => setReposo(v.replace(/\D/g, '').slice(0, 3))} />
                        <CampoNumero etiqueta="Ancho de referencia" valor={referencia} unidad="m" placeholder="1,50" ancho="w-60"
                            error={!!referencia && !!errorAncho(referencia)} onCambio={cambiarReferencia}
                            dentro={<Interruptor compacto etiqueta="Todos" ayuda="Aplicar el ancho a todos los rollos" activo={aplicarATodos} onCambio={cambiarAplicar} />} />
                        <CampoNumero etiqueta="Tolerancia" valor={tolerancia} unidad="cm" prefijo="−" ancho="w-32" error={!!fallaTolerancia}
                            onCambio={setTolerancia} />
                    </div>
                    <p className={`text-xs ${fallaReposo ? 'text-rose-600 font-semibold' : reposoCambiado ? 'text-amber-700 font-semibold' : 'text-slate-600'}`}>
                        {fallaReposo || (reposoCambiado
                            ? `Cambiaste el reposo: esta tela recomienda ${lote.reposoHoras} h. Vale solo para este tendido y queda anotado.`
                            : `Reposo recomendado para ${lote.tela}: ${lote.reposoHoras} h. Cámbialo si lo consideras necesario.`)}
                        {!fallaReposo && reposoCambiado && (
                            <button type="button" onClick={() => setReposo(String(lote.reposoHoras))} className="ml-2 underline cursor-pointer">Volver a {lote.reposoHoras} h</button>
                        )}
                    </p>
                    <p className={`text-xs ${fallaTolerancia ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                        {fallaTolerancia || (hayMargen
                            ? `Ancho mínimo: ${anchoTexto(refM - tolCm / 100)} m (la tela encoge, no ensancha).${aplicarATodos ? ' Se copia a todos los rollos; cada uno se puede corregir.' : ''}`
                            : 'Ancho de referencia opcional: escribe el que debería tener la tela y te avisamos qué rollo se sale del margen.')}
                    </p>
                </div>

                <fieldset>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <legend className="text-sm font-bold text-slate-800">Rollos del lote</legend>
                        <span className="text-sm text-slate-500 tabular-nums">
                            {activos.length} de {lote.rollos.length}
                            {fuera > 0 && <span className="ml-2 font-bold text-amber-700">{fuera} bajo el mínimo</span>}
                        </span>
                    </div>
                    <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {lote.rollos.map(r => {
                            const activo = elegidos.has(r.codigo);
                            const falla = intento && activo ? fallas[r.codigo] : '';
                            const sale = activo ? fueraDeMargen(anchos[r.codigo] || '') : 0;
                            return (
                                // Toda la tarjeta marca el rollo (en la tablet la casilla sola es un blanco chico);
                                // tocar el campo del ancho no la desmarca.
                                <li key={r.codigo} onClick={(e) => { if (!(e.target instanceof HTMLInputElement) && !(e.target instanceof Element && e.target.closest('button'))) alternar(r.codigo); }}
                                    className={`rounded-xl border px-4 py-3 cursor-pointer transition-[background-color,border-color] duration-150 ${!activo ? 'border-slate-200 bg-white' : sale ? 'border-amber-300 bg-amber-50/60' : 'border-gh-primary/50 bg-gh-primarySoft/40'}`}>
                                    <div className="flex items-center gap-3">
                                        <input type="checkbox" checked={activo} onChange={() => alternar(r.codigo)} className="w-6 h-6 accent-[#E24C95] flex-shrink-0 cursor-pointer" aria-label={`Reposar ${r.codigo}`} />
                                        {/* El color del rollo, grande: se reconoce de un vistazo en la bodega. */}
                                        <span className="w-10 h-10 rounded-full border-2 border-white ring-1 ring-slate-300 shadow-sm flex-shrink-0"
                                            style={{ background: lote.colorHex || '#e2e8f0' }} aria-hidden="true" />
                                        <span className="min-w-0 flex-1">
                                            <span className="block font-mono text-2xl font-black text-slate-900 leading-tight">{r.codigo}</span>
                                            <span className="block text-sm font-semibold text-slate-700 truncate">{lote.color ?? 'Sin color'}</span>
                                            {r.kg !== null && <span className="block text-xs text-slate-500 tabular-nums whitespace-nowrap">{mostrar(r.kg, 3)} kg</span>}
                                        </span>
                                        <CampoNumero etiqueta="Ancho" valor={anchos[r.codigo] || ''} unidad="m" placeholder="1,50" ancho="w-32"
                                            id={idAncho(r.codigo)} deshabilitado={!activo} error={!!falla} ayuda={`Ancho de ${r.codigo}`} onCambio={(v) => cambiarAncho(r.codigo, v)} />
                                    </div>
                                    {/* Cada rollo se puede devolver al proveedor sin salir de esta ventana: si al medirlo
                                        aparece un defecto, no se tiende. */}
                                    <div className="mt-1 flex items-center justify-between gap-2">
                                        <p className={`text-[13px] font-semibold ${falla ? 'text-rose-700' : 'text-amber-800'}`}>
                                            {falla || (sale > 0 ? `${mostrar(sale, 1)} cm más angosto que el mínimo` : '')}
                                        </p>
                                        <BotonDevolver codigo={r.codigo} onClick={() => onDevolver(r)} className="ml-auto" />
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </fieldset>
                <Aviso>{error}</Aviso>
            </div>
        </Ventana>
    );
}

/**
 * Campo numérico del modal (2026-12-02): esquinas rectas y el número en negrilla y grande.
 * Desactivado (rollo sin marcar) se ve gris y sin texto de ejemplo: solo se activa al marcarlo.
 * para que el operador vea bien lo que escribe en la tablet. Una sola pieza para el reposo, el
 * ancho de referencia, la tolerancia y el ancho de cada rollo (también lo usa CorregirAncho).
 */
const idAncho = (codigo: string) => `ancho-${codigo}`;

export function CampoNumero({ id, etiqueta, valor, unidad, onCambio, prefijo, dentro, placeholder = '0', modo = 'decimal', ancho, error = false, deshabilitado = false, ayuda }: {
    id?: string;
    etiqueta: string; valor: string; unidad: string; onCambio: (v: string) => void; prefijo?: string; placeholder?: string;
    /** Un control dentro del campo, a la izquierda (el interruptor "Todos" del ancho de referencia). */
    dentro?: ReactNode;
    modo?: 'decimal' | 'numeric'; ancho: string; error?: boolean; deshabilitado?: boolean; ayuda?: string;
}) {
    return (
        // div y no label: el interruptor de adentro ya es un label (no se anidan); el campo
        // se nombra con aria-label.
        <div className={`block flex-shrink-0 ${ancho}`}>
            <span className="block text-[13px] font-semibold text-slate-600 mb-1">{etiqueta}</span>
            <span className="relative block">
                {prefijo && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-base font-bold text-slate-400">{prefijo}</span>}
                {dentro && <span className="absolute left-3 top-1/2 -translate-y-1/2 z-10">{dentro}</span>}
                <input id={id} type="text" inputMode={modo} autoComplete="off" value={valor} placeholder={deshabilitado ? '' : placeholder} disabled={deshabilitado}
                    onChange={(e) => onCambio(e.target.value)} aria-label={ayuda ?? etiqueta} aria-invalid={error}
                    className={`field-text !rounded-md h-12 text-center text-lg font-bold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-300 disabled:!bg-slate-100 disabled:!border-slate-200 disabled:text-slate-400 disabled:pointer-events-none ${dentro ? '!pl-24 !pr-9' : '!px-9'} ${error ? 'field-text-error' : ''}`} />
                <span className={`absolute right-3 top-1/2 -translate-y-1/2 text-sm font-semibold ${deshabilitado ? 'text-slate-300' : 'text-slate-400'}`}>{unidad}</span>
            </span>
        </div>
    );
}
