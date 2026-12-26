import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mensajeDeError } from '../../compartido/api';
import { Aviso, Boton } from '../../compartido/formulario';
import { plural } from '../../compartido/formato';
import { CabeceraLista, CuerpoLista, DetalleVacio, EsqueletoLista, FilaLista, ListaDetalle, ListaVacia } from '../../compartido/ListaDetalle';
import { Presencia } from '../../compartido/movimiento';
import { Ventana } from '../../compartido/Ventana';
import { completarTallas, pedirFamilias, type FamiliaLista } from './api';
import { PanelFamilia } from './PanelFamilia';

// Fotos por familia (decidido con el dueño el 2026-12-25): se elige la familia, se sueltan
// todas sus fotos y cada una se pone en un color; queda en todas las tallas de ese color. La
// lista abre en lo que falta y, al guardar, sigue con la siguiente. Reglas del servidor en
// helpers/fotosProducto.js.

type Vista = 'fotos' | 'publicar' | 'todas';
const VISTAS: [Vista, string][] = [['fotos', 'Por completar'], ['publicar', 'Listas para publicar'], ['todas', 'Todas']];
const entraEn = (f: FamiliaLista, vista: Vista) => vista === 'todas' || (vista === 'fotos' ? f.pendientes : f.porPublicar) > 0;

function resumenFamilia(f: FamiliaLista, vista: Vista) {
    if (vista === 'publicar' && f.porPublicar) return `${plural(f.porPublicar, 'color listo', 'colores listos')} para publicar`;
    if (f.pendientes) return `${f.colores - f.pendientes} de ${plural(f.colores, 'color', 'colores')} con foto`;
    return `Completa · ${plural(f.colores, 'color', 'colores')}`;
}

