import { useState } from 'react';
import { CampoMotivo } from './CampoMotivo';
import { Ventana } from '../../compartido/Ventana';
import { Aviso, Boton, CampoCodigoEmpleado, LARGO_CODIGO_EMPLEADO } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { devolverRollos, finalizarExtendido, MOTIVO_MAX, MOTIVO_MIN } from './api';
import { useCodigoVerificado } from './codigoEmpleado';
import { cuando, cuentaRegresiva, kilos, Muestra, reposo, telaColor } from './formato';

// Una acción del cortador sobre rollos de un lote, con motivo y el CÓDIGO DE EMPLEADO de quien
// tiene la sesión abierta (el de otra persona no sirve; 5 fallos cierran la sesión). Una sola
// ventana para las dos (2026-12-02):
//   - "Finalizar reposo": el rollo hace falta en un corte antes de terminar su reposo y queda
//     listo ya (helpers/rollosTela.js adelantarReposo). De uno (su tarjeta) o de los que siguen
//     en reposo en un lote (todos marcados, se desmarca el que no va).
//   - "Devolver rollo": al tender aparece un defecto y el rollo vuelve al proveedor (sale de
//     bodega; el proveedor ve el motivo y lo puede reemplazar por otro del mismo color).
//     helpers/despachosProveedor.js devolverRollosDeBodega. Con varios, arrancan sin marcar.
// El motivo y quién queda en la bitácora del rollo. Valida lo mismo que el servidor
// (validarRollosConMotivo), que revalida siempre.

export type TipoAccion = 'finalizar' | 'devolver';
type LoteAccion = { lote: string; tela: string; color: string | null; colorHex: string | null; orden: string | null };
type RolloAccion = { codigo: string; kg: number | null; tendidoEn?: string | null; listoDesde?: string | null };

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);

const ACCIONES = {
    finalizar: {
        titulo: 'Finalizar reposo', icono: 'fi-rr-hourglass-end', iconoBoton: 'fi-rr-scissors', cargando: 'Finalizando…',
        motivos: ['Corte urgente', 'La tela ya asentó', 'Se necesita para completar el trazo'],
        placeholder: 'Por qué se finaliza antes del tiempo',
        boton: (n: number, codigo: string | null) => (codigo ? `Dejar listo ${codigo}` : `Dejar ${plural(n, 'listo 1 rollo', `listos ${n} rollos`)}`),
        explicacion: (n: number, total: number, uno: boolean) => uno
            ? <>El rollo termina el reposo ahora y queda <b>listo para cortar</b>: aparece en la orden de corte. El motivo queda anotado en el rollo.</>
            : <>Los rollos marcados ({n} de {total}) terminan el reposo ahora y quedan <b>listos para cortar</b>: aparecen en la orden de corte. El motivo queda anotado en cada rollo.</>,
        enviar: finalizarExtendido,
        error: 'No se pudo finalizar el reposo. Intenta de nuevo.',
        todosMarcados: true
    },
    devolver: {
        titulo: 'Devolver rollo', icono: 'fi-rr-undo', iconoBoton: 'fi-rr-undo', cargando: 'Devolviendo…',
        motivos: ['Manchado', 'Color distinto', 'Defecto en la tela', 'Ancho menor'],
        placeholder: 'Cuéntale al proveedor qué encontraste (le llega por correo)',
        boton: (n: number, codigo: string | null) => (codigo ? `Devolver ${codigo}` : `Devolver ${plural(n, '1 rollo', `${n} rollos`)}`),
        explicacion: (_n: number, _total: number, uno: boolean) => <>
            {uno ? 'El rollo sale' : 'Los rollos marcados salen'} de bodega y {uno ? 'vuelve' : 'vuelven'} al proveedor: le llega <b>un correo con el motivo</b> y lo
            {uno ? '' : 's'} puede reemplazar por otro{uno ? '' : 's'} del mismo color. Si no, se descuenta{uno ? '' : 'n'} de la factura.
        </>,
        enviar: devolverRollos,
        error: 'No se pudo devolver el rollo. Intenta de nuevo.',
        todosMarcados: false
    }
} as const;

