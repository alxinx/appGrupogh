import { Boton } from '../../compartido/formulario';
import { Estado, Muestra, cuando, haceDias, plural } from '../../compartido/formato';
import { Ventana } from '../../compartido/Ventana';
import type { ColorCorte, Corte, Lote, PiezaLote, Referencia } from './api';
import { Miniatura } from './Miniatura';

// El detalle de una referencia: cada orden de corte con sus colores, y cada color con sus
// lotes (la unidad que viaja al taller: un paquete nunca mezcla lotes), prendas por talla y
// de qué rollos salieron.

export function VentanaReferencia({ referencia: r, cortada, ahora, onCerrar }: {
    referencia: Referencia; cortada: boolean; ahora: number; onCerrar: () => void;
}) {
    const subtitulo = cortada
        ? `${plural(r.prendas, 'prenda cortada', 'prendas cortadas')}${r.desde ? ` · lista ${haceDias(r.desde, ahora)}` : ''}`
        : `${plural(r.prendas, 'prenda', 'prendas')} en corte`;
    return (
        <Ventana titulo={r.nombre} subtitulo={subtitulo} icono={cortada ? 'fi-rr-check-circle' : 'fi-rr-scissors'} onCerrar={onCerrar}
            pie={<Boton variante="secondary" onClick={onCerrar}>Cerrar</Boton>}>
            <div className="flex flex-col gap-7">
                <div className="flex items-center gap-4">
                    <Miniatura imagen={r.imagen} tam="w-16 h-16" />
                    {/* El mismo resumen que la tarjeta: prendas por color, no otra fila de cifras. */}
                    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0" aria-label="Prendas por color">
                        {r.colores.map(c => (
                            <li key={`${c.color}|${c.hex}`} className="inline-flex items-center gap-1.5 text-sm text-slate-700 tabular-nums">
                                <Muestra hex={c.hex} tam="w-4 h-4" />
                                <span className="font-medium">{c.color}</span>
                                <span className="font-bold text-slate-900">{c.prendas.toLocaleString('es-CO')}</span>
                            </li>
                        ))}
                    </ul>
                </div>
                {r.cortes.map(c => <BloqueCorte key={c.numero} corte={c} cortada={cortada} ahora={ahora} />)}
            </div>
        </Ventana>
    );
}

