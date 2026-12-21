import { useCallback, useEffect, useMemo, useState } from 'react';
import { mensajeDeError, pedir } from '../../compartido/api';
import { Boton } from '../../compartido/formulario';
import { plural } from '../../compartido/formato';
import { Bloque, CabeceraDetalle, CabeceraLista, CuerpoLista, Detalle, DetalleVacio, EsqueletoLista, FilaLista, ListaDetalle, ListaVacia } from '../../compartido/ListaDetalle';
import {
    AccionesUbicacion, CuerpoUbicacion, ESTADO_UBICACION, ESTADOS_UBICACION, EstadoUbicacionChip, useUbicacion,
    type EstadoUbicacion as Estado, type TallerUbicacion as Taller
} from '../../compartido/ubicacion/UbicacionTaller';

// Confeccionistas → Ubicación de talleres (decidido con el dueño el 2026-12-20): las
// coordenadas de cada taller ordenan a los confeccionistas por cercanía al asignar una orden
// de confección. Google ubica la dirección (seed/geocodificarConfeccionistas.js) y acá alguien
// la confirma o mueve el pin. Primero lo dudoso, después lo que falta ubicar.

const ESTADOS = ESTADOS_UBICACION;

export function App({ claveMapa }: { claveMapa: string }) {
    const [talleres, setTalleres] = useState<Taller[] | null>(null);
    const [geocodificacion, setGeocodificacion] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [filtro, setFiltro] = useState<Estado | null>(null);
    const [busqueda, setBusqueda] = useState('');
    const [elegido, setElegido] = useState<string | null>(null);
    const [abierto, setAbierto] = useState(false);

    const cargar = useCallback(async () => {
        try {
            const r = await pedir<{ ok: true; talleres: Taller[]; geocodificacion: boolean }>('/admin/confeccionistas/ubicacion/api');
            setTalleres(r.talleres);
            setGeocodificacion(r.geocodificacion);
            setError(null);
        } catch (e) { setError(mensajeDeError(e, 'No se pudieron cargar los talleres.')); }
    }, []);
    useEffect(() => { void cargar(); }, [cargar]);

    const cuenta = useMemo(() => {
        const c = { dudosa: 0, sin_ubicar: 0, por_revisar: 0, revisada: 0 } as Record<Estado, number>;
        for (const t of talleres || []) c[t.estado]++;
        return c;
    }, [talleres]);
    const visibles = useMemo(() => {
        const q = busqueda.trim().toLowerCase();
        return (talleres || []).filter(t => (!filtro || t.estado === filtro)
            && (!q || [t.nombre, t.direccion, t.municipio].some(x => x.toLowerCase().includes(q))));
    }, [talleres, filtro, busqueda]);
    const grupos = ESTADOS.map(e => ({ ...e, talleres: visibles.filter(t => t.estado === e.clave) })).filter(g => g.talleres.length);
    const taller = (talleres || []).find(t => t.idProveedor === elegido) || null;

    // Lo primero por atender queda elegido al cargar.
    useEffect(() => {
        if (talleres?.length && !elegido) setElegido(grupos[0]?.talleres[0]?.idProveedor ?? null);
    }, [talleres, elegido, grupos]);

    const reemplazar = (t: Taller) => setTalleres(lista => lista && lista.map(x => (x.idProveedor === t.idProveedor ? t : x)));
    const listos = cuenta.revisada;

    if (error && !talleres) {
        return <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800 flex items-center justify-between gap-4" role="alert">{error}<Boton variante="secondary" onClick={() => void cargar()}>Reintentar</Boton></div>;
    }
    const chip = (activo: boolean) => `inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 active:scale-[0.97]
        ${activo ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`;
    return (
        <div className="rounded-2xl bg-white overflow-hidden flex h-[calc(100vh-15rem)] min-h-[600px]">
            <ListaDetalle detalleAbierto={abierto}
                lista={<>
                    <CabeceraLista titulo="Talleres" busqueda={busqueda} onBuscar={setBusqueda} placeholder="Buscar taller, dirección o municipio"
                        resumen={talleres ? `${listos} de ${plural(talleres.length, 'taller', 'talleres')} con ubicación revisada` : 'Cargando…'} />
                    <div role="group" aria-label="Filtrar por estado" className="px-5 py-2.5 flex flex-wrap gap-1.5 border-b border-slate-100">
                        <button type="button" aria-pressed={!filtro} onClick={() => setFiltro(null)} className={chip(!filtro)}>Todos</button>
                        {ESTADOS.filter(e => cuenta[e.clave]).map(e => (
                            <button key={e.clave} type="button" aria-pressed={filtro === e.clave} onClick={() => setFiltro(filtro === e.clave ? null : e.clave)} className={chip(filtro === e.clave)}>
                                <span className={`w-2 h-2 rounded-full ${e.punto}`} aria-hidden="true" />{e.titulo}
                                <span className={`tabular-nums ${filtro === e.clave ? 'text-white/80' : 'text-slate-400'}`}>{cuenta[e.clave]}</span>
                            </button>
                        ))}
                    </div>
                    <CuerpoLista>
                        {!talleres ? <EsqueletoLista /> : !visibles.length
                            ? <ListaVacia titulo="Nada coincide" texto="Prueba con otro nombre, dirección o estado." />
                            : grupos.map(g => (
                                <section key={g.clave} aria-label={g.titulo}>
                                    <h2 className="sticky top-0 z-10 px-5 pt-4 pb-1.5 text-xs font-semibold text-slate-500 bg-white/90 backdrop-blur-sm flex items-center gap-1.5">
                                        <span className={`w-2 h-2 rounded-full ${g.punto}`} aria-hidden="true" />{g.titulo} · {g.talleres.length}
                                    </h2>
                                    <ul className="pb-1">
                                        {g.talleres.map(t => (
                                            <FilaLista key={t.idProveedor} elegida={t.idProveedor === elegido}
                                                onElegir={() => { setElegido(t.idProveedor); setAbierto(true); }}
                                                inicio={<i className={`fi fi-rr-marker text-lg leading-none ${t.estado === 'revisada' ? 'text-emerald-600' : 'text-slate-400'}`} aria-hidden="true" />}
                                                titulo={t.nombre} sub={[t.direccion || 'Sin dirección', t.municipio].filter(Boolean).join(' · ')} />
                                        ))}
                                    </ul>
                                </section>
                            ))}
                    </CuerpoLista>
                </>}
                detalle={taller
                    ? <DetalleTaller key={taller.idProveedor} taller={taller} claveMapa={claveMapa} geocodificacion={geocodificacion}
                        onVolver={() => setAbierto(false)} onGuardado={reemplazar} />
                    : <DetalleVacio icono="fi-rr-marker" texto={talleres ? 'Elige un taller para ver y corregir su ubicación.' : 'Cargando talleres…'} />}
            />
        </div>
    );
}

