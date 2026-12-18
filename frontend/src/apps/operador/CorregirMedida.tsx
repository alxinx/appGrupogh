import { useState } from 'react';
import { Ventana } from '../../compartido/Ventana';
import { Aviso, Boton } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { formatearAncho, leerDecimal } from '../../compartido/numeros';
import { corregirAncho, corregirLargo, MOTIVO_MAX, MOTIVO_MIN } from './api';
import { ancho, Estado, kilos } from './formato';
import { CampoLargo, CampoMedidaGrande, leerLargo, metros, TarjetaRolloConMedida } from './largoRollo';
import { CampoMotivo } from './CampoMotivo';

// Corregir una medida de un rollo tendido con un motivo, que queda en su bitácora (decidido con
// el dueño: el ancho el 2026-12-16, el largo el 2026-12-18). Una sola ventana para las dos: la
// tarjeta, el campo grande y el motivo son los mismos; cambian el rango, la escritura y la API.
// - Ancho (corregirAnchoRollo): no en un rollo que ya está en una orden de corte; si estaba
//   separado y el ancho nuevo no alcanza su trazo, el servidor lo suelta. 0,30 a 4 m.
// - Largo (corregirLargoRollo): también dentro de una orden por cortar, mientras no se haya
//   confirmado su despiece ni registrado el corte, y si las capas que lleva siguen cabiendo.
//   Mayor a 0 y hasta 5.000 m. Las reglas las vuelve a revisar el servidor.

const ANCHO_MIN_M = 0.3;   // helpers/rollosTela.js ANCHO_MIN_M
const ANCHO_MAX_M = 4;     // helpers/rollosTela.js ANCHO_MAX_M
const MOTIVOS = {
    ancho: ['Se midió mal', 'Error al escribir', 'Se midió otra vez'],
    largo: ['Se midió mal', 'Error al escribir', 'Se midió otra vez']
} as const;

export type Medida = 'ancho' | 'largo';
export type RolloMedida = {
    medida: Medida; codigo: string; color: string | null; colorHex: string | null;
    /** El valor que tiene hoy (m); null si no se midió. */
    actualM: number | null; kg?: number | null;
    separadoPara: string | null;
    /** La orden por cortar en la que ya está (solo el largo se corrige ahí) y las capas que lleva. */
    enCorte?: { numero: string; capas: number } | null;
    listo: boolean;
};

