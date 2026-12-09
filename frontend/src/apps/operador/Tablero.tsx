import { useCallback, useEffect, useMemo, useState } from 'react';
import { MarcoApp } from '../../compartido/MarcoApp';
import { Aviso } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { useEnVivo, type EstadoEnVivo } from '../../compartido/enVivo';
import { mostrar } from '../../compartido/numeros';
import { consultarTablero, salir, URL_EVENTOS, type LoteExtendido, type LotePendiente, type LotePorLlegar, type OrdenCorte, type RolloExtendido, type Operador, type Tablero as DatosTablero } from './api';
import { MedirYTender } from './MedirYTender';
import { ListaExtendidos } from './Extendidos';
import { AccionRollos, type TipoAccion } from './AccionRollos';
import { ListaPorLlegar } from './PorLlegar';
import { ListaOrdenesCorte } from './OrdenesCorte';
import { cuando, duracion, kilos, Muestra, telaColor } from './formato';

// Panel de corte y tendido (diseño del dueño, 2026-12-01). Lotes confirmados en bodega por
// medir y tender, y lotes extendidos en mesa con su tiempo de reposo. Se actualiza solo: el
// canal en vivo (SSE) avisa cuando algo de los rollos cambia y se vuelve a pedir el tablero.
// La sesión es la cookie httpOnly: este código nunca ve un token.
//
// Menú de tres vistas (2026-12-02): "Panel de corte", "Órdenes de corte" (las que salen del
// panel: por cortar y cortadas hace poco) y "Por llegar" (lotes que el proveedor ya despachó y
// bodega no ha recibido). Todas salen del mismo tablero y del mismo canal en vivo.

type Vista = 'panel' | 'cortes' | 'por_llegar';
type Filtro = 'todos' | 'extendidos' | 'por_medir';
const coincide = (l: LotePendiente | LoteExtendido | LotePorLlegar, q: string) =>
    !q || [l.lote, l.orden, l.tela, l.color, l.proveedor, 'mesa' in l ? l.mesa : null].some(v => v?.toLowerCase().includes(q));
/** Un corte coincide por su número, tela, referencias o cualquiera de sus rollos (código, lote, color). */
const coincideCorte = (c: OrdenCorte, q: string) =>
    !q || [c.numero, c.tela, ...c.referencias.map(r => r.estilo), ...c.rollos.flatMap(r => [r.codigo, r.lote, r.color])].some(v => v?.toLowerCase().includes(q));
const TEXTOS: Record<Vista, { miga: string; titulo: string; sub: string; buscar: string }> = {
    panel: { miga: 'Panel de cortadores', titulo: 'Panel de Corte y Tendido', sub: 'Lotes confirmados en bodega listos para medir y tiempo de las telas en reposo.', buscar: 'Buscar lote, OC, tela o color…' },
    cortes: { miga: 'Órdenes de corte', titulo: 'Órdenes de corte', sub: 'Lo que hay que cortar: el trazo, las referencias con sus prendas por talla y los rollos de cada color.', buscar: 'Buscar corte, referencia, rollo o color…' },
    por_llegar: { miga: 'Por llegar', titulo: 'Telas por llegar', sub: 'Lotes que el proveedor ya despachó y que todavía no se reciben en bodega. Al recibirlos pasan solos al panel de corte.', buscar: 'Buscar lote, OC, tela o color…' }
};

