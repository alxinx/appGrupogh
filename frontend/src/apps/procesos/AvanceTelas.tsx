import type { Referencia } from './api';

// El avance de cada tela de una prenda (decidido con el dueño el 2026-12-19): una prenda de
// varias telas se corta en una orden de corte por tela, y está completa cuando están todas.
// "Mayatex ✓ 120 · Polilycra en corte · Licra falta cortar". Una ficha nacida de un corte
// avisa que no se sabe si lleva otra tela. Lo usan la tarjeta y la ventana.
export function AvanceTelas({ referencia: r, grande = false }: { referencia: Referencia; grande?: boolean }) {
    const texto = grande ? 'text-sm' : 'text-[13px]';
    return (
        <ul className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${texto}`} aria-label="Avance por tela">
            {r.porTela.map(t => (
                <li key={t.nombre} className="inline-flex items-center gap-1.5 tabular-nums">
                    {t.cortadas > 0
                        ? <><i className="fi fi-rr-check text-emerald-600 leading-none" aria-hidden="true" /><span className="font-semibold text-slate-800">{t.nombre}</span><span className="text-slate-600">{t.cortadas.toLocaleString('es-CO')}</span></>
                        : t.enCorte > 0
                            ? <><i className="fi fi-rr-scissors text-amber-600 leading-none" aria-hidden="true" /><span className="font-semibold text-slate-800">{t.nombre}</span><span className="text-slate-600">en corte</span></>
                            : <><i className="fi fi-rr-hourglass-end text-slate-400 leading-none" aria-hidden="true" /><span className="font-semibold text-slate-800">{t.nombre}</span><span className="text-slate-600">falta cortar</span></>}
                </li>
            ))}
            {r.telasSinConfirmar && (
                <li className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-800">
                    <i className="fi fi-rr-interrogation leading-none" aria-hidden="true" />¿Lleva otra tela?
                </li>
            )}
        </ul>
    );
}
