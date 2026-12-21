import { useState } from 'react';
import { mensajeDeError, pedir } from '../api';
import { Aviso, Boton } from '../formulario';
import { leerCoordenadas, textoPunto, type Punto } from './coordenadas';
import { Mapa } from './Mapa';

// La ubicación de UN taller: el mapa con su pin, el campo para pegar coordenadas o un enlace
// de Google Maps, y las acciones (guardar, confirmar, buscar con Google). Una sola copia para
// Confeccionistas → Ubicación de talleres y la tarjeta de la ficha del proveedor; cada una
// pone las piezas donde le cabe (`useUbicacion` + `CuerpoUbicacion` + `AccionesUbicacion`) y
// dice a qué rutas guardar (`urlBase` + '' para guardar y + '/geocodificar').

export type EstadoUbicacion = 'dudosa' | 'sin_ubicar' | 'por_revisar' | 'revisada';
export type TallerUbicacion = {
    idProveedor: string; nombre: string; direccion: string; municipio: string; departamento: string; activo: boolean;
    latitud: number | null; longitud: number | null; centro: Punto | null; origen: string | null; duda: string | null; estado: EstadoUbicacion;
};
export const ESTADOS_UBICACION: { clave: EstadoUbicacion; titulo: string; singular: string; punto: string; texto: string }[] = [
    { clave: 'dudosa', titulo: 'Dudosas', singular: 'Dudosa', punto: 'bg-amber-500', texto: 'Google no está seguro de la casa' },
    { clave: 'sin_ubicar', titulo: 'Sin ubicar', singular: 'Sin ubicar', punto: 'bg-slate-400', texto: 'Cuenta el centro de su municipio' },
    { clave: 'por_revisar', titulo: 'Por revisar', singular: 'Por revisar', punto: 'bg-sky-500', texto: 'Ubicada por Google, falta confirmarla' },
    { clave: 'revisada', titulo: 'Revisadas', singular: 'Revisada', punto: 'bg-emerald-500', texto: 'Confirmada o puesta a mano' }
];
export const ESTADO_UBICACION = Object.fromEntries(ESTADOS_UBICACION.map(e => [e.clave, e])) as Record<EstadoUbicacion, (typeof ESTADOS_UBICACION)[number]>;

const puntoDe = (t: TallerUbicacion): Punto | null => (t.latitud == null || t.longitud == null ? null : { latitud: t.latitud, longitud: t.longitud });
export const enlaceMaps = (t: TallerUbicacion) =>
    `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: [t.direccion, t.municipio, t.departamento, 'Colombia'].filter(Boolean).join(', ') })}`;

export function EstadoUbicacionChip({ estado }: { estado: EstadoUbicacion }) {
    const e = ESTADO_UBICACION[estado];
    return <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600"><span className={`w-2 h-2 rounded-full ${e.punto}`} aria-hidden="true" />{e.singular}</span>;
}

/** Estado de la edición de un taller. Montarlo con `key={idProveedor}` para que arranque limpio. */
export function useUbicacion(t: TallerUbicacion, urlBase: string, onGuardado: (t: TallerUbicacion) => void) {
    const guardado = puntoDe(t);
    const [pin, setPin] = useState<Punto | null>(guardado);
    const [pegado, setPegado] = useState('');
    const [ocupado, setOcupado] = useState<'guardar' | 'google' | null>(null);
    const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
    const cambiado = !!pin && (!guardado || pin.latitud !== guardado.latitud || pin.longitud !== guardado.longitud);

    const leerPegado = (texto: string) => {
        setPegado(texto);
        const p = leerCoordenadas(texto);
        if (p) setPin(p);
        else if (!texto.trim()) setPin(guardado);   // borrar el campo deshace lo pegado
    };
    const enviar = async (cuerpo: object, que: 'guardar' | 'google', url: string) => {
        setOcupado(que); setAviso(null);
        try {
            const r = await pedir<{ ok: true; taller: TallerUbicacion }>(url, { metodo: 'POST', cuerpo });
            onGuardado(r.taller);
            setPin(puntoDe(r.taller)); setPegado('');
            setAviso({ tipo: 'ok', texto: que === 'google' ? 'Google la ubicó. Revisa el pin y confírmala.' : 'Ubicación guardada.' });
        } catch (err) { setAviso({ tipo: 'error', texto: mensajeDeError(err, 'No se pudo guardar la ubicación.') }); }
        finally { setOcupado(null); }
    };
    return {
        taller: t, pin, setPin, pegado, leerPegado, cambiado, ocupado, aviso,
        guardar: () => pin && void enviar({ latitud: pin.latitud, longitud: pin.longitud }, 'guardar', urlBase),
        confirmar: () => void enviar({ confirmar: true }, 'guardar', urlBase),
        buscar: () => void enviar({}, 'google', `${urlBase}/geocodificar`)
    };
}
type Ubicacion = ReturnType<typeof useUbicacion>;