/**
 * El botón "Devolver" de la tarjeta de un rollo: UNA sola pieza para toda tarjeta que lo ofrezca
 * (el rollo en reposo o listo, el rollo por medir en "Medir y Reposar"…). Solo avisa; quien lo
 * usa abre esta misma ventana con `tipo="devolver"`, así que el motivo, el código de empleado y
 * lo que se le dice al proveedor viven en un único lugar. `stopPropagation`: dentro de una
 * tarjeta que se marca al tocarla, devolver no la marca.
 */
export function BotonDevolver({ codigo, onClick, className = '' }: { codigo: string; onClick: () => void; className?: string }) {
    return (
        <button type="button" onClick={(e) => { e.stopPropagation(); onClick(); }} title={`Devolver ${codigo} al proveedor`}
            className={`flex-shrink-0 h-11 px-3 rounded-xl inline-flex items-center gap-1.5 text-sm font-semibold text-rose-600 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-rose-50 active:scale-[0.97] active:bg-rose-100 ${className}`.trim()}>
            <i className="fi fi-rr-undo leading-none" aria-hidden="true" />Devolver
        </button>
    );
}

export function AccionRollos({ tipo, lote, rollos, reloj, onCerrar, onListo, onSesionCerrada }: {
    tipo: TipoAccion; lote: LoteAccion; rollos: RolloAccion[]; reloj: number;
    onCerrar: () => void; onListo: (mensaje: string) => void;
    /** Demasiados códigos errados: el servidor cerró la sesión. */
    onSesionCerrada: () => void;
}) {
    const a = ACCIONES[tipo];
    const uno = rollos.length === 1 ? rollos[0] : null;
    const [elegidos, setElegidos] = useState<Set<string>>(() => new Set(uno || a.todosMarcados ? rollos.map(r => r.codigo) : []));
    const [motivo, setMotivo] = useState('');
    const [codigo, setCodigo] = useState('');
    const verificado = useCodigoVerificado(codigo, onSesionCerrada);
    const [intento, setIntento] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');

    const alternar = (c: string) => setElegidos(prev => {
        const s = new Set(prev);
        if (s.has(c)) s.delete(c); else s.add(c);
        return s;
    });
    // Finalizar: un rollo que terminó su reposo con la ventana abierta ya no se envía.
    const terminado = (r: RolloAccion) => tipo === 'finalizar' && reposo(r.tendidoEn ?? null, r.listoDesde ?? null, reloj).listo;
    const marcados = rollos.filter(r => elegidos.has(r.codigo) && !terminado(r));
    const largo = motivo.trim().length;
    const fallaMotivo = largo < MOTIVO_MIN ? `Escribe por qué (mínimo ${MOTIVO_MIN} caracteres).` : largo > MOTIVO_MAX ? `Máximo ${MOTIVO_MAX} caracteres.` : '';

    const codigoOk = verificado.estado === 'ok';

    const enviar = async () => {
        setIntento(true);
        setError('');
        if (!marcados.length) return setError(uno && tipo === 'finalizar' ? `${uno.codigo} ya terminó su reposo: está listo para cortar.` : 'Marca al menos un rollo.');
        if (fallaMotivo) return setError(fallaMotivo);
        if (!codigoOk) return setError('Escribe tu código de empleado.');
        setGuardando(true);
        try {
            const r = await a.enviar(lote.lote, { rollos: marcados.map(x => x.codigo), motivo: motivo.trim(), codigoEmpleado: codigo });
            onListo(r.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setCodigo('');
            setError(e instanceof ErrorApi ? e.message : a.error);
            setGuardando(false);
        }
    };

    return (
        <Ventana titulo={`${a.titulo} · ${uno ? uno.codigo : lote.lote}`} icono={a.icono} onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={<>{uno ? `${lote.lote} · ` : ''}{telaColor(lote)}{lote.orden ? ` · ${lote.orden}` : ''}</>}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono={a.iconoBoton} cargando={guardando} textoCargando={a.cargando} onClick={enviar} disabled={!marcados.length || !codigoOk}>
                    {marcados.length ? a.boton(marcados.length, uno?.codigo ?? null) : 'Marca los rollos'}
                </Boton>
            </>}>
            <div className="flex flex-col gap-6">
                {uno ? <TarjetaRollo tipo={tipo} lote={lote} rollo={uno} reloj={reloj} grande /> : (
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto">
                        {rollos.map(r => (
                            <li key={r.codigo}>
                                <TarjetaRollo tipo={tipo} lote={lote} rollo={r} reloj={reloj} marcado={elegidos.has(r.codigo)} onAlternar={() => alternar(r.codigo)} />
                            </li>
                        ))}
                    </ul>
                )}

                <p className="text-sm text-slate-600">{a.explicacion(marcados.length, rollos.length, !!uno)}</p>

                <CampoMotivo id="motivo-accion" motivos={a.motivos} valor={motivo} onCambio={setMotivo} placeholder={a.placeholder} error={intento && !!fallaMotivo} />
                <CampoCodigoEmpleado centrado valor={codigo} onCambio={setCodigo} deshabilitado={guardando}
                    estado={verificado.estado ?? (intento && codigo.length !== LARGO_CODIGO_EMPLEADO ? 'error' : null)}
                    mensaje={verificado.mensaje || 'Escribe tu código para habilitar el botón.'} />
                <Aviso>{error}</Aviso>
            </div>
        </Ventana>
    );
}

