import type { LotePendiente } from './api';
import { cuando, haceCorto, Estado, kilos, Muestra, plural, Rollo, Rollos, telaColor } from './formato';
import { Bloque, CabeceraDetalle, Datos, Detalle, FilaLista } from '../../compartido/ListaDetalle';
import { Boton } from '../../compartido/formulario';
import { mostrar } from '../../compartido/numeros';

// "Por medir": lotes recibidos y confirmados en bodega que esperan que el cortador mida el ancho
// de cada rollo y los ponga a reposar (MedirYTender). Si al revisarlos aparece un defecto, el
// rollo se devuelve al proveedor antes de tenderlo (AccionRollos).

export function FilaPendiente({ l, reloj, elegida, onElegir }: { l: LotePendiente; reloj: number; elegida: boolean; onElegir: () => void }) {
    return (
        <FilaLista elegida={elegida} onElegir={onElegir} inicio={<Muestra hex={l.colorHex} tam="w-10 h-10" />}
            titulo={telaColor(l)} sub={<><span className="font-mono">{l.lote}</span> · {plural(l.rollos.length, 'rollo', 'rollos')} · {kilos(l.kg)}</>}
            fin={<span className="text-[13px] text-slate-500 tabular-nums">hace {haceCorto(reloj - new Date(l.confirmado).getTime())}</span>} />
    );
}

export function DetallePendiente({ l, reloj, onVolver, volverTexto, onTender, onDevolver }: {
    l: LotePendiente; reloj: number; onVolver: () => void; volverTexto: string;
    /** Abre "Medir y reposar"; con un código, ese rollo llega marcado y listo para escribir su ancho. */
    onTender: (codigo?: string) => void; onDevolver: () => void;
}) {
    return (
        <Detalle clave={l.lote} onVolver={onVolver} volverTexto={volverTexto}
            cabecera={<CabeceraDetalle inicio={<Muestra hex={l.colorHex} tam="w-14 h-14" />} titulo={telaColor(l)}
                contexto={<><span className="font-mono">{l.lote}</span>{[l.orden, l.proveedor].filter(Boolean).map(v => ` · ${v}`).join('')}</>}
                estado={l.sinMedir ? <Estado tono="reposo" icono="fi-rr-ruler-combined">Por medir</Estado> : <Estado tono="listo">Medido · por tender</Estado>} />}
            pie={<>
                <Boton variante="secondary" icono="fi-rr-undo" onClick={onDevolver} className="!text-rose-600 hover:!border-rose-300">Devolver rollos</Boton>
                <Boton variante="danger" icono="fi-rr-ruler-combined" onClick={() => onTender()}>Medir y reposar</Boton>
            </>}>
            <Datos items={[
                ['Rollos', String(l.rollos.length)],
                ['Peso recibido', kilos(l.kg)],
                ['Confirmado', cuando(l.confirmado, reloj)],
                ['Reposo', `${l.reposoHoras} h`]
            ]} />
            <Bloque titulo="Rollos del lote" lado={<p className="text-sm text-slate-500">Toca un rollo para medir su ancho</p>}>
                <Rollos>
                    {l.rollos.map(r => (
                        <Rollo key={r.codigo} codigo={r.codigo}
                            medidas={[r.kg !== null ? `${mostrar(r.kg, 3)} kg` : 'Sin peso', r.metros !== null ? `${r.metros} m` : null].filter(Boolean).join(' · ')}
                            estado={<span className="inline-flex items-center gap-1.5 text-sm font-bold text-gh-primaryHover"><i className="fi fi-rr-ruler-combined leading-none" aria-hidden="true" />Medir ancho</span>}
                            onTocar={() => onTender(r.codigo)} ayudaTocar={`Medir el ancho de ${r.codigo}`} />
                    ))}
                </Rollos>
            </Bloque>
        </Detalle>
    );
}
