import { FilaLista, SeparadorLista } from '../../compartido/ListaDetalle';
import { Estado, Muestra } from './formato';
import type { Resultado } from './buscarTablero';

// Los resultados del buscador único (buscarTablero.ts): en el lugar de la lista de la sección,
// agrupados por lo que son. Cada fila dice en qué parte del proceso está y, al tocarla, lleva
// allá (el tablero decide qué abrir).

const GRUPOS: { tipo: Resultado['tipo']; titulo: string }[] = [
    { tipo: 'rollo', titulo: 'Rollos' },
    { tipo: 'lote', titulo: 'Lotes' },
    { tipo: 'corte', titulo: 'Órdenes de corte' }
];

export function ResultadosBusqueda({ resultados, onAbrir }: { resultados: Resultado[]; onAbrir: (r: Resultado) => void }) {
    return (
        <div className="py-1">
            {GRUPOS.map(g => {
                const filas = resultados.filter(r => r.tipo === g.tipo);
                if (!filas.length) return null;
                return (
                    <section key={g.tipo} aria-label={g.titulo}>
                        <SeparadorLista>{g.titulo}</SeparadorLista>
                        <ul>
                            {filas.map(r => (
                                <FilaLista key={r.id} elegida={false} onElegir={() => onAbrir(r)} inicio={<Muestra hex={r.hex} tam="w-10 h-10" />}
                                    titulo={r.tipo === 'rollo' ? <span className="font-mono font-black">{r.titulo}</span> : r.titulo}
                                    sub={r.sub} fin={<Estado tono={r.tono} icono={r.icono}>{r.etapa}</Estado>} />
                            ))}
                        </ul>
                    </section>
                );
            })}
        </div>
    );
}
