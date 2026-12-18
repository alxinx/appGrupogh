import { useState, type ReactNode } from 'react';
import { Ventana } from '../../compartido/Ventana';
import { Aviso, Boton, CampoCodigoEmpleado, LARGO_CODIGO_EMPLEADO } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { separarRollos, soltarRollos } from './api';
import { useCodigoVerificado } from './codigoEmpleado';
import { ancho, BarraAvance, cuentaRegresiva, dia, kilos, Muestra, plural, porcentaje, reposo } from './formato';

// Separar rollos en reposo para un corte sin tela, o soltarlos (decidido con el dueño el
// 2026-12-11). Separado, ninguna otra orden toma el rollo y, al terminar su reposo, aparece ya
// elegido en ese corte (su largo lo escribe el cortador en la orden, 2026-12-12; las capas se
// confirman en el panel). Solo se ofrecen
// los rollos que sirven por ancho (lo decide el servidor: aptoPara) y pide el código de empleado
// de la sesión, igual que Finalizar y Devolver. El servidor revalida todo.

/** Un rollo en reposo con su lote (lo que la ventana muestra de él). */
export type RolloSeparable = {
    codigo: string; lote: string; color: string | null; colorHex: string | null; anchoM: number | null; kg: number | null;
    /** Largo medido en metros (null = sin medir: se escribe en la orden cuando queda listo). */
    metros: number | null;
    tendidoEn: string | null; listoDesde: string | null; separadoPara: string | null; aptoPara: string[];
};
/** Un corte por cortar: sin tela se le separan rollos; con tela (`conTela`) se le suman rollos ya listos. */
export type CorteDestino = { numero: string; anchoM: number; largoM: number; fechaRequerida: string | null; conTela?: boolean };

export function SepararRollos({ modo, cortes, corteInicial, rollos, preseleccion, reloj, onCerrar, onListo, onSesionCerrada }: {
    modo: 'separar' | 'soltar';
    /** Los cortes posibles (separar desde un rollo que sirve a varios: se elige uno). */
    cortes: CorteDestino[]; corteInicial: string;
    rollos: RolloSeparable[]; preseleccion: string[]; reloj: number;
    onCerrar: () => void; onListo: (mensaje: string) => void; onSesionCerrada: () => void;
}) {
    const separar = modo === 'separar';
    const [numero, setNumero] = useState(corteInicial);
    const corte = cortes.find(c => c.numero === numero) ?? cortes[0];
    // Separar: solo los que le sirven a ESTE corte; soltar: los apartados para él.
    // aptoPara también trae los ya listos (esos se asignan desde su tarjeta, AsignarRollo).
    const candidatos = rollos.filter(r => (separar ? r.aptoPara.includes(corte.numero) && !reposo(r.tendidoEn, r.listoDesde, reloj).listo : r.separadoPara === corte.numero));
    const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(preseleccion));
    const [codigo, setCodigo] = useState('');
    const verificado = useCodigoVerificado(codigo, onSesionCerrada);
    const [intento, setIntento] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');

    const uno = candidatos.length === 1 ? candidatos[0] : null;
    const marcados = uno ? [uno] : candidatos.filter(r => elegidos.has(r.codigo));
    const alternar = (c: string) => setElegidos(prev => {
        const s = new Set(prev);
        if (s.has(c)) s.delete(c); else s.add(c);
        return s;
    });
    const codigoOk = verificado.estado === 'ok';

    const enviar = async () => {
        setIntento(true);
        setError('');
        if (!marcados.length) return setError('Marca al menos un rollo.');
        if (!codigoOk) return setError('Escribe tu código de empleado.');
        setGuardando(true);
        try {
            const r = await (separar ? separarRollos : soltarRollos)(corte.numero, { rollos: marcados.map(x => x.codigo), codigoEmpleado: codigo });
            onListo(r.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setCodigo('');
            setError(e instanceof ErrorApi ? e.message : separar ? 'No se pudo separar el rollo. Intenta de nuevo.' : 'No se pudo soltar el rollo. Intenta de nuevo.');
            setGuardando(false);
        }
    };

    const n = marcados.length;
    return (
        <Ventana titulo={separar ? `Separar para ${corte.numero}` : `Soltar de ${corte.numero}`} icono={separar ? 'fi-rr-bookmark' : 'fi-rr-bookmark-slash'}
            onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={`Trazo de ${ancho(corte.anchoM)} de ancho × ${ancho(corte.largoM)}${corte.fechaRequerida ? ` · para ${dia(corte.fechaRequerida, reloj).toLowerCase()}` : ''}`}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono={separar ? 'fi-rr-bookmark' : 'fi-rr-bookmark-slash'} cargando={guardando} textoCargando={separar ? 'Separando…' : 'Soltando…'}
                    onClick={enviar} disabled={!n || !codigoOk}>
                    {!n ? 'Marca los rollos' : uno ? `${separar ? 'Separar' : 'Soltar'} ${uno.codigo}` : `${separar ? 'Separar' : 'Soltar'} ${plural(n, 'rollo', 'rollos')}`}
                </Boton>
            </>}>
            <div className="flex flex-col gap-6">
                {/* Un rollo que sirve a varios cortes: se elige para cuál. */}
                {separar && cortes.length > 1 && (
                    <fieldset>
                        <legend className="text-sm font-bold text-slate-800 mb-2">¿Para qué corte?</legend>
                        <div className="grid grid-cols-2 gap-2">
                            {cortes.map(c => (
                                <button key={c.numero} type="button" onClick={() => setNumero(c.numero)} aria-pressed={c.numero === corte.numero}
                                    className={`min-h-14 rounded-2xl border-2 px-4 py-2.5 text-left cursor-pointer transition-[border-color,background-color,transform] duration-150 active:scale-[0.98] ${c.numero === corte.numero ? 'border-gh-primaryHover bg-gh-primarySoft' : 'border-slate-200 bg-white hover:border-slate-400'}`}>
                                    <span className="block font-mono text-lg font-black text-slate-900 leading-tight">{c.numero}</span>
                                    <span className="block text-[13px] text-slate-600 tabular-nums">Trazo {ancho(c.anchoM)}{c.fechaRequerida ? ` · para ${dia(c.fechaRequerida, reloj).toLowerCase()}` : ''}</span>
                                </button>
                            ))}
                        </div>
                    </fieldset>
                )}

                {uno ? <TarjetaSeparable r={uno} corte={corte} reloj={reloj} grande /> : (
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                        {candidatos.map(r => (
                            <li key={r.codigo}>
                                <TarjetaSeparable r={r} corte={corte} reloj={reloj} marcado={elegidos.has(r.codigo)} onAlternar={() => alternar(r.codigo)} />
                            </li>
                        ))}
                    </ul>
                )}

                <p className="text-sm text-slate-600 text-pretty">
                    {separar
                        ? <>{n === 1 ? 'El rollo queda apartado' : 'Los rollos quedan apartados'} para <b>{corte.numero}</b>: ninguna otra orden {n === 1 ? 'lo' : 'los'} puede tomar. Al terminar el reposo {n === 1 ? 'aparece' : 'aparecen'} ya {n === 1 ? 'elegido' : 'elegidos'} en el corte, y ahí se ponen sus capas.</>
                        : <>{n === 1 ? 'El rollo vuelve' : 'Los rollos vuelven'} a estar libre{n === 1 ? '' : 's'} para cualquier corte.</>}
                </p>
                <CampoCodigoEmpleado centrado valor={codigo} onCambio={setCodigo} deshabilitado={guardando}
                    estado={verificado.estado ?? (intento && codigo.length !== LARGO_CODIGO_EMPLEADO ? 'error' : null)}
                    mensaje={verificado.mensaje || 'Escribe tu código para habilitar el botón.'} />
                <Aviso>{error}</Aviso>
            </div>
        </Ventana>
    );
}