export function CorregirMedida({ rollo: r, onCerrar, onListo, onSesionCerrada }: {
    rollo: RolloMedida; onCerrar: () => void; onListo: (mensaje: string) => void; onSesionCerrada: () => void;
}) {
    const esAncho = r.medida === 'ancho';
    const [valor, setValor] = useState('');
    const [motivo, setMotivo] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');

    const texto = leerDecimal(valor);
    const n = esAncho ? (texto === null ? null : Number(texto)) : leerLargo(valor);
    const nombre = esAncho ? 'ancho' : 'largo';
    const fallaFormato = !valor ? `Escribe el ${nombre} nuevo`
        : esAncho ? (n === null || n < ANCHO_MIN_M || n > ANCHO_MAX_M ? `El ancho va entre ${ANCHO_MIN_M.toLocaleString('es-CO')} y ${ANCHO_MAX_M} m` : null)
        : n === null ? 'Mayor a 0, con máximo 2 decimales' : null;
    const fallaValor = fallaFormato ?? (n === r.actualM ? `Es el mismo ${nombre}` : null);
    const largoMotivo = motivo.trim().length;
    const fallaMotivo = largoMotivo < MOTIVO_MIN ? 'Escribe por qué' : largoMotivo > MOTIVO_MAX ? `Máximo ${MOTIVO_MAX} caracteres` : null;
    const falta = fallaValor ?? fallaMotivo;

    const enviar = async () => {
        if (falta) return setError(`${falta}.`);
        setError('');
        setGuardando(true);
        try {
            const res = esAncho
                ? await corregirAncho(r.codigo, { anchoM: texto!, motivo: motivo.trim() })
                : await corregirLargo(r.codigo, { metros: texto!, motivo: motivo.trim() });
            onListo(res.mensaje);
        } catch (e) {
            if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
            setError(e instanceof ErrorApi ? e.message : 'No se pudo guardar. Intenta de nuevo.');
            setGuardando(false);
        }
    };

    const ahora = r.actualM !== null ? (esAncho ? ancho(r.actualM) : metros(r.actualM)) : `${nombre} sin medir`;
    const id = `${nombre}-corregido`;
    return (
        <Ventana titulo={`${r.codigo} · corregir ${nombre}`} icono="fi-rr-ruler-horizontal" onCerrar={onCerrar} bloqueada={guardando}
            subtitulo={<>{r.color ?? 'Sin color'} · {nombre} actual {ahora}</>}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" icono="fi-rr-ruler-horizontal" cargando={guardando} textoCargando="Guardando…" onClick={enviar} disabled={!!falta}>
                    {falta ?? `Corregir ${nombre}`}
                </Boton>
            </>}>
            <div className="flex flex-col gap-5">
                <TarjetaRolloConMedida codigo={r.codigo} colorHex={r.colorHex} tono={r.listo ? 'listo' : 'reposo'}
                    estado={r.listo ? <Estado tono="listo">Listo</Estado> : <Estado tono="reposo">En reposo</Estado>}
                    datos={[`Ahora: ${ahora}`, r.kg != null ? kilos(r.kg) : null].filter(Boolean).join(' · ')}
                    rotulo={`${esAncho ? 'Ancho' : 'Largo'} nuevo`} rotuloPara={id} ayudaId={`${id}-ayuda`} ayudaError={!!valor && !!fallaValor}
                    campo={esAncho
                        ? <CampoMedidaGrande id={id} valor={valor} placeholder="1,60" autoFocus describe={`${id}-ayuda`} invalido={!!valor && !!fallaValor}
                            onCambio={(t) => { setValor(formatearAncho(t)); setError(''); }} />
                        : <CampoLargo id={id} grande valor={valor} autoFocus describe={`${id}-ayuda`} onCambio={(v) => { setValor(v); setError(''); }} />}
                    ayuda={!!valor && fallaValor ? fallaValor
                        : esAncho ? `Entre ${ANCHO_MIN_M.toLocaleString('es-CO')} y ${ANCHO_MAX_M} m · se anota en el rollo` : 'En metros · se anota en el rollo'} />
                <CampoMotivo id={`motivo-${nombre}`} etiqueta="¿Por qué se corrige?" motivos={MOTIVOS[r.medida]} valor={motivo}
                    onCambio={(v) => { setMotivo(v); setError(''); }} placeholder="Ej.: lo volví a medir con el metro" error={!!error && !!fallaMotivo} />
                <p className="text-sm text-slate-600 text-pretty">
                    {esAncho
                        ? 'El ancho decide a qué trazos sirve el rollo. El cambio y el motivo quedan anotados en el rollo.'
                        : 'El largo decide cuántas capas del trazo caben. El cambio y el motivo quedan anotados en el rollo, y su costo por metro se recalcula. Solo se corrige antes de confirmar que se despiezó.'}
                    {r.separadoPara && <> Está separado para <b className="font-mono">{r.separadoPara}</b>: si el {nombre} nuevo no alcanza su trazo, se suelta de esa orden.</>}
                    {!esAncho && r.enCorte && <> Está en <b className="font-mono">{r.enCorte.numero}</b> con {r.enCorte.capas === 1 ? '1 capa' : `${r.enCorte.capas} capas`}: el largo nuevo tiene que seguir alcanzando para ellas.</>}
                </p>
                {error && <Aviso tipo="error">{error}</Aviso>}
            </div>
        </Ventana>
    );
}