function DetalleTaller({ taller: t, claveMapa, geocodificacion, onVolver, onGuardado }: {
    taller: Taller; claveMapa: string; geocodificacion: boolean; onVolver: () => void; onGuardado: (t: Taller) => void;
}) {
    const u = useUbicacion(t, `/admin/confeccionistas/ubicacion/api/${t.idProveedor}`, onGuardado);
    return (
        <Detalle clave={t.idProveedor} onVolver={onVolver} volverTexto="Talleres"
            cabecera={<CabeceraDetalle
                inicio={<span className="w-12 h-12 rounded-full bg-gh-primarySoft text-gh-primaryHover flex items-center justify-center flex-shrink-0"><i className="fi fi-rr-marker text-xl leading-none" aria-hidden="true" /></span>}
                titulo={t.nombre}
                contexto={[t.direccion || 'Sin dirección', t.municipio, t.departamento].filter(Boolean).join(' · ')}
                estado={<EstadoUbicacionChip estado={t.estado} />} />}
            pie={<AccionesUbicacion u={u} geocodificacion={geocodificacion} />}>
            <Bloque titulo="Ubicación" lado={<span className="text-xs text-slate-500">{ESTADO_UBICACION[t.estado].texto}</span>}>
                <CuerpoUbicacion u={u} claveMapa={claveMapa} />
            </Bloque>
        </Detalle>
    );
}