/** Un rollo en la ventana: color, código, su ancho contra el del trazo y cuánto le falta. */
export function TarjetaSeparable({ r, corte, reloj, grande = false, marcado, onAlternar, accion }: {
    r: RolloSeparable; corte: CorteDestino; reloj: number; grande?: boolean; marcado?: boolean; onAlternar?: () => void;
    /** Al pie de la tarjeta (en la orden: "Soltar"). */
    accion?: ReactNode;
}) {
    const rep = reposo(r.tendidoEn, r.listoDesde, reloj);
    const conCasilla = !!onAlternar;
    // Rosa = elegido en la ventana, o ya separado; uno que solo sirve va en blanco.
    const resaltada = conCasilla ? !!marcado : grande || !!r.separadoPara;
    const Caja = conCasilla ? 'label' : 'div';
    const holgura = r.anchoM !== null ? Math.round((r.anchoM - corte.anchoM) * 100) : null;
    return (
        <Caja className={`rounded-2xl border flex flex-col gap-2.5 transition-[background-color,border-color,opacity] duration-150 ${grande ? 'px-5 py-4' : 'px-4 py-3'} ${conCasilla ? 'cursor-pointer active:scale-[0.99]' : ''} ${resaltada ? 'border-gh-primary/50 bg-gh-primarySoft/50' : `border-slate-200 bg-white ${conCasilla ? 'opacity-75' : ''}`}`}>
            <span className="flex items-center gap-3">
                {conCasilla && <input type="checkbox" checked={!!marcado} onChange={onAlternar} className="w-6 h-6 accent-[#E24C95] flex-shrink-0" aria-label={`Elegir ${r.codigo}`} />}
                <Muestra hex={r.colorHex} tam={grande ? 'w-12 h-12' : 'w-8 h-8'} />
                <span className="min-w-0 flex-1">
                    <span className={`block font-mono font-black text-slate-900 leading-tight whitespace-nowrap ${grande ? 'text-3xl' : 'text-lg'}`}>{r.codigo}</span>
                    <span className="block text-[13px] text-slate-600">{r.color ?? 'Sin color'}{r.kg !== null ? ` · ${kilos(r.kg)}` : ''}</span>
                    <span className="block text-[13px] text-slate-500 font-mono">{r.lote}</span>
                </span>
                {r.anchoM !== null && (
                    <span className="text-right flex-shrink-0">
                        <span className={`block font-bold tabular-nums text-slate-900 ${grande ? 'text-lg' : 'text-sm'}`}>{ancho(r.anchoM)}</span>
                        <span className="block text-xs text-emerald-700 font-semibold tabular-nums">{holgura ? `+${holgura} cm` : 'Justo'} sobre el trazo</span>
                    </span>
                )}
            </span>
            {rep.listo
                ? <span className="text-sm font-bold text-emerald-700">Listo para cortar</span>
                : <span className="flex flex-col gap-1.5">
                    <span className="flex items-baseline justify-between text-sm font-bold tabular-nums text-amber-800">
                        <span>Falta {cuentaRegresiva(rep.falta)}</span><span className="text-[13px] text-amber-700/80">{porcentaje(rep.fraccion)}</span>
                    </span>
                    <BarraAvance fraccion={rep.fraccion} listo={false} etiqueta={`Reposo de ${r.codigo}`} />
                </span>}
            {accion}
        </Caja>
    );
}