/** El aviso de duda, el mapa (o cómo ubicarlo sin mapa) y el campo de coordenadas. */
export function CuerpoUbicacion({ u, claveMapa, altoMapa }: { u: Ubicacion; claveMapa: string; altoMapa?: string }) {
    const t = u.taller;
    return (
        <div className="flex flex-col gap-3">
            {t.duda && t.estado === 'dudosa' && <Aviso>{t.duda}. Mira el pin y muévelo a la casa del taller si no está bien.</Aviso>}
            {u.aviso && <Aviso tipo={u.aviso.tipo}>{u.aviso.texto}</Aviso>}
            {claveMapa
                ? <Mapa clave={claveMapa} pin={u.pin} referencia={t.centro} onMover={u.setPin} alto={altoMapa} />
                : <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 text-pretty">
                    El mapa todavía no está configurado. Abre la dirección en Google Maps, haz clic derecho sobre la casa del taller, copia las coordenadas y pégalas aquí abajo.
                </p>}
            <label className="block">
                <span className="label">Coordenadas o enlace de Google Maps</span>
                <input className="field-text font-mono text-sm" value={u.pegado} onChange={ev => u.leerPegado(ev.target.value)}
                    placeholder={u.pin ? textoPunto(u.pin) : '6.244200, -75.581200'} autoComplete="off" spellCheck={false} />
            </label>
            <p className="-mt-1.5 text-xs text-slate-500 tabular-nums" aria-live="polite">
                {u.pegado && !leerCoordenadas(u.pegado) ? 'No reconozco esas coordenadas.'
                    : u.pin ? `Pin en ${textoPunto(u.pin)}${u.cambiado ? ' · sin guardar' : ''}`
                        : t.centro ? 'Sin ubicación propia: para la cercanía cuenta el centro del municipio.' : 'Sin ubicación.'}
            </p>
        </div>
    );
}

/** Abrir en Google Maps, Buscar con Google y la acción principal (guardar o confirmar). */
export function AccionesUbicacion({ u, geocodificacion, separarEnlace = true }: { u: Ubicacion; geocodificacion: boolean; separarEnlace?: boolean }) {
    const t = u.taller;
    return (
        <>
            <a href={enlaceMaps(t)} target="_blank" rel="noopener noreferrer" className={`btn btn-secondary flex items-center gap-2 ${separarEnlace ? 'mr-auto' : ''}`}>
                <i className="fi fi-rr-arrow-up-right-from-square" aria-hidden="true" />Abrir en Google Maps
            </a>
            {geocodificacion && t.direccion && (
                <Boton variante="secondary" cargando={u.ocupado === 'google'} disabled={!!u.ocupado} onClick={u.buscar}>Buscar con Google</Boton>
            )}
            {u.cambiado
                ? <Boton cargando={u.ocupado === 'guardar'} disabled={!!u.ocupado} onClick={u.guardar}>Guardar ubicación</Boton>
                : (t.estado === 'dudosa' || t.estado === 'por_revisar') && (
                    <Boton cargando={u.ocupado === 'guardar'} disabled={!!u.ocupado} onClick={u.confirmar}>Confirmar ubicación</Boton>
                )}
        </>
    );
}