const sinTildes = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function App() {
    const [familias, setFamilias] = useState<FamiliaLista[] | null>(null);
    const [completables, setCompletables] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [busqueda, setBusqueda] = useState('');
    const [vista, setVista] = useState<Vista>('fotos');
    const [elegida, setElegida] = useState<string | null>(null);
    const [sinGuardar, setSinGuardar] = useState(false);
    const [destino, setDestino] = useState<{ id: string | null } | null>(null);   // a dónde iba con cambios sin guardar
    const [completando, setCompletando] = useState(false);
    const [version, setVersion] = useState(0);   // recarga la familia abierta tras completar tallas

    // Al abrir una familia, el recuadro entra completo en la pantalla: sus botones van abajo.
    const caja = useRef<HTMLDivElement>(null);
    useEffect(() => { if (elegida) caja.current?.scrollIntoView({ block: 'end' }); }, [elegida]);

    const cargar = useCallback(async () => {
        try {
            const r = await pedirFamilias();
            setFamilias(r.familias);
            setCompletables(r.completables);
            setError(null);
        } catch (e) {
            setError(mensajeDeError(e, 'No se pudieron cargar las familias.'));
        }
    }, []);
    useEffect(() => { void cargar(); }, [cargar]);

    // Cerrar la pestaña con fotos o textos sin guardar los perdería.
    useEffect(() => {
        if (!sinGuardar) return;
        const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener('beforeunload', avisar);
        return () => window.removeEventListener('beforeunload', avisar);
    }, [sinGuardar]);

    const pendientes = useMemo(() => (familias || []).filter(f => f.pendientes > 0), [familias]);
    const visibles = useMemo(() => {
        const q = sinTildes(busqueda.trim());
        // La familia abierta no desaparece de la lista al completarse.
        return (familias || []).filter(f => (entraEn(f, vista) || f.idFamilia === elegida) && (!q || sinTildes(f.nombre).includes(q)));
    }, [familias, busqueda, vista, elegida]);
    const siguiente = useMemo(() => {
        const desde = visibles.findIndex(f => f.idFamilia === elegida);
        return [...visibles.slice(desde + 1), ...visibles.slice(0, Math.max(desde, 0))].find(f => entraEn(f, vista === 'publicar' ? 'publicar' : 'fotos')) ?? null;
    }, [visibles, elegida, vista]);

    const ir = (id: string | null) => {
        if (id === elegida) return;
        if (sinGuardar) setDestino({ id });
        else setElegida(id);
    };
    const salirSinGuardar = () => { setSinGuardar(false); setElegida(destino!.id); setDestino(null); };

    if (error && !familias) {
        return (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800 flex items-center justify-between gap-4" role="alert">
                {error}<Boton variante="secondary" onClick={() => void cargar()}>Reintentar</Boton>
            </div>
        );
    }
    const chip = (activo: boolean) => `h-9 px-3.5 rounded-full border text-[13px] font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 active:scale-[0.97] tabular-nums
        ${activo ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`;
    return (
        <div className="flex flex-col gap-4">
            {completables > 0 && (
                <div className="gh-aparece rounded-2xl border border-sky-200 bg-sky-50 px-5 py-3.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                    <p className="text-sm text-sky-900 text-pretty">
                        <b className="tabular-nums">{plural(completables, 'producto no tiene', 'productos no tienen')} foto</b>, pero otra talla de su mismo color sí la tiene.
                    </p>
                    <Boton variante="secondary" icono="fi-rr-copy-alt" onClick={() => setCompletando(true)}>Completar tallas</Boton>
                </div>
            )}
            <div ref={caja} className="scroll-m-4 h-[calc(100dvh-2rem)] min-h-[560px] max-h-[900px] rounded-2xl border border-slate-200 bg-white overflow-hidden flex text-slate-900">
                <ListaDetalle detalleAbierto={!!elegida}
                    lista={<>
                        <CabeceraLista titulo="Familias" busqueda={busqueda} onBuscar={setBusqueda} placeholder="Buscar familia"
                            resumen={familias && `${plural(pendientes.length, 'familia', 'familias')} con colores sin foto`} />
                        <div role="group" aria-label="Qué familias ver" className="px-5 py-2.5 flex flex-wrap gap-1.5 border-b border-slate-100">
                            {VISTAS.map(([v, texto]) => <button key={v} type="button" aria-pressed={vista === v} onClick={() => setVista(v)} className={chip(vista === v)}>{texto}</button>)}
                        </div>
                        <CuerpoLista>
                            {!familias ? <EsqueletoLista /> : visibles.length ? (
                                <ul className="py-2">
                                    {visibles.map(f => {
                                        return <FilaLista key={f.idFamilia} elegida={f.idFamilia === elegida} onElegir={() => ir(f.idFamilia)}
                                            inicio={f.pendientes
                                                ? <span className="w-10 h-10 flex-shrink-0 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center text-sm font-bold tabular-nums" aria-hidden="true">{f.pendientes}</span>
                                                : <span className="w-10 h-10 flex-shrink-0 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center" aria-hidden="true"><i className="fi fi-rr-check leading-none" /></span>}
                                            titulo={f.nombre}
                                            sub={resumenFamilia(f, vista)} />;
                                    })}
                                </ul>
                            ) : busqueda
                                ? <ListaVacia titulo="Ninguna familia coincide" texto={vista === 'todas' ? 'Revisa cómo está escrita.' : 'Puede estar fuera de este filtro.'}
                                    accion={<Boton variante="secondary" onClick={() => (vista === 'todas' ? setBusqueda('') : setVista('todas'))}>{vista === 'todas' ? 'Borrar la búsqueda' : 'Buscar en todas'}</Boton>} />
                                : vista === 'publicar' ? <ListaVacia titulo="Nada por publicar" texto="Aquí salen las familias con colores que ya tienen foto, precio y categoría y no están en la web." />
                                : <ListaVacia titulo="Todo tiene foto" texto="No queda ninguna familia con colores sin foto." />}
                        </CuerpoLista>
                    </>}
                    detalle={elegida
                        ? <PanelFamilia key={`${elegida}-${version}`} idFamilia={elegida} siguiente={siguiente} onSinGuardar={setSinGuardar}
                            onGuardado={cargar} onVolver={() => ir(null)} onSiguiente={() => { setSinGuardar(false); setElegida(siguiente?.idFamilia ?? null); }} />
                        : <DetalleVacio icono="fi-rr-picture" texto="Elige una familia para subir sus fotos y ponerlas en cada color." />} />
            </div>

            <Presencia valor={destino}>{() => (
                <Ventana titulo="Hay cambios sin guardar" icono="fi-rr-picture" onCerrar={() => setDestino(null)}
                    pie={<><Boton variante="secondary" onClick={() => setDestino(null)}>Volver</Boton><Boton variante="danger" onClick={salirSinGuardar}>Salir sin guardar</Boton></>}>
                    <p className="text-[15px] text-slate-700">Tienes fotos o textos de esta familia sin guardar. Si sales, se pierden.</p>
                </Ventana>
            )}</Presencia>
            <Presencia valor={completando}>{() => (
                <VentanaCompletar cuantos={completables} bloqueo={sinGuardar} onCerrar={() => setCompletando(false)}
                    onHecho={() => { setCompletando(false); setVersion(v => v + 1); void cargar(); }} />
            )}</Presencia>
        </div>
    );
}

function VentanaCompletar({ cuantos, bloqueo, onCerrar, onHecho }: { cuantos: number; bloqueo: boolean; onCerrar: () => void; onHecho: () => void }) {
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const completar = async () => {
        setGuardando(true); setError(null);
        try { await completarTallas(); onHecho(); }
        catch (e) { setError(mensajeDeError(e, 'No se pudieron completar las fotos.')); setGuardando(false); }
    };
    return (
        <Ventana titulo="Completar tallas" icono="fi-rr-copy-alt" bloqueada={guardando} onCerrar={onCerrar}
            pie={<><Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton variante="danger" onClick={() => void completar()} cargando={guardando} textoCargando="Completando…" disabled={bloqueo}>Completar {plural(cuantos, 'producto', 'productos')}</Boton></>}>
            <p className="text-[15px] text-slate-700 text-pretty">
                Cada producto sin foto toma las de otra talla de su misma familia y color. Los que ya tienen foto no cambian.
            </p>
            {bloqueo && <p className="mt-3 text-sm font-semibold text-amber-800">Primero guarda lo que tienes pendiente en la familia abierta.</p>}
            <Aviso>{error}</Aviso>
        </Ventana>
    );
}
