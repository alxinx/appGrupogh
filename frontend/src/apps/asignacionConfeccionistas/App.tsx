import { useCallback, useEffect, useState } from 'react';
import { mensajeDeError, pedir } from '../../compartido/api';
import { Boton } from '../../compartido/formulario';
import { Muestra, plural } from '../../compartido/formato';
import { pesos } from '../../compartido/numeros';
import { Presencia } from '../../compartido/movimiento';
import type { DatosAsignacion } from './api';
import { VentanaAsignar } from './VentanaAsignar';

// Tarjeta "Confeccionistas" de una orden de producción (decidido con el dueño el 2026-12-20):
// quién tiene qué parte de la orden, a cuánto la prenda, y cuántas faltan por asignar. La
// asignación va por partes y por color y talla; se hace en VentanaAsignar.tsx.

export function App({ idOrden, puedeEditar }: { idOrden: string; puedeEditar: boolean }) {
    const [datos, setDatos] = useState<DatosAsignacion | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [abierta, setAbierta] = useState(false);
    const cargar = useCallback(async () => {
        try {
            setDatos(await pedir<DatosAsignacion & { ok: true }>(`/admin/procesos/ordenes/${idOrden}/confeccionistas/api`));
            setError(null);
        } catch (e) { setError(mensajeDeError(e, 'No se pudieron cargar los confeccionistas.')); }
    }, [idOrden]);
    useEffect(() => { void cargar(); }, [cargar]);

    if (error && !datos) return <p className="text-sm text-rose-700" role="alert">{error} <button type="button" className="underline cursor-pointer" onClick={() => void cargar()}>Reintentar</button></p>;
    if (!datos) return <div className="h-24 rounded-xl bg-slate-100 animate-pulse" aria-hidden="true" />;

    const total = datos.celdas.reduce((s, c) => s + c.cantidad, 0);
    const asignadas = datos.celdas.reduce((s, c) => s + c.asignada, 0);
    const faltan = total - asignadas;
    const costo = datos.asignados.reduce((s, a) => s + (a.valorPrenda ?? 0) * a.prendas, 0);
    const puedeAsignar = puedeEditar && datos.orden.abierta && faltan > 0;
    return (
        <div className="flex flex-col gap-4">
            <div>
                <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm text-slate-600 tabular-nums"><b className="text-slate-900">{asignadas.toLocaleString('es-CO')}</b> de {plural(total, 'prenda asignada', 'prendas asignadas')}</p>
                    {faltan > 0 && datos.orden.abierta && <span className="text-xs font-semibold text-amber-700 tabular-nums">Faltan {faltan.toLocaleString('es-CO')}</span>}
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={asignadas} aria-label="Prendas asignadas">
                    <div className="h-full rounded-full bg-gh-primaryHover transition-[width] duration-300" style={{ width: `${total ? (asignadas / total) * 100 : 0}%` }} />
                </div>
            </div>

            {datos.asignados.length > 0 && (
                <ul className="flex flex-col divide-y divide-slate-100">
                    {datos.asignados.map(a => (
                        <li key={a.idProveedor} className="py-2.5 first:pt-0">
                            <div className="flex items-baseline justify-between gap-3">
                                <span className="text-sm font-semibold text-slate-800 truncate">{a.nombre}</span>
                                <span className="text-sm font-bold text-slate-900 tabular-nums flex-shrink-0">{plural(a.prendas, 'prenda', 'prendas')}</span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-3 text-xs text-slate-500 tabular-nums">
                                <span>{a.valorPrenda == null ? 'Sin valor por prenda' : `${pesos(a.valorPrenda)} la prenda`}</span>
                                {a.valorPrenda != null && <span>{pesos(a.valorPrenda * a.prendas)}</span>}
                            </div>
                            <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                                {a.cantidades.map(c => (
                                    <li key={`${c.color}|${c.talla}`} className="inline-flex items-center gap-1 text-xs text-slate-600 tabular-nums">
                                        <Muestra hex={c.hex} tam="w-3 h-3" />{c.talla} {c.cantidad}
                                    </li>
                                ))}
                            </ul>
                        </li>
                    ))}
                </ul>
            )}
            {datos.asignados.length > 0 && costo > 0 && (
                <p className="flex justify-between text-xs text-slate-500 border-t border-slate-100 pt-2 tabular-nums"><span>Costo de confección</span><b className="text-slate-800">{pesos(costo)}</b></p>
            )}
            {!datos.asignados.length && <p className="text-sm text-slate-500">Todavía no hay confeccionistas en esta orden.</p>}

            {puedeAsignar && (datos.candidatos.length
                ? <Boton icono="fi-rr-users" onClick={() => setAbierta(true)}>Asignar confeccionistas</Boton>
                : <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">No hay proveedores activos con la categoría Confeccionista.</p>)}
            <Presencia valor={abierta}>
                {() => <VentanaAsignar datos={datos} idOrden={idOrden} onCerrar={() => setAbierta(false)} onGuardado={() => { setAbierta(false); void cargar(); }} />}
            </Presencia>
        </div>
    );
}
