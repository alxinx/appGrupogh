import type { LotePorLlegar } from './api';
import { cuando, dia, Estado, kilos, Muestra, plural, Rollo, Rollos, telaColor } from './formato';
import { Bloque, CabeceraDetalle, Datos, Detalle, FilaLista } from '../../compartido/ListaDetalle';

// "Por llegar" (decidido con el dueño el 2026-12-02): los lotes de tela que un proveedor ya
// despachó desde su portal y que todavía no se reciben en bodega. Solo lectura: se reciben en
// la orden de compra ("Recibir y verificar"); al recibirlos pasan solos a "Por medir".
// Kilos y rollos son los que declaró el proveedor; los códigos R-N son los de la etiqueta, para
// reconocerlos cuando lleguen.

export function FilaPorLlegar({ l, reloj, elegida, onElegir }: { l: LotePorLlegar; reloj: number; elegida: boolean; onElegir: () => void }) {
    return (
        <FilaLista elegida={elegida} onElegir={onElegir} inicio={<Muestra hex={l.colorHex} tam="w-10 h-10" />}
            titulo={telaColor(l)} sub={<><span className="font-mono">{l.lote}</span> · {plural(l.rollos.length, 'rollo', 'rollos')} · {kilos(l.kg)}</>}
            fin={l.fechaEstimada
                ? <span className="text-[13px] font-semibold text-sky-800">Llega {dia(l.fechaEstimada, reloj).toLowerCase()}</span>
                : <span className="text-[13px] text-slate-500">En camino</span>} />
    );
}

export function DetallePorLlegar({ l, reloj, onVolver, volverTexto }: { l: LotePorLlegar; reloj: number; onVolver: () => void; volverTexto: string }) {
    return (
        <Detalle clave={l.lote} onVolver={onVolver} volverTexto={volverTexto}
            cabecera={<CabeceraDetalle inicio={<Muestra hex={l.colorHex} tam="w-14 h-14" />} titulo={telaColor(l)}
                contexto={<><span className="font-mono">{l.lote}</span>{[l.orden, l.proveedor].filter(Boolean).map(v => ` · ${v}`).join('')}</>}
                estado={<Estado tono="camino" icono="fi-rr-truck-side">En camino</Estado>} />}>
            <Datos items={[
                ['Despacho', `N.º ${l.despacho}`],
                ['Enviado', l.enviadoEn ? cuando(l.enviadoEn, reloj) : 'Sin fecha'],
                ['Llega', l.fechaEstimada ? dia(l.fechaEstimada, reloj) : 'Sin fecha'],
                ['Peso declarado', kilos(l.kg)]
            ]} />
            <p className="text-sm text-slate-600 rounded-xl bg-sky-50 border border-sky-100 px-4 py-3 text-pretty">
                Los kilos los declaró el proveedor. El lote se recibe en la orden de compra, en el panel; al recibirlo pasa solo a <b>Por medir</b>.
            </p>
            <Bloque titulo="Rollos despachados">
                <Rollos>
                    {l.rollos.map(r => <Rollo key={r.codigo} codigo={r.codigo} tono="camino" medidas={kilos(r.kg)} />)}
                </Rollos>
            </Bloque>
        </Detalle>
    );
}