export function Tablero({ operador, alSalir }: { operador: Operador; alSalir: () => void }) {
    const [datos, setDatos] = useState<DatosTablero | null>(null);
    const [error, setError] = useState('');
    const [desfase, setDesfase] = useState(0);              // reloj del servidor − reloj de la tablet
    const [ahora, setAhora] = useState(() => Date.now());
    const [vista, setVista] = useState<Vista>('panel');
    const [filtro, setFiltro] = useState<Filtro>('todos');
    const [busqueda, setBusqueda] = useState('');
    const [tendiendo, setTendiendo] = useState<LotePendiente | null>(null);
    // Finalizar reposo o devolver rollos: la misma ventana (AccionRollos).
    const [accion, setAccion] = useState<{ tipo: TipoAccion; lote: LoteExtendido | LotePendiente; rollos: (RolloExtendido | LotePendiente['rollos'][number])[] } | null>(null);
    const [aviso, setAviso] = useState('');

    const cargar = useCallback(async () => {
        try {
            const d = await consultarTablero();
            setDesfase(new Date(d.ahora).getTime() - Date.now());
            setDatos(d);
            setError('');
        } catch (e) {
            // Sesión vencida o rol cambiado: volver a preguntar la sesión lleva al ingreso.
            if (e instanceof ErrorApi && (e.status === 401 || e.status === 403)) return alSalir();
            setError(e instanceof ErrorApi ? e.message : 'No se pudo cargar el panel.');
        }
    }, [alSalir]);

    useEffect(() => { cargar(); }, [cargar]);
    const enVivo = useEnVivo(URL_EVENTOS, 'tablero_actualizado', cargar, cargar);
    // El reloj corre cada segundo: la cuenta regresiva de cada rollo ("Falta 2 h 10 min 05 s")
    // y el avance del reposo se mueven solos, sin pedir nada al servidor.
    useEffect(() => {
        const t = setInterval(() => setAhora(Date.now()), 1_000);
        return () => clearInterval(t);
    }, []);
    const reloj = ahora + desfase;

    const q = busqueda.trim().toLowerCase();
    const pendientes = useMemo(() => (datos?.pendientes || []).filter(l => coincide(l, q)), [datos, q]);
    const extendidos = useMemo(() => (datos?.extendidos || []).filter(l => coincide(l, q)), [datos, q]);
    const porLlegar = useMemo(() => (datos?.porLlegar || []).filter(l => coincide(l, q)), [datos, q]);
    const cortes = useMemo(() => (datos?.cortes || []).filter(c => coincideCorte(c, q)), [datos, q]);
    const enPanel = vista === 'panel';
    const textos = TEXTOS[vista];

    return (
        <MarcoApp migas={['Producción', 'Corte y Tendido', textos.miga]} usuario={operador.nombre} rol="Cortador"
            extra={<IndicadorEnVivo estado={enVivo} />} salir={salir} alSalir={alSalir}>
            <Menu vista={vista} setVista={setVista} porLlegar={datos?.porLlegar.length ?? null}
                porCortar={datos ? datos.cortes.filter(c => c.estado === 'borrador').length : null} />
            <div className="flex flex-wrap items-start justify-between gap-6">
                <div className="max-w-2xl">
                    <h1 className="text-3xl font-black text-slate-900 tracking-tight">{textos.titulo}</h1>
                    <p className="text-base text-slate-500 mt-1">{textos.sub}</p>
                </div>
                <div className="flex flex-col gap-3 w-full sm:w-auto">
                    <label className="relative block">
                        <span className="sr-only">Buscar</span>
                        <i className="fi fi-rr-search absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 leading-none" aria-hidden="true" />
                        <input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder={textos.buscar}
                            className="field-text !pl-11 sm:!w-96" />
                    </label>
                    {datos && enPanel && <Filtros filtro={filtro} setFiltro={setFiltro} extendidos={extendidos.length} pendientes={pendientes.length} />}
                </div>
            </div>

            <Aviso>{error}</Aviso>
            <Aviso tipo="ok">{aviso}</Aviso>

            {!datos ? !error && <Esqueleto /> : vista === 'cortes' ? (
                <ListaOrdenesCorte cortes={cortes} reloj={reloj}
                    vacio={q ? 'Ninguna orden de corte coincide con la búsqueda.' : 'No hay órdenes por cortar.'} />
            ) : !enPanel ? (
                <ListaPorLlegar lotes={porLlegar} total={datos.porLlegar.length} reloj={reloj}
                    vacio={q ? 'Ningún lote por llegar coincide con la búsqueda.' : 'No hay telas en camino: ningún proveedor tiene despachos pendientes de recibir.'} />
            ) : (
                <>
                    <Resumen datos={datos} reloj={reloj} />
                    {filtro !== 'por_medir' && (
                        <ListaExtendidos lotes={extendidos} total={datos.extendidos.length} reloj={reloj}
                            vacio={q ? 'Ningún lote en reposo coincide con la búsqueda.' : 'No hay telas en reposo.'}
                            onAccion={(tipo, lote, rollos) => { setAviso(''); setAccion({ tipo, lote, rollos }); }} />
                    )}
                    {filtro !== 'extendidos' && (
                        <TablaPendientes lotes={pendientes} total={datos.pendientes.length} reloj={reloj}
                            hayBusqueda={!!q} onTender={(l) => { setAviso(''); setTendiendo(l); }}
                            onDevolver={(l) => { setAviso(''); setAccion({ tipo: 'devolver', lote: l, rollos: l.rollos }); }} />
                    )}
                </>
            )}

            {tendiendo && datos && (
                <MedirYTender lote={tendiendo} onCerrar={() => setTendiendo(null)}
                    onListo={(mensaje) => { setTendiendo(null); setAviso(mensaje); cargar(); }} />
            )}
            {accion && (
                <AccionRollos tipo={accion.tipo} lote={accion.lote} rollos={accion.rollos} reloj={reloj} onCerrar={() => setAccion(null)}
                    onListo={(mensaje) => { setAccion(null); setAviso(mensaje); cargar(); }} onSesionCerrada={alSalir} />
            )}
        </MarcoApp>
    );
}

