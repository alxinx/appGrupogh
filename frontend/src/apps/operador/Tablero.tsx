import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MarcoApp, type SeccionMarco } from '../../compartido/MarcoApp';
import { ErrorApi } from '../../compartido/api';
import { useEnVivo, type EstadoEnVivo } from '../../compartido/enVivo';
import { Presencia } from '../../compartido/movimiento';
import { Aviso } from '../../compartido/formulario';
import { CabeceraLista, CuerpoLista, DetalleVacio, EsqueletoLista, ListaDetalle, ListaVacia, SeparadorLista } from '../../compartido/ListaDetalle';
import { consultarTablero, salir, URL_EVENTOS, type LoteExtendido, type LotePendiente, type LotePorLlegar, type OrdenCorte, type RolloExtendido, type Operador, type Tablero as DatosTablero } from './api';
import { MedirYTender } from './MedirYTender';
import { DetalleMesa, FilaMesa, listosDe } from './Extendidos';
import { AccionRollos, type TipoAccion } from './AccionRollos';
import { DetallePendiente, FilaPendiente } from './Pendientes';
import { DetallePorLlegar, FilaPorLlegar } from './PorLlegar';
import { DetalleCorte, FilaCorte } from './OrdenesCorte';
import { SepararRollos, type CorteDestino, type RolloSeparable } from './SepararRollos';
import { AsignarRollo } from './AsignarRollo';
import { CorregirMedida, type RolloMedida } from './CorregirMedida';
import { VerCorte } from './VerCorte';
import { kilos, plural, reposo } from './formato';
import { buscarEnTablero, claveMesa, enReposo, type Resultado, type VistaTablero } from './buscarTablero';
import { ResultadosBusqueda } from './ResultadosBusqueda';

// Corte y Tendido (rediseño del 2026-12-11, vista dividida como una app de iPad: la tablet de
// la mesa de corte, en horizontal). A la izquierda las secciones con su cuenta; en el centro la
// lista de la sección; a la derecha el detalle de lo elegido, con sus acciones. Abre en "Listo
// para cortar": es lo primero que busca el cortador.
//
// Todo sale del mismo tablero (GET /operador/api/tablero) y se actualiza solo: el canal en vivo
// (SSE) avisa cuando algo cambia y se vuelve a pedir. La sesión es la cookie httpOnly: este
// código nunca ve un token.

type Vista = VistaTablero;

// Un solo buscador para todo el portal: encuentra el rollo, lote, orden de compra o corte donde
// esté y lleva a donde se trabaja (buscarTablero.ts).
const PLACEHOLDER_BUSQUEDA = 'Rollo (R-16), lote, orden de compra o corte';

const TEXTOS: Record<Vista, { titulo: string; volver: string; vacio: [string, string]; icono: string }> = {
    listo: { titulo: 'Listo para cortar', volver: 'Listos', icono: 'fi-rr-scissors',
        vacio: ['Nada listo todavía', 'Cuando un rollo termina su reposo aparece aquí solo.'] },
    reposo: { titulo: 'En reposo', volver: 'En reposo', icono: 'fi-rr-hourglass-end',
        vacio: ['No hay telas en reposo', 'Mide un lote de "Por medir" y ponlo a reposar.'] },
    por_medir: { titulo: 'Por medir', volver: 'Por medir', icono: 'fi-rr-ruler-combined',
        vacio: ['No hay lotes por medir', 'Los lotes que se reciben en bodega aparecen aquí para medirlos y ponerlos a reposar.'] },
    cortes: { titulo: 'Órdenes de corte', volver: 'Órdenes', icono: 'fi-rr-document',
        vacio: ['No hay órdenes por cortar', 'Las órdenes de corte se crean en el panel, desde el trazo.'] },
    por_llegar: { titulo: 'Por llegar', volver: 'Por llegar', icono: 'fi-rr-truck-side',
        vacio: ['No hay telas en camino', 'Ningún proveedor tiene despachos pendientes de recibir.'] }
};