/** Un rollo: su cuenta regresiva si está en reposo (grande cuando la ventana es de uno solo). */
function TarjetaRollo({ tipo, lote, rollo, reloj, grande = false, marcado, onAlternar }: {
    tipo: TipoAccion; lote: LoteAccion; rollo: RolloAccion; reloj: number; grande?: boolean;
    /** Con casilla (ventana de varios rollos): marcado se envía, desmarcado no. */
    marcado?: boolean; onAlternar?: () => void;
}) {
    const tendido = !!rollo.listoDesde;
    const rep = reposo(rollo.tendidoEn ?? null, rollo.listoDesde ?? null, reloj);
    const conCasilla = !!onAlternar;
    const bloqueado = tipo === 'finalizar' && rep.listo;
    const fondo = conCasilla && !marcado ? 'border-slate-200 bg-white opacity-70'
        : tipo === 'devolver' ? 'border-rose-200 bg-rose-50'
            : rep.listo ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50';
    const Caja = conCasilla ? 'label' : 'div';
    return (
        <Caja className={`rounded-2xl border flex items-center ${grande ? 'px-5 py-4 gap-4' : 'px-4 py-3 gap-3'} ${conCasilla ? 'cursor-pointer' : ''} ${fondo}`}>
            {conCasilla && <input type="checkbox" checked={!!marcado} onChange={onAlternar} disabled={bloqueado} className="w-5 h-5 accent-[#E24C95] flex-shrink-0" aria-label={`${ACCIONES[tipo].titulo}: ${rollo.codigo}`} />}
            <Muestra hex={lote.colorHex} tam={grande ? 'w-12 h-12' : 'w-8 h-8'} />
            <span className="min-w-0 flex-1">
                <span className={`block font-mono font-black text-slate-900 leading-tight ${grande ? 'text-3xl' : 'text-lg'}`}>{rollo.codigo}</span>
                <span className="block text-sm font-semibold text-slate-700 truncate">{grande ? (lote.color ?? 'Sin color') : null}{grande && rollo.kg !== null ? ' · ' : ''}{rollo.kg !== null ? kilos(rollo.kg) : ''}</span>
            </span>
            <span className="text-right flex-shrink-0">
                {!tendido ? <span className="text-sm font-semibold text-slate-500">Sin tender</span>
                    : rep.listo ? <span className="text-sm font-bold text-emerald-700">Listo</span>
                        : <>
                            <span className={`block font-black text-amber-800 tabular-nums ${grande ? 'text-xl' : 'text-sm'}`}>Falta {cuentaRegresiva(rep.falta)}</span>
                            {rollo.listoDesde && <span className="block text-xs text-slate-500">{grande ? 'Listo ' : ''}{grande ? cuando(rollo.listoDesde, reloj).toLowerCase() : cuando(rollo.listoDesde, reloj)}</span>}
                        </>}
            </span>
        </Caja>
    );
}
