import { useMemo, useState } from 'react';
import { getDistance } from 'geolib';
import { mensajeDeError, pedir } from '../../compartido/api';
import { Aviso, Boton } from '../../compartido/formulario';
import { Muestra, plural } from '../../compartido/formato';
import { leerPesos, pesos, pesosMientrasSeEscribe } from '../../compartido/numeros';
import { Ventana } from '../../compartido/Ventana';
import { claveCelda, type Candidato, type Celda, type DatosAsignacion } from './api';

// Ventana "Asignar confeccionistas" (decidido con el dueño el 2026-12-20):
//  · Lista de talleres con buscador por nombre y filtros de ciudad y calificación.
//  · Al elegir el primero, la lista se reacomoda: más cerca de ese taller, mejor calificación
//    y sin trabajos asignados, en ese orden. Antes de elegir: calificación y carga.
//  · Cada elegido lleva prendas por color y talla y un valor por prenda (arranca con el de la
//    ficha). Nunca más de lo que queda: lo que lleva uno se descuenta del tope de los demás.
// El servidor revalida todo (helpers/asignacionConfeccionistas.js).

type Eleccion = { valor: string; cantidades: Record<string, string> };
const FILTROS_CALIFICACION = [
    { clave: 'todas', texto: 'Todas' }, { clave: '4', texto: '4★ o más' }, { clave: '3', texto: '3★ o más' }, { clave: 'sin', texto: 'Sin calificar' }
] as const;
type FiltroCalificacion = (typeof FILTROS_CALIFICACION)[number]['clave'];
const entero = (t: string) => { const n = Number(t.replace(/\D/g, '')); return Number.isFinite(n) ? n : 0; };
const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function VentanaAsignar({ datos, idOrden, onCerrar, onGuardado }: {
    datos: DatosAsignacion; idOrden: string; onCerrar: () => void; onGuardado: () => void;
}) {
    const { celdas, candidatos, asignados, orden } = datos;
    const valorPrevio = useMemo(() => new Map(asignados.filter(a => a.valorPrenda != null).map(a => [a.idProveedor, a.valorPrenda as number])), [asignados]);
    const [orden_, setOrden] = useState<string[]>([]);              // ids en el orden en que se eligieron
    const [elecciones, setElecciones] = useState<Record<string, Eleccion>>({});
    const [busqueda, setBusqueda] = useState('');
    const [ciudad, setCiudad] = useState('');
    const [calificacion, setCalificacion] = useState<FiltroCalificacion>('todas');
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const porId = useMemo(() => new Map(candidatos.map(c => [c.idProveedor, c])), [candidatos]);
    const ciudades = useMemo(() => [...new Set(candidatos.map(c => c.ciudad).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [candidatos]);
    const primero = orden_.length ? porId.get(orden_[0]) : undefined;

    // Cuánto lleva cada celda entre TODOS los elegidos (para el tope de cada uno).
    const usado = (clave: string, salvo?: string) =>
        orden_.reduce((s, id) => (id === salvo ? s : s + entero(elecciones[id]?.cantidades[clave] || '')), 0);
    const tope = (c: Celda, id: string) => Math.max(0, c.disponible - usado(claveCelda(c), id));

    const distancia = (c: Candidato) => (primero && primero.latitud != null && c.latitud != null && c.longitud != null && primero.longitud != null
        ? getDistance({ latitude: primero.latitud, longitude: primero.longitud }, { latitude: c.latitud, longitude: c.longitud }) : null);
    const lista = useMemo(() => {
        const q = sinTildes(busqueda.trim());
        const filtrados = candidatos.filter(c => !orden_.includes(c.idProveedor)
            && (!q || sinTildes(c.nombre).includes(q))
            && (!ciudad || c.ciudad === ciudad)
            && (calificacion === 'todas' || (calificacion === 'sin' ? !c.calificacion : (c.calificacion?.puntaje ?? -1) >= Number(calificacion))));
        const puntaje = (c: Candidato) => c.calificacion?.puntaje ?? -1;
        return filtrados.map(c => ({ c, metros: distancia(c) })).sort((a, b) =>
            (primero ? (a.metros ?? Infinity) - (b.metros ?? Infinity) : 0)
            || puntaje(b.c) - puntaje(a.c)
            || a.c.trabajosActivos - b.c.trabajosActivos
            || a.c.nombre.localeCompare(b.c.nombre, 'es'));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [candidatos, busqueda, ciudad, calificacion, orden_, primero]);

    const elegir = (c: Candidato) => {
        setOrden(o => [...o, c.idProveedor]);
        const previo = valorPrevio.get(c.idProveedor) ?? orden.valorFicha;
        setElecciones(e => ({ ...e, [c.idProveedor]: { valor: previo ? pesosMientrasSeEscribe(String(previo)) : '', cantidades: {} } }));
        setError(null);
    };
    const quitar = (id: string) => { setOrden(o => o.filter(x => x !== id)); setElecciones(e => { const n = { ...e }; delete n[id]; return n; }); };
    const cambiar = (id: string, cambio: Partial<Eleccion>) => setElecciones(e => ({ ...e, [id]: { ...e[id], ...cambio } }));
    const ponerCantidad = (id: string, c: Celda, texto: string) => {
        const max = tope(c, id);
        const n = Math.min(entero(texto), max);
        cambiar(id, { cantidades: { ...elecciones[id].cantidades, [claveCelda(c)]: texto.trim() === '' ? '' : String(n) } });
    };
    const llenarTodo = (id: string) => {
        const cantidades: Record<string, string> = {};
        for (const c of celdas) { const m = tope(c, id); if (m) cantidades[claveCelda(c)] = String(m); }
        cambiar(id, { cantidades: { ...elecciones[id].cantidades, ...cantidades } });
    };
    const prendasDe = (id: string) => Object.values(elecciones[id]?.cantidades || {}).reduce((s, t) => s + entero(t), 0);

    const disponibles = celdas.reduce((s, c) => s + c.disponible, 0);
    const repartidas = orden_.reduce((s, id) => s + prendasDe(id), 0);
    const costo = orden_.reduce((s, id) => s + (leerPesos(elecciones[id].valor) ?? 0) * prendasDe(id), 0);
    const faltaAlgo = orden_.find(id => !prendasDe(id) || leerPesos(elecciones[id].valor) == null);

    const guardar = async () => {
        if (!orden_.length) return;
        if (faltaAlgo) { setError(`A ${porId.get(faltaAlgo)?.nombre} le falta ${prendasDe(faltaAlgo) ? 'el valor por prenda' : 'alguna prenda'}.`); return; }
        setGuardando(true); setError(null);
        try {
            await pedir(`/admin/procesos/ordenes/${idOrden}/confeccionistas`, { metodo: 'POST', cuerpo: { talleres: orden_.map(id => ({
                idProveedor: id, valorPrenda: leerPesos(elecciones[id].valor),
                cantidades: celdas.map(c => ({ idAtributoColor: c.idAtributoColor, talla: c.talla, cantidad: entero(elecciones[id].cantidades[claveCelda(c)] || '') }))
            })) } });
            onGuardado();
        } catch (e) { setError(mensajeDeError(e, 'No se pudo guardar la asignación.')); setGuardando(false); }
    };

    const chip = (activo: boolean) => `inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-150 active:scale-[0.97]
        ${activo ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`;
    return (
        <Ventana titulo="Asignar confeccionistas" icono="fi-rr-users" amplia bloqueada={guardando} onCerrar={onCerrar}
            subtitulo={`${orden.numero} · ${orden.referencia} · quedan ${plural(disponibles, 'prenda', 'prendas')} por asignar`}
            pie={<>
                <p className="mr-auto text-sm text-slate-600 tabular-nums">
                    {orden_.length ? <>Asignas <b className="text-slate-900">{repartidas.toLocaleString('es-CO')}</b> de {disponibles.toLocaleString('es-CO')}{costo > 0 && <> · {pesos(costo)}</>}</> : 'Elige uno o varios confeccionistas.'}
                </p>
                <Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton>
                <Boton onClick={() => void guardar()} cargando={guardando} disabled={!orden_.length}>
                    {orden_.length > 1 ? `Asignar a ${orden_.length} confeccionistas` : 'Asignar'}
                </Boton>
            </>}>
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(320px,2fr)_3fr] bg-white">
                {/* Talleres para elegir */}
                <section className="min-h-0 flex flex-col border-r border-slate-100" aria-label="Confeccionistas">
                    <div className="px-5 pt-4 pb-3 flex flex-col gap-2.5 border-b border-slate-100">
                        <input type="search" value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar por nombre" aria-label="Buscar confeccionista por nombre"
                            className="w-full h-10 rounded-xl bg-slate-100 border border-transparent px-3 text-sm outline-none focus:bg-white focus:border-gh-primary focus:ring-4 focus:ring-gh-primary/20" />
                        <div className="flex flex-wrap items-center gap-1.5">
                            <select value={ciudad} onChange={e => setCiudad(e.target.value)} aria-label="Ciudad" data-nativo
                                className="h-8 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 cursor-pointer">
                                <option value="">Todas las ciudades</option>
                                {ciudades.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                            {FILTROS_CALIFICACION.map(f => (
                                <button key={f.clave} type="button" aria-pressed={calificacion === f.clave} onClick={() => setCalificacion(f.clave)} className={chip(calificacion === f.clave)}>{f.texto}</button>
                            ))}
                        </div>
                        <p className="text-xs text-slate-500">{primero
                            ? <>Ordenados por cercanía a <b className="text-slate-700">{primero.nombre}</b>, luego calificación y trabajos.</>
                            : 'Ordenados por calificación y trabajos. Al elegir el primero, se ordenan por cercanía a él.'}</p>
                    </div>
                    <ul className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 py-2">
                        {lista.map(({ c, metros }) => (
                            <li key={c.idProveedor}>
                                <button type="button" onClick={() => elegir(c)}
                                    className="w-full text-left rounded-xl px-3 py-2.5 flex items-center gap-3 cursor-pointer transition-[background-color,transform] duration-150 hover:bg-slate-50 active:scale-[0.985]">
                                    <span className="w-8 h-8 rounded-full border-2 border-slate-200 flex items-center justify-center flex-shrink-0 text-slate-400"><i className="fi fi-rr-plus-small leading-none" aria-hidden="true" /></span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-sm font-semibold text-slate-900 truncate">{c.nombre}</span>
                                        <span className="block text-xs text-slate-500 truncate tabular-nums">
                                            {[c.ciudad || 'Sin ciudad', c.calificacion ? `★ ${c.calificacion.texto}` : 'Sin calificar', c.trabajosActivos ? plural(c.trabajosActivos, 'trabajo', 'trabajos') : 'Sin trabajos'].join(' · ')}
                                        </span>
                                    </span>
                                    {metros != null && <span className="flex-shrink-0 text-xs font-semibold text-slate-700 tabular-nums">{(metros / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} km{c.aproximada ? ' aprox.' : ''}</span>}
                                </button>
                            </li>
                        ))}
                        {!lista.length && <li className="px-4 py-8 text-center text-sm text-slate-500">Ningún confeccionista coincide con los filtros.</li>}
                    </ul>
                </section>

                {/* Elegidos con su reparto */}
                <section className="min-h-0 overflow-y-auto overscroll-contain px-6 py-5 flex flex-col gap-4 bg-slate-50" aria-label="Elegidos">
                    {error && <Aviso>{error}</Aviso>}
                    {!orden_.length && (
                        <div className="m-auto text-center text-slate-500 max-w-[36ch]">
                            <i className="fi fi-rr-users text-3xl text-slate-300" aria-hidden="true" />
                            <p className="mt-2 text-sm text-pretty">Toca un confeccionista de la lista para darle prendas. Puedes asignar parte hoy y el resto después.</p>
                        </div>
                    )}
                    {orden_.map((id, i) => {
                        const c = porId.get(id)!;
                        const e = elecciones[id];
                        const bloqueado = valorPrevio.has(id);
                        const prendas = prendasDe(id);
                        const valor = leerPesos(e.valor);
                        return (
                            <article key={id} className="gh-aparece rounded-2xl border border-slate-200 bg-white">
                                <header className="flex items-center gap-3 px-4 py-3 border-b border-slate-100">
                                    <span className="w-7 h-7 rounded-full bg-gh-primarySoft text-gh-primaryHover text-xs font-bold flex items-center justify-center flex-shrink-0 tabular-nums">{i + 1}</span>
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-[15px] font-semibold text-slate-900 truncate">{c.nombre}</h3>
                                        <p className="text-xs text-slate-500 truncate">{[c.ciudad, c.direccion].filter(Boolean).join(' · ')}</p>
                                    </div>
                                    <button type="button" onClick={() => quitar(id)} aria-label={`Quitar a ${c.nombre}`} disabled={guardando}
                                        className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"><i className="fi fi-rr-cross-small leading-none" aria-hidden="true" /></button>
                                </header>
                                <div className="px-4 py-3 grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-x-6 gap-y-3 items-start">
                                    <table className="w-full text-sm">
                                        <thead><tr className="text-left text-xs text-slate-500"><th className="font-semibold pb-1">Color</th><th className="font-semibold pb-1">Talla</th><th className="font-semibold pb-1 text-right">Prendas</th></tr></thead>
                                        <tbody>
                                            {celdas.map(celda => {
                                                const clave = claveCelda(celda);
                                                const max = tope(celda, id);
                                                const valorCelda = e.cantidades[clave] ?? '';
                                                const agotada = !max && !entero(valorCelda);
                                                return (
                                                    <tr key={clave} className={`border-t border-slate-100 ${agotada ? 'text-slate-400' : ''}`}>
                                                        <td className="py-1.5 pr-3"><span className="inline-flex items-center gap-1.5"><Muestra hex={celda.hex} tam="w-3.5 h-3.5" />{celda.color}</span></td>
                                                        <td className="py-1.5 pr-3">{celda.talla}</td>
                                                        <td className="py-1.5 text-right">
                                                            <span className="inline-flex items-center gap-2">
                                                                <span className="text-xs text-slate-500 tabular-nums">de {max.toLocaleString("es-CO")}</span>
                                                                <input inputMode="numeric" value={valorCelda} disabled={agotada || guardando} placeholder="0"
                                                                    onChange={ev => ponerCantidad(id, celda, ev.target.value)} aria-label={`${celda.color} talla ${celda.talla} para ${c.nombre}`}
                                                                    className="field-text !h-9 !py-1 !px-2 w-20 text-right tabular-nums font-semibold" />
                                                            </span>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                    <div className="flex flex-col gap-2 sm:w-48">
                                        <label className="block">
                                            <span className="label">Valor por prenda</span>
                                            <input inputMode="numeric" value={e.valor ? `$${e.valor}` : ''} disabled={bloqueado || guardando} placeholder="$0"
                                                onChange={ev => cambiar(id, { valor: pesosMientrasSeEscribe(ev.target.value) })}
                                                className="field-text text-right tabular-nums font-semibold" />
                                        </label>
                                        <p className="text-xs text-slate-500">{bloqueado ? 'Ya tiene prendas de esta orden a este valor.' : orden.valorFicha ? `Ficha: ${pesos(orden.valorFicha)}` : 'La ficha no tiene precio de confección.'}</p>
                                        <Boton variante="secondary" onClick={() => llenarTodo(id)} disabled={guardando}>Todo lo que queda</Boton>
                                        <p className="text-sm text-slate-700 tabular-nums"><b>{plural(prendas, 'prenda', 'prendas')}</b>{valor && prendas ? <> · {pesos(valor * prendas)}</> : null}</p>
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </section>
            </div>
        </Ventana>
    );
}