export function Tablero({ operador, alSalir }: { operador: Operador; alSalir: () => void }) {
    const [datos, setDatos] = useState<DatosTablero | null>(null);
    const [error, setError] = useState('');
    const [desfase, setDesfase] = useState(0);              // reloj del servidor − reloj de la tablet
    const [ahora, setAhora] = useState(() => Date.now());
    const [vista, setVista] = useState<Vista>('listo');
    const [busqueda, setBusqueda] = useState('');
    // Lo elegido en cada sección (se recuerda al ir y volver) y, en pantallas angostas, si el
    // detalle está abierto encima de la lista.
    const [elegido, setElegido] = useState<Partial<Record<Vista, string>>>({});
    const [detalleAbierto, setDetalleAbierto] = useState(false);
    /** Lote que se está midiendo y, si se tocó un rollo, ese rollo (llega marcado). */
    const [tendiendo, setTendiendo] = useState<{ lote: LotePendiente; rollo?: string } | null>(null);
    // Finalizar reposo o devolver rollos: la misma ventana (AccionRollos).
    // Separar o soltar rollos para un corte sin tela: lo que la ventana necesita.
    const [separando, setSeparando] = useState<{ modo: 'separar' | 'soltar'; cortes: CorteDestino[]; corteInicial: string; rollos: RolloSeparable[]; preseleccion: string[] } | null>(null);
    const [accion, setAccion] = useState<{ tipo: TipoAccion; lote: LoteExtendido | LotePendiente; rollos: (RolloExtendido | LotePendiente['rollos'][number])[] } | null>(null);
    // Un rollo listo: su largo y el corte al que va (2026-12-15).
    const [corrigiendo, setCorrigiendo] = useState<RolloMedida | null>(null);
    // El resumen de un corte, abierto desde la ventana de largo y corte (2026-12-18).
    const [viendoCorte, setViendoCorte] = useState<string | null>(null);
    const [asignando, setAsignando] = useState<{ rollo: RolloSeparable; tela: string; cortes: CorteDestino[]; angostos: CorteDestino[]; desde?: string } | null>(null);
    const [aviso, setAviso] = useState('');
    // El rollo que se buscó: al abrir su lote, la vista baja hasta él y lo resalta un momento.
    const [resaltar, setResaltar] = useState<string | null>(null);
    // "Medir y Reposar" siempre con el lote vigente: si se devuelve un rollo desde la ventana, el
    // panel se recarga y el rollo sale de ella sin cerrarla. Sin rollos (se devolvieron todos), se cierra.
    const medirAbierto = useMemo(() => {
        const fresco = tendiendo && datos?.pendientes.find(l => l.lote === tendiendo.lote.lote);
        return fresco ? { lote: fresco, rollo: tendiendo.rollo } : null;
    }, [tendiendo, datos]);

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
    // El reloj corre cada segundo: la cuenta regresiva de cada rollo y lo que pasa de "en reposo"
    // a "listo" se mueven solos, sin pedir nada al servidor.
    useEffect(() => {
        const t = setInterval(() => setAhora(Date.now()), 1_000);
        return () => clearInterval(t);
    }, []);
    useEffect(() => {
        if (!resaltar || !datos) return;
        const el = document.querySelector<HTMLElement>(`[data-rollo="${CSS.escape(resaltar)}"]`);
        if (!el) return;      // todavía no se pintó (cambió la vista): vuelve a correr con `datos`/`vista`
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const clases = ['ring-4', 'ring-gh-primary/60'];
        el.classList.add(...clases);
        setTimeout(() => el.classList.remove(...clases), 2_500);
        setResaltar(null);
    }, [resaltar, datos, vista, detalleAbierto]);
    // Si el rollo no aparece (ya no está en pantalla), el pedido de resaltarlo no queda esperando.
    useEffect(() => {
        if (!resaltar) return;
        const t = setTimeout(() => setResaltar(null), 3_000);
        return () => clearTimeout(t);
    }, [resaltar]);
    // El aviso de lo que se hizo se va solo.
    useEffect(() => {
        if (!aviso) return;
        const t = setTimeout(() => setAviso(''), 6_000);
        return () => clearTimeout(t);
    }, [aviso]);
    const reloj = ahora + desfase;
    const q = busqueda.trim().toLowerCase();

    // Cada sección completa (para las cuentas) y filtrada por la búsqueda (para la lista).
    const todo = useMemo(() => {
        const ext = datos?.extendidos ?? [];
        return {
            listo: ext.filter(l => listosDe(l, reloj) > 0),
            reposo: ext.filter(l => enReposo(l, reloj)),
            por_medir: datos?.pendientes ?? [],
            cortes: datos?.cortes ?? [],
            por_llegar: datos?.porLlegar ?? []
        };
    }, [datos, reloj]);
    const lista = todo;
    // El buscador único: con algo escrito, la lista de la sección se reemplaza por lo que se
    // encontró en TODO el tablero, cada resultado con su etapa.
    const resultados = useMemo(() => (datos && q ? buscarEnTablero(datos, q, reloj) : []), [datos, q, reloj]);

    const claves: Record<Vista, string[]> = {
        listo: lista.listo.map(claveMesa), reposo: lista.reposo.map(claveMesa), por_medir: lista.por_medir.map(l => l.lote),
        cortes: lista.cortes.map(c => c.numero), por_llegar: lista.por_llegar.map(l => l.lote)
    };
    // Lo elegido si sigue en la lista; si no (se fue, o nunca se eligió), el primero.
    const actual = claves[vista].includes(elegido[vista] ?? '') ? elegido[vista]! : claves[vista][0] ?? null;
    const elegir = (clave: string) => { setElegido(e => ({ ...e, [vista]: clave })); setDetalleAbierto(true); };
    const cambiarVista = (v: Vista) => { setVista(v); setBusqueda(''); setDetalleAbierto(false); };
    const volver = () => setDetalleAbierto(false);
    // En "Por medir" la tarea es una sola: tocar el lote (o uno de sus rollos) abre "Medir y reposar".
    // Al cerrarlo queda su detalle detrás, con "Devolver rollos".
    const medir = (lote: LotePendiente, rollo?: string) => { setAviso(''); setTendiendo({ lote, rollo }); };
    /** Desde un lote, abre su orden en "Órdenes de corte" ya elegida. */
    const irACorte = (numero: string) => { setVista('cortes'); setBusqueda(''); setElegido(e => ({ ...e, cortes: numero })); setDetalleAbierto(true); };
    // Separar rollos en reposo para un corte sin tela (2026-12-11). Los rollos, con su lote; los
    // destinos, los cortes por cortar que esperan tela.
    const separables: RolloSeparable[] = useMemo(() => (datos?.extendidos ?? []).flatMap(l => l.rollos
        .map(r => ({ ...r, lote: l.lote, color: l.color, colorHex: l.colorHex }))), [datos]);
    const destinos: CorteDestino[] = useMemo(() => (datos?.cortes ?? []).filter(c => c.estado === 'borrador')
        .map(c => ({ numero: c.numero, anchoM: c.anchoM, largoM: c.largoM, fechaRequerida: c.fechaRequerida, conTela: !c.sinTela })), [datos]);
    /** Desde la tarjeta de un rollo: separar (con los del mismo lote que también sirven) o soltar. */
    const separarDesdeRollo = (modo: 'separar' | 'soltar', lote: string, codigo: string) => {
        const x = separables.find(r => r.codigo === codigo);
        if (!x) return;
        const numeros = modo === 'separar' ? x.aptoPara : [x.separadoPara!];
        const cortes = destinos.filter(d => numeros.includes(d.numero));
        if (!cortes.length) return;
        setAviso('');
        setSeparando({ modo, cortes, corteInicial: cortes[0].numero, preseleccion: [codigo],
            rollos: modo === 'separar' ? separables.filter(r => r.lote === lote) : [x] });
    };
    /** Desde la tarjeta de un rollo listo: los cortes por cortar de su tela que le sirven (o el suyo). */
    const asignarDesdeRollo = (l: LoteExtendido, codigo: string) => {
        const x = separables.find(r => r.codigo === codigo);
        if (!x) return;
        const numeros = x.separadoPara ? [x.separadoPara] : x.aptoPara;
        setAviso('');
        // Los de su tela que esperan pero cuyo trazo es más ancho que el rollo: para decir por qué no sale.
        const deSuTela = new Set((datos?.cortes ?? []).filter(c => c.tela === l.tela).map(c => c.numero));
        const angostos = x.separadoPara || x.anchoM === null ? []
            : destinos.filter(d => deSuTela.has(d.numero) && !numeros.includes(d.numero) && d.anchoM > x.anchoM!);
        setAsignando({ rollo: x, tela: l.tela, cortes: destinos.filter(d => numeros.includes(d.numero)), angostos });
    };
    /** Desde una orden sin tela: los rollos que le sirven (o los separados para ella). */
    const separarDesdeCorte = (modo: 'separar' | 'soltar', numero: string, codigos: string[]) => {
        const cortes = destinos.filter(d => d.numero === numero);
        if (!cortes.length) return;
        setAviso('');
        setSeparando({ modo, cortes, corteInicial: numero, preseleccion: codigos, rollos: separables });
    };
    /**
     * Lleva al cortador a donde se trabaja lo que buscó. Siempre abre la sección y elige el lote o
     * la orden; con un rollo, además lo deja a la mano: por medir abre "Medir y reposar" con ese
     * rollo marcado, un rollo listo sin orden abre su largo y corte, y en los demás casos el
     * detalle baja hasta su tarjeta (donde están Finalizar, Separar, Devolver…).
     */
    const abrirResultado = (r: Resultado) => {
        setBusqueda('');
        setVista(r.vista);
        setElegido(e => ({ ...e, [r.vista]: r.clave }));
        setDetalleAbierto(true);
        if (!r.rollo) return;
        if (r.vista === 'por_medir') {
            const l = datos?.pendientes.find(x => x.lote === r.clave);
            if (l) medir(l, r.rollo);
        } else if (r.vista === 'listo') {
            const l = datos?.extendidos.find(x => claveMesa(x) === r.clave);
            const x = l?.rollos.find(y => y.codigo === r.rollo);
            if (l && x && !x.enCorte) {
                if (x.separadoPara && x.metros !== null) return irACorte(x.separadoPara);
                return asignarDesdeRollo(l, x.codigo);
            }
        }
        setResaltar(r.rollo);
    };
    /** Enter (o el fin de lectura del lector de barras): abre el rollo exacto o el único resultado. */
    const abrirPrimero = () => {
        const primero = resultados[0];
        if (primero && (primero.exacto || resultados.length === 1)) abrirResultado(primero);
    };
    const textos = TEXTOS[vista];
    const porCortar = todo.cortes.filter(c => c.estado === 'borrador');

    const secciones = (id: Vista, texto: string, corto: string, icono: string, cuenta: number | null, extra: Partial<SeccionMarco<Vista>> = {}): SeccionMarco<Vista> =>
        ({ id, texto, corto, icono, cuenta, ...extra });
    const cuenta = (n: number) => (datos ? n : null);
    const grupos = [
        { nombre: 'Mesa de corte', secciones: [
            secciones('listo', 'Listo para cortar', 'Listos', 'fi-rr-scissors', cuenta(todo.listo.length), { que: 'lotes listos' }),
            secciones('reposo', 'En reposo', 'Reposo', 'fi-rr-hourglass-end', cuenta(todo.reposo.length), { que: 'lotes en reposo' }),
            secciones('por_medir', 'Por medir', 'Medir', 'fi-rr-ruler-combined', cuenta(todo.por_medir.length), { que: 'lotes por medir' })
        ] },
        { nombre: 'Producción', secciones: [
            secciones('cortes', 'Órdenes de corte', 'Órdenes', 'fi-rr-document', cuenta(porCortar.length), { globo: true, que: 'por cortar' }),
            secciones('por_llegar', 'Por llegar', 'Llegan', 'fi-rr-truck-side', cuenta(todo.por_llegar.length), { globo: true, que: 'en camino' })
        ] }
    ];

    const abrirAccion = (tipo: TipoAccion, lote: LoteExtendido | LotePendiente, rollos: (RolloExtendido | LotePendiente['rollos'][number])[]) => {
        setAviso('');
        setAccion({ tipo, lote, rollos });
    };

    return (
        <MarcoApp titulo="Corte y Tendido" grupos={grupos} activa={vista} onCambiar={cambiarVista}
            usuario={operador.nombre} rol="Cortador" extra={<IndicadorEnVivo estado={enVivo} />} cinta={<CintaConexion estado={enVivo} />} salir={salir} alSalir={alSalir}>
            <ListaDetalle detalleAbierto={detalleAbierto && !!actual}
                lista={<>
                    <CabeceraLista titulo={q ? 'Buscar' : textos.titulo} onEnter={abrirPrimero}
                        resumen={datos && (q ? plural(resultados.length, 'resultado', 'resultados') : resumen(vista, todo, reloj))}
                        busqueda={busqueda} onBuscar={setBusqueda} placeholder={PLACEHOLDER_BUSQUEDA} />
                    {error && <div className="px-5"><Aviso>{error}</Aviso></div>}
                    <CuerpoLista>
                        {!datos ? !error && <EsqueletoLista /> : q ? (
                            resultados.length
                                ? <ResultadosBusqueda resultados={resultados} onAbrir={abrirResultado} />
                                : <ListaVacia titulo="Nada coincide" texto={`No encontré «${busqueda.trim()}» en rollos, lotes, órdenes de compra ni cortes.`}
                                    accion={<button type="button" onClick={() => setBusqueda('')} className="btn btn-secondary">Borrar la búsqueda</button>} />
                        ) : claves[vista].length === 0 ? (
                            <ListaVacia titulo={textos.vacio[0]} texto={textos.vacio[1]} accion={irA(vista, todo, cambiarVista)} />
                        ) : (
                            <ul className="py-2">
                                {vista === 'listo' && lista.listo.map(l => <FilaMesa key={claveMesa(l)} l={l} modo="listo" reloj={reloj} elegida={actual === claveMesa(l)} onElegir={() => elegir(claveMesa(l))} />)}
                                {vista === 'reposo' && lista.reposo.map(l => <FilaMesa key={claveMesa(l)} l={l} modo="reposo" reloj={reloj} elegida={actual === claveMesa(l)} onElegir={() => elegir(claveMesa(l))} />)}
                                {vista === 'por_medir' && lista.por_medir.map(l => <FilaPendiente key={l.lote} l={l} reloj={reloj} elegida={actual === l.lote} onElegir={() => { elegir(l.lote); medir(l); }} />)}
                                {vista === 'por_llegar' && lista.por_llegar.map(l => <FilaPorLlegar key={l.lote} l={l} reloj={reloj} elegida={actual === l.lote} onElegir={() => elegir(l.lote)} />)}
                                {vista === 'cortes' && <ListaCortes cortes={lista.cortes} reloj={reloj} actual={actual} elegir={elegir} separables={separables} />}
                            </ul>
                        )}
                    </CuerpoLista>
                </>}
                detalle={detalle()} />

            {aviso && (
                <div className="fixed inset-x-0 bottom-6 z-40 flex justify-center px-4 pointer-events-none">
                    <p key={aviso} role="status" className="gh-aparece pointer-events-auto max-w-lg rounded-2xl bg-slate-900 text-white text-[15px] font-semibold px-5 py-3 shadow-[0_12px_32px_-8px_rgb(15_23_42/0.45)] flex items-center gap-3">
                        <i className="fi fi-rr-check-circle text-emerald-400 leading-none" aria-hidden="true" />{aviso}
                    </p>
                </div>
            )}

            {/* Presencia: la ventana sale animada (de vuelta al botón que la abrió) en vez de desaparecer. */}
            <Presencia valor={medirAbierto}>
                {({ lote, rollo }) => <MedirYTender lote={lote} inicial={rollo} onCerrar={() => setTendiendo(null)}
                    onDevolver={(r) => abrirAccion('devolver', lote, [r])}
                    onListo={(mensaje) => { setTendiendo(null); setAviso(mensaje); cargar(); }} />}
            </Presencia>
            <Presencia valor={separando}>
                {(s) => <SepararRollos {...s} reloj={reloj} onCerrar={() => setSeparando(null)}
                    onListo={(mensaje) => { setSeparando(null); setAviso(mensaje); cargar(); }} onSesionCerrada={alSalir} />}
            </Presencia>
            <Presencia valor={asignando}>
                {(a) => <AsignarRollo {...a} reloj={reloj} onCerrar={() => setAsignando(null)}
                    onCorregirAncho={() => { setAsignando(null); setCorrigiendo({ medida: 'ancho', codigo: a.rollo.codigo, color: a.rollo.color, colorHex: a.rollo.colorHex, actualM: a.rollo.anchoM, kg: a.rollo.kg, separadoPara: a.rollo.separadoPara, listo: true }); }}
                    onCorregirLargo={() => { setAsignando(null); setCorrigiendo({ medida: 'largo', codigo: a.rollo.codigo, color: a.rollo.color, colorHex: a.rollo.colorHex, actualM: a.rollo.metros, kg: a.rollo.kg, separadoPara: a.rollo.separadoPara, listo: true }); }}
                    onVerCorte={setViendoCorte}
                    onListo={(mensaje) => { setAsignando(null); setAviso(mensaje); cargar(); }} onSesionCerrada={alSalir} />}
            </Presencia>
            <Presencia valor={viendoCorte ? (datos?.cortes.find(c => c.numero === viendoCorte) ?? null) : null}>
                {(c) => <VerCorte c={c} reloj={reloj} onCerrar={() => setViendoCorte(null)} />}
            </Presencia>
            <Presencia valor={corrigiendo}>
                {(r) => <CorregirMedida rollo={r} onCerrar={() => setCorrigiendo(null)}
                    onListo={(mensaje) => { setCorrigiendo(null); setAviso(mensaje); cargar(); }} onSesionCerrada={alSalir} />}
            </Presencia>
            <Presencia valor={accion}>
                {(a) => <AccionRollos tipo={a.tipo} lote={a.lote} rollos={a.rollos} reloj={reloj} onCerrar={() => setAccion(null)}
                    onListo={(mensaje) => { setAccion(null); setAviso(mensaje); cargar(); }} onSesionCerrada={alSalir} />}
            </Presencia>
        </MarcoApp>
    );

    function detalle(): ReactNode {
        if (!datos) return null;
        if (q) return <DetalleVacio icono="fi-rr-search" texto="Elige un resultado para abrirlo donde se trabaja." />;
        if (!actual) return <DetalleVacio icono={textos.icono} texto={textos.vacio[1]} />;
        const comun = { reloj, onVolver: volver, volverTexto: textos.volver };
        if (vista === 'listo' || vista === 'reposo') {
            const l = lista[vista].find(x => claveMesa(x) === actual)!;
            const cortes = porCortar.filter(c => c.rollos.some(r => r.lote === l.lote));
            return <DetalleMesa l={l} modo={vista} cortes={cortes} {...comun} onIrACorte={irACorte} onAccion={(tipo, rollos) => abrirAccion(tipo, l, rollos)}
                onSeparar={(modo, x) => separarDesdeRollo(modo, l.lote, x.codigo)} onAsignar={(x) => asignarDesdeRollo(l, x.codigo)}
                onCorregirAncho={(x) => { setAviso(''); setCorrigiendo({ medida: 'ancho', codigo: x.codigo, color: l.color, colorHex: l.colorHex, actualM: x.anchoM, kg: x.kg, separadoPara: x.separadoPara, listo: reposo(x.tendidoEn, x.listoDesde, reloj).listo }); }} />;
        }
        if (vista === 'por_medir') {
            const l = lista.por_medir.find(x => x.lote === actual)!;
            return <DetallePendiente l={l} {...comun} onTender={(rollo) => medir(l, rollo)} onDevolver={() => abrirAccion('devolver', l, l.rollos)} />;
        }
        if (vista === 'por_llegar') return <DetallePorLlegar l={lista.por_llegar.find(x => x.lote === actual)!} {...comun} />;
        // key: la selección de rollos es de cada orden y arranca vacía al cambiar.
        return <DetalleCorte key={actual} c={lista.cortes.find(c => c.numero === actual)!} {...comun} separables={separables}
            onSeparar={(modo, codigos) => separarDesdeCorte(modo, actual, codigos)}
            onMoverRollo={(r, numero) => {
                const x = separables.find(y => y.codigo === r.codigo);
                if (!x) return;
                setAviso('');
                // Los demás cortes por cortar de su tela a los que le sirve (aptoPara ya cuenta el ancho y la tela).
                setAsignando({ rollo: x, tela: lista.cortes.find(c => c.numero === numero)?.tela ?? '', angostos: [], desde: numero,
                    cortes: destinos.filter(d => d.numero !== numero && x.aptoPara.includes(d.numero)) });
            }}
            onCorregirLargo={(r, numero) => { setAviso(''); setCorrigiendo({ medida: 'largo', codigo: r.codigo, color: r.color, colorHex: r.colorHex, actualM: r.metros, separadoPara: null, enCorte: { numero, capas: r.capas }, listo: true }); }}
            onListo={(mensaje) => { setAviso(mensaje); cargar(); }} onSesionCerrada={alSalir} />;
    }
}

