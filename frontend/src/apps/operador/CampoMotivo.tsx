import { MOTIVO_MAX } from './api';

// El motivo de una acción del cortador: motivos rápidos + texto libre (de MOTIVO_MIN a
// MOTIVO_MAX, la misma regla del servidor, leerMotivoRollo). Una sola copia para finalizar o
// devolver rollos (AccionRollos) y las piezas que faltaron de un rollo (PiezasRollo).
export function CampoMotivo({ id, etiqueta = 'Motivo', motivos, valor, onCambio, placeholder, error }: {
    id: string; etiqueta?: string; motivos: readonly string[]; valor: string; onCambio: (v: string) => void; placeholder: string; error: boolean;
}) {
    return (
        <div>
            <label htmlFor={id} className="label">{etiqueta}</label>
            <div className="flex flex-wrap gap-2 mb-2">
                {motivos.map(m => (
                    <button key={m} type="button" onClick={() => onCambio(m)}
                        className={`rounded-full border px-3 py-1 text-sm font-semibold cursor-pointer ${valor === m ? 'border-gh-primary bg-gh-primarySoft text-gh-primaryHover' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                        {m}
                    </button>
                ))}
            </div>
            <textarea id={id} value={valor} onChange={(e) => onCambio(e.target.value.slice(0, MOTIVO_MAX))} rows={2}
                placeholder={placeholder} aria-invalid={error}
                className={`field-text !h-auto py-2 ${error ? 'field-text-error' : ''}`} />
            <p className="text-xs text-slate-400 text-right tabular-nums mt-1">{valor.trim().length}/{MOTIVO_MAX}</p>
        </div>
    );
}
