import type { ReactNode } from 'react';
import { decimales, largoMientrasSeEscribe, leerDecimal, mostrar } from '../../compartido/numeros';
import { Muestra } from './formato';

// El largo de un rollo y las capas del trazo que le caben: una sola copia para el detalle de
// la orden de corte (pasar a cortar) y la ventana del rollo listo (AsignarRollo, 2026-12-15).

export const cm = (m: number) => Math.round(m * 100);
export const metros = (m: number) => `${mostrar(m, 2)} m`;

/** Capas del trazo que caben en un largo. Misma cuenta que capasQueCaben del servidor (en cm). */
export const capasQueCaben = (metrosRollo: number, largoTrazoM: number) => (largoTrazoM > 0 ? Math.floor(cm(metrosRollo) / cm(largoTrazoM)) : 0);
/** El largo escrito, en metros, o null si no sirve (mayor a 0, hasta 5.000 m, 2 decimales). */
export const leerLargo = (texto: string) => {
    const t = leerDecimal(texto);
    return t !== null && Number(t) > 0 && Number(t) <= 5000 && decimales(t) <= 2 ? Number(t) : null;
};
export const textoCapas = (capas: number) => (capas === 1 ? 'le cabe 1 capa' : `le caben ${capas} capas`);

/** El largo ya medido de un rollo separado y las capas que le caben. */
export function CapasDelRollo({ metros: m, largoTrazoM }: { metros: number; largoTrazoM: number }) {
    const capas = capasQueCaben(m, largoTrazoM);
    return (
        <p className={`rounded-xl px-3 py-2 text-sm font-semibold tabular-nums ${capas ? 'bg-white text-slate-800' : 'bg-rose-50 text-rose-700'}`}>
            Largo {metros(m)} · {capas ? `${textoCapas(capas)} del trazo` : 'no le cabe ni una capa del trazo'}
        </p>
    );
}

/** El largo de un rollo separado ya listo: mientras se escribe, cuántas capas del trazo le caben. */
export function LargoRollo({ codigo, valor, capas, largoTrazoM, onCambio }: {
    codigo: string; valor: string; capas: number | null; largoTrazoM: number; onCambio: (v: string) => void;
}) {
    const id = `largo-${codigo}`;
    const leido = leerLargo(valor);
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-sm font-bold text-slate-800">Largo del rollo</label>
            <CampoLargo id={id} valor={valor} onCambio={onCambio} />
            <p id={`${id}-capas`} role="status" className={`text-sm font-semibold tabular-nums ${capas === 0 ? 'text-rose-600' : capas ? 'text-emerald-700' : 'text-slate-500'}`}>
                {capas === null || leido === null
                    ? `Trazo de ${metros(largoTrazoM)}: escribe el largo y te digo cuántas capas le caben.`
                    : capas === 0 ? `No le cabe ni una capa: el trazo mide ${metros(largoTrazoM)}.`
                    : `${textoCapas(capas)[0].toUpperCase()}${textoCapas(capas).slice(1)} de ${metros(largoTrazoM)} (sobran ${metros((cm(leido) - capas * cm(largoTrazoM)) / 100)}).`}
            </p>
        </div>
    );
}

/**
 * El campo de una medida en metros, corto y con los números enormes: va en la misma fila que la
 * tarjeta del rollo (largo en AsignarRollo, ancho en CorregirAncho). Recibe el texto tal como se
 * escribe; cada medida lo formatea a su manera (la coma del largo o del ancho).
 */
export function CampoMedidaGrande({ id, valor, onCambio, placeholder = '0,0', autoFocus = false, describe, invalido = false }: {
    id: string; valor: string; onCambio: (texto: string) => void; placeholder?: string; autoFocus?: boolean; describe?: string; invalido?: boolean;
}) {
    return (
        <span className="relative block w-44">
            <input id={id} type="text" inputMode="decimal" autoComplete="off" placeholder={placeholder} value={valor} autoFocus={autoFocus}
                onChange={(e) => onCambio(e.target.value)} aria-describedby={describe} aria-invalid={invalido}
                className={`field-text w-full h-16 pl-3 pr-11 text-right text-[34px] leading-none font-black tracking-[-0.02em] tabular-nums placeholder:text-slate-300 ${invalido ? 'field-text-error' : ''}`} />
            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-lg font-semibold text-slate-500" aria-hidden="true">m</span>
        </span>
    );
}

/** La medida ya guardada, en el mismo tamaño que el campo (para cuando no se puede escribir). */
export const MedidaGrande = ({ children }: { children: ReactNode }) => (
    <p className="h-16 flex items-center text-[34px] leading-none font-black tracking-[-0.02em] tabular-nums text-slate-900">{children}</p>
);

/**
 * La tarjeta del rollo con su medida en la misma fila: color, código y chip de estado, sus datos
 * debajo y, a la derecha, el campo (rótulo + campo + ayuda). Una sola pieza para las ventanas
 * "largo y corte" y "corregir ancho".
 */
export function TarjetaRolloConMedida({ codigo, colorHex, tono = 'listo', estado, datos, rotulo, rotuloPara, campo, ayuda, ayudaId, ayudaError = false }: {
    codigo: string; colorHex: string | null; estado: ReactNode; datos: ReactNode;
    /** Verde si el rollo ya está listo para cortar; ámbar si todavía reposa. */
    tono?: 'listo' | 'reposo';
    rotulo: string; rotuloPara: string; campo: ReactNode; ayuda: ReactNode; ayudaId: string; ayudaError?: boolean;
}) {
    return (
        <div className={`flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border px-5 py-4 ${tono === 'reposo' ? 'border-amber-200 bg-amber-50/70' : 'border-emerald-200 bg-emerald-50/70'}`}>
            <Muestra hex={colorHex} tam="w-12 h-12" />
            <span className="min-w-0 flex-1 basis-40">
                <span className="flex items-center gap-2.5">
                    <span className="font-mono text-3xl font-black text-slate-900 leading-tight">{codigo}</span>
                    {estado}
                </span>
                <span className="block text-[13px] text-slate-600 tabular-nums">{datos}</span>
            </span>
            <div className="flex flex-col items-end gap-1 ml-auto">
                <label htmlFor={rotuloPara} className="text-xs font-bold uppercase tracking-wide text-slate-500">{rotulo}</label>
                {campo}
                <p id={ayudaId} className={`text-xs tabular-nums ${ayudaError ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>{ayuda}</p>
            </div>
        </div>
    );
}

/** El campo del largo en metros: la coma va sola (largoMientrasSeEscribe). */
export function CampoLargo({ id, valor, onCambio, autoFocus = false, grande = false, describe }: {
    id: string; valor: string; onCambio: (v: string) => void; autoFocus?: boolean; grande?: boolean; describe?: string;
}) {
    if (grande) return <CampoMedidaGrande id={id} valor={valor} autoFocus={autoFocus} describe={describe ?? `${id}-capas`} onCambio={(t) => onCambio(largoMientrasSeEscribe(t))} />;
    return (
        <span className="relative">
            <input id={id} type="text" inputMode="decimal" autoComplete="off" placeholder="Ej. 69,3" value={valor} autoFocus={autoFocus}
                onChange={(e) => onCambio(largoMientrasSeEscribe(e.target.value))} aria-describedby={describe ?? `${id}-capas`}
                className="field-text w-full h-12 pr-10 text-lg font-bold tabular-nums" />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500" aria-hidden="true">m</span>
        </span>
    );
}