/** La línea bajo el título de la lista: cuánto hay en la sección. */
function resumen(vista: Vista, todo: { listo: LoteExtendido[]; reposo: LoteExtendido[]; por_medir: LotePendiente[]; cortes: OrdenCorte[]; por_llegar: LotePorLlegar[] }, reloj: number): string {
    if (vista === 'listo') {
        const n = todo.listo.reduce((s, l) => s + listosDe(l, reloj), 0);
        return todo.listo.length ? `${plural(n, 'rollo listo', 'rollos listos')} en ${plural(todo.listo.length, 'lote', 'lotes')}` : '';
    }
    if (vista === 'reposo') {
        const n = todo.reposo.reduce((s, l) => s + l.rollos.length - listosDe(l, reloj), 0);
        return todo.reposo.length ? `${plural(n, 'rollo reposando', 'rollos reposando')} en ${plural(todo.reposo.length, 'lote', 'lotes')}` : '';
    }
    if (vista === 'por_medir') {
        const rollos = todo.por_medir.reduce((s, l) => s + l.rollos.length, 0);
        return todo.por_medir.length ? `${plural(rollos, 'rollo', 'rollos')} · ${kilos(todo.por_medir.reduce((s, l) => s + l.kg, 0))} confirmados` : '';
    }
    if (vista === 'cortes') {
        const porCortar = todo.cortes.filter(c => c.estado === 'borrador').length;
        return `${plural(porCortar, 'por cortar', 'por cortar')} · ${todo.cortes.length - porCortar} cortadas en 7 días`;
    }
    const rollos = todo.por_llegar.reduce((s, l) => s + l.rollos.length, 0);
    return todo.por_llegar.length ? `${plural(rollos, 'rollo despachado', 'rollos despachados')} por los proveedores` : '';
}