function BloqueCorte({ corte: c, cortada, ahora }: { corte: Corte; cortada: boolean; ahora: number }) {
    const estado = cortada && c.cortadaEn
        ? <Estado tono="listo" icono="fi-rr-check">Cortada · {cuando(c.cortadaEn, ahora)}</Estado>
        : <Estado tono="reposo" icono="fi-rr-scissors">Por cortar{c.fechaRequerida ? ` · para el ${new Date(`${c.fechaRequerida}T12:00:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}` : ''}</Estado>;
    return (
        <section aria-label={`Orden de corte ${c.numero}`} className="flex flex-col gap-3">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h3 className="font-mono text-[17px] font-black text-slate-900 tracking-[-0.02em]">{c.numero}</h3>
                <span className="text-sm text-slate-500">{c.tela}</span>
                {estado}
                <span className="ml-auto flex items-center gap-3">
                    <span className="text-sm font-bold text-slate-900 tabular-nums">{plural(c.prendas, 'prenda', 'prendas')}</span>
                    <a href={`/admin/procesos/cortes/${c.idOrdenCorte}`}
                        className="inline-flex items-center gap-1 text-sm font-semibold text-gh-primaryHover hover:underline underline-offset-4 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gh-primary">
                        Ver orden<i className="fi fi-rr-angle-small-right leading-none" aria-hidden="true" />
                    </a>
                </span>
            </header>
            {!cortada && <p className="text-xs text-slate-500">Cifras del trazo: las piezas se anotan al cortar.</p>}
            {cortada && !c.registrado && (
                <p className="text-xs text-slate-500">Cortado en el portal. Falta registrar el corte en el panel: ahí sale la tela del inventario y nace la orden de producción.</p>
            )}
            {c.faltanPiezas && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
                    Este trazo no trae todas las piezas de la prenda: salen piezas sueltas que esperan otro corte, no prendas completas.
                </p>
            )}
            <ul className="flex flex-col gap-2.5">
                {c.colores.map(color => <FilaColor key={`${color.color}|${color.hex}`} color={color} cortada={cortada} />)}
            </ul>
        </section>
    );
}

function FilaColor({ color, cortada }: { color: ColorCorte; cortada: boolean }) {
    return (
        <li className="rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center gap-3 px-4 pt-3.5 pb-2.5">
                <Muestra hex={color.hex} tam="w-6 h-6" />
                <p className="flex-1 min-w-0 text-[15px] font-semibold text-slate-900 truncate">{color.color}</p>
                <p className="text-[15px] font-extrabold text-slate-900 tabular-nums">{plural(color.prendas, 'prenda', 'prendas')}</p>
            </div>
            <ul className="border-t border-slate-100 divide-y divide-slate-100">
                {color.lotes.map(l => <FilaLote key={l.lote} lote={l} cortada={cortada} unico={color.lotes.length === 1} />)}
            </ul>
        </li>
    );
}

function FilaLote({ lote: l, cortada, unico }: { lote: Lote; cortada: boolean; unico: boolean }) {
    const todos = l.anotados === l.rollos.length;
    // De dónde sale la cifra: las piezas que anotó el cortador o la cuenta del trazo.
    const origen = l.anotados === 0
        ? 'Cuenta del trazo: piezas sin anotar'
        : todos
            ? `Piezas anotadas${l.anotadoPor.length ? ` por ${l.anotadoPor.join(', ')}` : ''}`
            : `Piezas anotadas en ${l.anotados} de ${l.rollos.length} rollos; el resto, cuenta del trazo`;
    return (
        <li className="px-4 py-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-[13px] font-bold text-slate-800">{l.lote}</span>
                <span className="text-[13px] text-slate-500 tabular-nums">
                    {l.rollos.join(', ')} · {plural(l.capas, 'capa', 'capas')}
                </span>
                {/* Con un solo lote, sus prendas son las del color: ya están arriba. */}
                {!unico && <span className="ml-auto text-[13px] font-bold text-slate-900 tabular-nums">{plural(l.prendas, 'prenda', 'prendas')}</span>}
            </div>
            {l.tallas.length > 0 && (
                <ul className="flex flex-wrap items-center gap-1.5" aria-label="Prendas por talla">
                    <li className="w-14 text-xs font-semibold text-slate-500">Prendas</li>
                    {l.tallas.map(t => (
                        <li key={t.talla} className="inline-flex items-baseline gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-[13px] tabular-nums">
                            <span className="font-semibold text-slate-500">{t.talla}</span>
                            <span className="font-bold text-slate-900">{t.prendas.toLocaleString('es-CO')}</span>
                        </li>
                    ))}
                </ul>
            )}
            {l.piezas.length > 0 && <ListaPiezas piezas={l.piezas} />}
            {/* En un corte por cortar la cifra es siempre la del trazo: se dice una vez arriba. */}
            {cortada && <p className={`text-xs ${todos ? 'text-slate-500' : 'text-amber-700'}`}>{origen}</p>}
        </li>
    );
}

// Las piezas que trae el lote (las que el cortador anotó, o las del trazo). La talla solo se
// dice si el lote trae más de una: con una sola ya está en las prendas de arriba.
function ListaPiezas({ piezas }: { piezas: PiezaLote[] }) {
    const variasTallas = new Set(piezas.map(p => p.talla)).size > 1;
    return (
        <ul className="flex flex-wrap items-baseline gap-x-3 gap-y-1" aria-label="Piezas">
            <li className="w-14 text-xs font-semibold text-slate-500">Piezas</li>
            {piezas.map(p => (
                <li key={`${p.nombre}|${p.talla}`} className="inline-flex items-baseline gap-1.5 text-[13px] tabular-nums">
                    <span className="font-semibold text-slate-700">{p.nombre}{variasTallas ? ` ${p.talla}` : ''}</span>
                    <span className="font-bold text-slate-900">{p.cantidad.toLocaleString('es-CO')}</span>
                </li>
            ))}
        </ul>
    );
}