/**
 * Menú del portal: las tres vistas. Si hay órdenes por cortar o lotes por llegar y esa pestaña
 * no está abierta, lleva el globo rojo de notificación (como los de Apple) con cuántos son.
 */
function Menu({ vista, setVista, porLlegar, porCortar }: { vista: Vista; setVista: (v: Vista) => void; porLlegar: number | null; porCortar: number | null }) {
    const opciones: [Vista, string, string, number | null, string][] = [
        ['panel', 'Panel de corte', 'fi-rr-scissors', null, ''],
        ['cortes', 'Órdenes de corte', 'fi-rr-document', porCortar, 'por cortar'],
        ['por_llegar', 'Por llegar', 'fi-rr-truck-side', porLlegar, 'en camino']
    ];
    return (
        <nav aria-label="Menú del portal" className="flex gap-1 border-b border-slate-200 -mb-2">
            {opciones.map(([valor, texto, icono, cuenta, que]) => (
                <button key={valor} type="button" onClick={() => setVista(valor)} aria-current={vista === valor ? 'page' : undefined}
                    aria-label={cuenta && vista !== valor ? `${texto}, ${cuenta} ${que}` : undefined}
                    className={`relative h-12 px-5 -mb-px inline-flex items-center gap-2 text-base font-semibold border-b-2 cursor-pointer transition-colors ${vista === valor ? 'border-gh-primaryHover text-gh-primaryHover' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                    <i className={`fi ${icono} leading-none`} aria-hidden="true" />{texto}
                    {cuenta !== null && cuenta > 0 && vista !== valor && (
                        <span aria-hidden="true"
                            className="absolute top-1 right-0 min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#FF3B30] text-white text-xs font-bold leading-none inline-flex items-center justify-center tabular-nums ring-2 ring-white shadow-sm">
                            {cuenta > 99 ? '99+' : cuenta}
                        </span>
                    )}
                </button>
            ))}
        </nav>
    );
}

function IndicadorEnVivo({ estado }: { estado: EstadoEnVivo }) {
    const [texto, punto] = estado === 'en_vivo' ? ['En vivo', 'bg-emerald-500'] : estado === 'conectando' ? ['Conectando…', 'bg-amber-400'] : ['Sin conexión', 'bg-rose-500'];
    return (
        <span className="hidden md:inline-flex items-center gap-2 h-9 px-3.5 rounded-full bg-slate-100 text-sm font-semibold text-slate-700" role="status">
            <span className={`w-2 h-2 rounded-full ${punto}`} aria-hidden="true" />{texto}
        </span>
    );
}

function Filtros({ filtro, setFiltro, extendidos, pendientes }: { filtro: Filtro; setFiltro: (f: Filtro) => void; extendidos: number; pendientes: number }) {
    const opciones: [Filtro, string][] = [['todos', `Todos (${extendidos + pendientes})`], ['extendidos', `En reposo (${extendidos})`], ['por_medir', `Por medir (${pendientes})`]];
    return (
        <div className="inline-flex self-start sm:self-end gap-1 p-1 rounded-2xl border border-slate-200 bg-white" role="group" aria-label="Filtrar lotes">
            {opciones.map(([valor, texto]) => (
                <button key={valor} type="button" aria-pressed={filtro === valor} onClick={() => setFiltro(valor)}
                    className="h-9 px-4 rounded-xl text-sm font-semibold text-slate-600 cursor-pointer hover:text-gh-primaryHover aria-pressed:bg-gh-primaryHover aria-pressed:text-white">
                    {texto}
                </button>
            ))}
        </div>
    );
}

function Resumen({ datos, reloj }: { datos: DatosTablero; reloj: number }) {
    const rollosPorMedir = datos.pendientes.reduce((s, l) => s + l.rollos.length, 0);
    const kg = datos.pendientes.reduce((s, l) => s + l.kg, 0);
    const listos = datos.extendidos.filter(l => l.listoDesde && new Date(l.listoDesde).getTime() <= reloj).length;
    // El que lleva más tiempo tendido (la lista viene ordenada por cuándo queda listo).
    const masViejo = datos.extendidos.filter(l => l.tendidoEn).sort((a, b) => a.tendidoEn!.localeCompare(b.tendidoEn!))[0];
    const kgTendidos = datos.extendidos.reduce((s, l) => s + l.kg, 0);
    const rollosTendidos = datos.extendidos.reduce((s, l) => s + l.rollos.length, 0);
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
            <Cifra titulo="Por medir y reposar" valor={String(datos.pendientes.length)} unidad="lotes" icono="fi-rr-clipboard-check" tono="rosa"
                nota={`${mostrar(rollosPorMedir, 0)} rollos · ${mostrar(kg, 1)} kg confirmados`} />
            <Cifra titulo="En reposo" valor={String(datos.extendidos.length)} unidad="lotes" icono="fi-rr-memo-pad" tono="verde"
                nota={`${listos} listo${listos === 1 ? '' : 's'} para corte · ${datos.extendidos.length - listos} en reposo`} notaClase="text-emerald-700 font-semibold" />
            <Cifra titulo="Mayor tiempo en reposo" valor={masViejo?.tendidoEn ? duracion(reloj - new Date(masViejo.tendidoEn).getTime()).replace(' min', 'm').replace(' h ', 'h ') : '—'} icono="fi-rr-clock" tono="ambar"
                nota={masViejo ? `${masViejo.lote}${masViejo.mesa ? ` · ${masViejo.mesa}` : ''}` : 'Nada en reposo'} />
            <Cifra titulo="Peso en reposo" valor={mostrar(kgTendidos, 1)} unidad="kg" icono="fi-rr-scale" tono="gris"
                nota={`${mostrar(rollosTendidos, 0)} rollo${rollosTendidos === 1 ? '' : 's'} tendido${rollosTendidos === 1 ? '' : 's'}`} />
        </div>
    );
}

const TONOS = {
    rosa: 'bg-gh-primarySoft text-gh-primaryHover border-pink-100',
    verde: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    ambar: 'bg-amber-50 text-amber-600 border-amber-100',
    gris: 'bg-slate-50 text-slate-600 border-slate-200'
};

function Cifra({ titulo, valor, unidad, nota, icono, tono, notaClase = 'text-slate-500' }: {
    titulo: string; valor: string; unidad?: string; nota: string; icono: string; tono: keyof typeof TONOS; notaClase?: string;
}) {
    return (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex items-start justify-between gap-4">
            <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-600">{titulo}</p>
                <p className="mt-2 flex items-baseline gap-2">
                    <span className="text-4xl font-black text-slate-900 tabular-nums leading-none">{valor}</span>
                    {unidad && <span className="text-lg font-semibold text-slate-500">{unidad}</span>}
                </p>
                <p className={`text-sm mt-3 ${notaClase}`}>{nota}</p>
            </div>
            <span className={`w-12 h-12 rounded-xl border flex items-center justify-center flex-shrink-0 ${TONOS[tono]}`}>
                <i className={`fi ${icono} text-lg leading-none`} aria-hidden="true" />
            </span>
        </div>
    );
}

function TablaPendientes({ lotes, total, reloj, hayBusqueda, onTender, onDevolver }: {
    lotes: LotePendiente[]; total: number; reloj: number; hayBusqueda: boolean; onTender: (l: LotePendiente) => void;
    /** Un rollo del lote con defecto, antes de tenderlo: vuelve al proveedor. */
    onDevolver: (l: LotePendiente) => void;
}) {
    return (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-8 py-6 flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="text-xl font-bold text-slate-900 flex items-center gap-3">
                        Lotes confirmados — pendientes de medir y reposar
                        <span className="text-sm font-semibold border rounded-full px-3 py-0.5 bg-gh-primarySoft text-gh-primaryHover border-pink-200">{total} en bodega</span>
                    </h2>
                    <p className="text-sm text-slate-500 mt-1">Material recibido y confirmado en bodega. Se mide el ancho de cada rollo y se tiende.</p>
                </div>
            </div>
            {lotes.length ? (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 bg-slate-50 border-y border-slate-200">
                                <th className="py-4 pl-8 pr-4">Lote / Orden</th><th className="py-4 px-4">Tela y color</th><th className="py-4 px-4">Rollos y peso</th>
                                <th className="py-4 px-4">Confirmado en bodega</th><th className="py-4 px-4">Estado</th><th className="py-4 pr-8 pl-4 text-right">Acción</th>
                            </tr>
                        </thead>
                        <tbody>
                            {lotes.map((l) => (
                                <tr key={l.lote} className="border-b border-slate-100 last:border-0">
                                    <td className="py-5 pl-8 pr-4">
                                        <p className="font-mono text-base font-bold text-slate-900">{l.lote}</p>
                                        <p className="text-slate-500">{[l.orden, l.proveedor].filter(Boolean).join(' · ')}</p>
                                    </td>
                                    <td className="py-5 px-4">
                                        <div className="flex items-center gap-3">
                                            <Muestra hex={l.colorHex} />
                                            <div>
                                                <p className="text-base font-semibold text-slate-900">{telaColor(l)}</p>
                                                <p className="text-slate-500">Ancho por medir</p>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="py-5 px-4">
                                        <p className="text-base font-semibold text-slate-900">{l.rollos.length} rollo{l.rollos.length === 1 ? '' : 's'}</p>
                                        <p className="text-slate-500 tabular-nums">{kilos(l.kg)} recibidos</p>
                                    </td>
                                    <td className="py-5 px-4">
                                        <p className="text-base font-semibold text-slate-900">{cuando(l.confirmado, reloj)}</p>
                                        <p className="text-slate-500">hace {duracion(reloj - new Date(l.confirmado).getTime())}</p>
                                    </td>
                                    <td className="py-5 px-4">
                                        {l.sinMedir
                                            ? <span className="inline-flex items-center rounded-full border px-3 py-1 font-semibold bg-amber-50 text-amber-700 border-amber-200">Listo para medir</span>
                                            : <span className="inline-flex items-center rounded-full border px-3 py-1 font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">Medido · por tender</span>}
                                    </td>
                                    <td className="py-5 pr-8 pl-4 text-right">
                                        {/* Todos iguales: ninguno se resalta mientras no haya una prioridad real (2026-12-02). */}
                                        <div className="inline-flex items-center gap-2">
                                            <button type="button" onClick={() => onDevolver(l)} title="Devolver rollos de este lote al proveedor"
                                                className="btn btn-secondary !text-rose-600 hover:!border-rose-300 whitespace-nowrap">
                                                <i className="fi fi-rr-undo leading-none" aria-hidden="true" />Devolver
                                            </button>
                                            <button type="button" onClick={() => onTender(l)} className="btn btn-secondary whitespace-nowrap">
                                                Medir y Reposar
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <Vacio texto={hayBusqueda ? 'Ningún lote pendiente coincide con la búsqueda.' : 'No hay lotes pendientes de medir y reposar.'} />}
        </section>
    );
}

const Vacio = ({ texto }: { texto: string }) => <p className="text-sm text-slate-400 text-center py-10">{texto}</p>;

/** Mientras llega el primer tablero: la forma de la pantalla, sin datos inventados. */
function Esqueleto() {
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5" aria-hidden="true">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-36 rounded-2xl bg-white/70 border border-slate-200 animate-pulse" />)}
        </div>
    );
}