/** En una sección vacía, el atajo a donde sí hay algo (de reposo a listos, de listos a reposo…). */
function irA(vista: Vista, todo: Record<Vista, unknown[]>, ir: (v: Vista) => void): ReactNode {
    const destino: Partial<Record<Vista, [Vista, string]>> = { listo: ['reposo', 'Ver lo que está en reposo'], reposo: ['por_medir', 'Ver lo que falta medir'] };
    const d = destino[vista];
    if (!d || !todo[d[0]].length) return null;
    return <button type="button" onClick={() => ir(d[0])} className="btn btn-secondary">{d[1]} ({todo[d[0]].length})</button>;
}

function ListaCortes({ cortes, reloj, actual, elegir, separables }: { cortes: OrdenCorte[]; reloj: number; actual: string | null; elegir: (c: string) => void; separables: RolloSeparable[] }) {
    const porCortar = cortes.filter(c => c.estado === 'borrador');
    const cortadas = cortes.filter(c => c.estado === 'cortada');
    const filas = (lista: OrdenCorte[]) => lista.map(c => <FilaCorte key={c.numero} c={c} reloj={reloj} separados={separables.filter(r => r.separadoPara === c.numero).map(r => r.codigo)} elegida={actual === c.numero} onElegir={() => elegir(c.numero)} />);
    return <>
        {porCortar.length > 0 && <li><SeparadorLista>Por cortar</SeparadorLista><ul>{filas(porCortar)}</ul></li>}
        {cortadas.length > 0 && <li><SeparadorLista>Cortadas · últimos 7 días</SeparadorLista><ul>{filas(cortadas)}</ul></li>}
    </>;
}

/**
 * "La pantalla no miente": si el canal en vivo se cae, el cortador lo ve arriba en cualquier
 * ancho (en el riel vertical el indicador es solo un punto). Espera 4 s antes de aparecer para
 * no parpadear en la primera conexión ni en una reconexión rápida.
 */
function CintaConexion({ estado }: { estado: EstadoEnVivo }) {
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        if (estado === 'en_vivo') { setVisible(false); return; }
        const t = setTimeout(() => setVisible(true), 4000);
        return () => clearTimeout(t);
    }, [estado]);
    if (!visible) return null;
    const caido = estado === 'sin_conexion';
    return (
        <p role="status" className={`gh-aparece flex-shrink-0 flex items-center gap-2.5 px-5 py-2.5 text-[15px] font-semibold border-b ${caido ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-900 border-amber-200'}`}>
            <i className={`fi ${caido ? 'fi-rr-wifi-slash' : 'fi-rr-refresh'} leading-none`} aria-hidden="true" />
            {caido ? 'Sin conexión: lo que ves puede estar desactualizado. Reintentando…' : 'Conectando… los cambios aparecerán solos en cuanto vuelva la conexión.'}
        </p>
    );
}

function IndicadorEnVivo({ estado }: { estado: EstadoEnVivo }) {
    const [texto, punto] = estado === 'en_vivo' ? ['En vivo', 'bg-emerald-500'] : estado === 'conectando' ? ['Conectando…', 'bg-amber-400'] : ['Sin conexión', 'bg-rose-500'];
    return (
        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-600 lg:px-0.5" role="status" title={texto}>
            <span className={`w-2 h-2 rounded-full ${punto} ${estado === 'en_vivo' ? 'shadow-[0_0_0_3px_rgb(16_185_129/0.18)]' : ''}`} aria-hidden="true" />
            <span className="hidden lg:inline">{texto}</span>
        </span>
    );
}
