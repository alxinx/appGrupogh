import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { mensajeDeError } from '../../compartido/api';
import { Aviso, Boton, Interruptor } from '../../compartido/formulario';
import { Muestra, plural } from '../../compartido/formato';
import { Bloque, CabeceraDetalle, Detalle, DetalleVacio } from '../../compartido/ListaDetalle';
import { Presencia } from '../../compartido/movimiento';
import { Ventana } from '../../compartido/Ventana';
import { cambiarWeb, elegirPrincipal, moverFoto, pedirFamilia, quitarFoto, subirFoto, type ColorFamilia, type Familia, type FamiliaLista, type FotoGuardada } from './api';
import { SIN_TEXTOS, VentanaTextos, hayTextos, type Borrador } from './VentanaTextos';
import { colorDeArchivo } from './colorDeArchivo';

// Una familia abierta: arriba las fotos sin color, abajo sus colores. Se toca una foto y luego
// el color (o se arrastra) y queda elegida la siguiente; las que traen el color en el nombre
// del archivo se ponen solas. Nada se sube hasta "Guardar": cada foto va en su propio envío, y
// la que falle se queda en su color para reintentar.

type FotoNueva = { id: string; archivo: File; url: string; idColor: number | null; porNombre: boolean; error: string | null; principal: boolean };

const TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
const COLORES_A_LA_VEZ = 3;
const TIPO_ARRASTRE = 'application/x-foto-familia';        // una foto nueva: su id
const TIPO_GUARDADA = 'application/x-foto-guardada';       // una ya guardada: { idColor, nombre }
const tono = (tonos: string[]) => (tonos.length > 1 ? `linear-gradient(90deg, ${tonos[0]} 50%, ${tonos[1]} 50%)` : tonos[0] ?? null);
const arrastrar = (e: DragEvent, tipo: string, valor: string) => {
    e.dataTransfer.setData(tipo, valor);
    e.dataTransfer.effectAllowed = 'move';
};

export function PanelFamilia({ idFamilia, siguiente, onSinGuardar, onGuardado, onVolver, onSiguiente }: {
    idFamilia: string; siguiente: FamiliaLista | null; onSinGuardar: (hay: boolean) => void;
    onGuardado: () => Promise<void>; onVolver: () => void; onSiguiente: () => void;
}) {
    const [familia, setFamilia] = useState<Familia | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [aviso, setAviso] = useState<string | null>(null);
    const [hecho, setHecho] = useState<string | null>(null);
    const [fotos, setFotos] = useState<FotoNueva[]>([]);
    const [elegida, setElegida] = useState<string | null>(null);
    const [progreso, setProgreso] = useState<{ van: number; total: number } | null>(null);
    const [porQuitar, setPorQuitar] = useState<{ color: ColorFamilia; foto: FotoGuardada } | null>(null);
    const [cambiando, setCambiando] = useState(false);
    const [publicarAlGuardar, setPublicarAlGuardar] = useState(false);
    const [textos, setTextos] = useState<Borrador>(SIN_TEXTOS);   // vive aquí: cerrar la ventana no lo pierde
    const [editandoTextos, setEditandoTextos] = useState(false);
    const [encima, setEncima] = useState<number | 'panel' | null>(null);   // dónde se está soltando
    const selector = useRef<HTMLInputElement>(null);
    const colorDelSelector = useRef<number | null>(null);

    const cargar = useCallback(async () => {
        try { setFamilia(await pedirFamilia(idFamilia)); setError(null); }
        catch (e) { setError(mensajeDeError(e, 'No se pudo cargar la familia.')); }
    }, [idFamilia]);
    useEffect(() => { void cargar(); }, [cargar]);
    useEffect(() => { onSinGuardar(fotos.length > 0 || hayTextos(textos)); }, [fotos.length, textos, onSinGuardar]);

    // Las vistas previas ocupan memoria hasta que se sueltan.
    const vivas = useRef<FotoNueva[]>([]);
    vivas.current = fotos;
    useEffect(() => () => vivas.current.forEach(f => URL.revokeObjectURL(f.url)), []);

    const sinColor = fotos.filter(f => f.idColor === null);
    const conColor = fotos.filter(f => f.idColor !== null);
    const guardando = progreso !== null || cambiando;
    const productos = useMemo(() => {
        const ids = new Set(fotos.map(f => f.idColor));
        return (familia?.colores || []).filter(c => ids.has(c.idColor)).reduce((s, c) => s + c.productos, 0);
    }, [fotos, familia]);

    const agregar = (archivos: File[], idColor: number | null = null) => {
        if (!familia || guardando || !archivos.length) return;
        const validos = archivos.filter(a => TIPOS.includes(a.type));
        const otros = archivos.filter(a => !TIPOS.includes(a.type));
        setAviso(otros.length ? `No se agregó ${otros.slice(0, 3).map(a => a.name).join(', ')}${otros.length > 3 ? ` y ${otros.length - 3} más` : ''}: usa JPG, PNG o WebP.` : null);
        setHecho(null);
        const nuevas = validos.map((archivo): FotoNueva => {
            const porArchivo = idColor === null ? colorDeArchivo(archivo.name, familia.nombre, familia.colores, familia.catalogoColores) : null;
            return { id: crypto.randomUUID(), archivo, url: URL.createObjectURL(archivo), idColor: idColor ?? porArchivo, porNombre: porArchivo !== null, error: null, principal: false };
        });
        setFotos(f => [...f, ...nuevas]);
        setElegida(e => e ?? nuevas.find(f => f.idColor === null)?.id ?? null);
    };
    const poner = (id: string, idColor: number | null) => {
        if (guardando) return;
        setFotos(fs => fs.map(f => (f.id === id ? { ...f, idColor, porNombre: false, error: null, principal: false } : f)));
        // La siguiente sin color queda elegida: se asigna una tras otra sin volver a tocar.
        const i = sinColor.findIndex(f => f.id === id);
        const resto = sinColor.filter(f => f.id !== id);
        setElegida(idColor === null ? id : (resto[i] ?? resto[0])?.id ?? null);
    };
    // La principal de un color: una nueva se marca y viaja al guardar; una guardada cambia ya.
    const marcarNueva = (f: FotoNueva) => setFotos(fs => fs.map(x => (x.idColor === f.idColor ? { ...x, principal: x.id === f.id } : x)));
    const cambiarGuardada = async (accion: () => Promise<unknown>, respaldo: string) => {
        setAviso(null); setHecho(null); setCambiando(true);
        try { await accion(); await Promise.all([cargar(), onGuardado()]); }
        catch (e) { setAviso(mensajeDeError(e, respaldo)); }
        setCambiando(false);
    };
    const marcarGuardada = (c: ColorFamilia, foto: FotoGuardada) => cambiarGuardada(async () => {
        if (!foto.principal || foto.tallas.length < c.productos) await elegirPrincipal(idFamilia, c.idColor, foto.nombre);
        setFotos(fs => fs.map(x => (x.idColor === c.idColor ? { ...x, principal: false } : x)));
    }, 'No se pudo cambiar la principal.');
    const publicar = (c: ColorFamilia, si: boolean) => cambiarGuardada(async () => {
        const { productos: n } = await cambiarWeb(idFamilia, c.idColor, si);
        setHecho(`${c.nombre}: ${plural(n, si ? 'talla publicada' : 'talla retirada', si ? 'tallas publicadas' : 'tallas retiradas')}.`);
    }, 'No se pudo cambiar la publicación.');
    // Se arrastró a un color: una nueva cambia aquí; una guardada, en el servidor de una vez.
    const soltarEn = (idColor: number, datos: DataTransfer) => {
        const id = datos.getData(TIPO_ARRASTRE), guardada = datos.getData(TIPO_GUARDADA);
        if (id) {
            if (fotos.find(f => f.id === id)?.idColor !== idColor) poner(id, idColor);
        } else if (guardada && !guardando) {
            const { idColor: origen, nombre } = JSON.parse(guardada);
            if (origen !== idColor) void cambiarGuardada(() => moverFoto(idFamilia, origen, idColor, nombre), 'No se pudo mover la foto.');
        }
    };
    const descartar = (id: string) => {
        const f = fotos.find(x => x.id === id);
        if (f) URL.revokeObjectURL(f.url);
        setFotos(fs => fs.filter(x => x.id !== id));
        setElegida(e => (e === id ? sinColor.find(x => x.id !== id)?.id ?? null : e));
    };
    const abrirSelector = (idColor: number | null) => { colorDelSelector.current = idColor; selector.current?.click(); };

    const alArrastrar = (donde: number | 'panel') => ({
        onDragOver: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); setEncima(donde); },
        onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setEncima(null); },
        onDrop: (e: DragEvent) => {
            e.preventDefault(); e.stopPropagation(); setEncima(null);
            const idColor = donde === 'panel' ? null : donde;
            const deAqui = [TIPO_ARRASTRE, TIPO_GUARDADA].some(t => e.dataTransfer.types.includes(t));
            if (deAqui) { if (idColor !== null) soltarEn(idColor, e.dataTransfer); }
            else agregar([...e.dataTransfer.files], idColor);
        }
    });

    const guardar = async (seguir: boolean) => {
        const cola = [...new Set(conColor.map(f => f.idColor as number))].map(idColor => ({ idColor, suyas: conColor.filter(f => f.idColor === idColor) }));
        const guardadas = new Set<string>();
        const sinPublicar: string[] = [];
        let van = 0;
        setHecho(null); setAviso(null);
        setFotos(fs => fs.map(f => ({ ...f, error: null })));
        setProgreso({ van, total: conColor.length });
        // Varios colores a la vez; dentro de un color, en orden: la primera queda de principal.
        await Promise.all(Array.from({ length: COLORES_A_LA_VEZ }, async () => {
            for (let turno = cola.shift(); turno; turno = cola.shift()) {
                const { idColor, suyas } = turno;
                for (const f of suyas) {
                    try {
                        await subirFoto(idFamilia, idColor, f.id, f.archivo, f.principal);
                        guardadas.add(f.id);
                    } catch (e) {
                        const mensaje = mensajeDeError(e, 'No se pudo subir.');
                        setFotos(fs => fs.map(x => (x.id === f.id ? { ...x, error: mensaje } : x)));
                    }
                    setProgreso({ van: ++van, total: conColor.length });
                }
                if (publicarAlGuardar && suyas.every(f => guardadas.has(f.id))) {
                    try { await cambiarWeb(idFamilia, idColor, true); }
                    catch (e) { sinPublicar.push(`${familia!.colores.find(c => c.idColor === idColor)!.nombre}: ${mensajeDeError(e, 'no se pudo publicar.')}`); }
                }
            }
        }));
        // Las guardadas salen cuando ya llegó la lista nueva: la miniatura no parpadea.
        await Promise.all([cargar(), onGuardado()]);
        conColor.forEach(f => { if (guardadas.has(f.id)) URL.revokeObjectURL(f.url); });
        setFotos(fs => fs.filter(f => !guardadas.has(f.id)));
        setProgreso(null);
        const fallas = conColor.length - guardadas.size;
        if (!fallas) setHecho(`${plural(van, 'foto guardada', 'fotos guardadas')}${publicarAlGuardar && !sinPublicar.length ? ' y en la web' : ''}.`);
        if (sinPublicar.length) setAviso(`Las fotos quedaron guardadas, pero no se publicó ${sinPublicar.join(' ')}`);
        if (seguir && !fallas && !sinPublicar.length && !hayTextos(textos)) onSiguiente();
    };

    if (error && !familia) {
        return <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8" role="alert"><p className="text-[15px] text-slate-700">{error}</p><Boton variante="secondary" onClick={() => void cargar()}>Reintentar</Boton></div>;
    }
    if (!familia) return <DetalleVacio icono="fi-rr-picture" texto="Cargando los colores…" />;

    const faltan = familia.colores.filter(c => c.sinFoto > 0 && !conColor.some(f => f.idColor === c.idColor)).length;
    const conFallas = conColor.filter(f => f.error).length;
    return (
        <div className="relative flex-1 min-h-0 flex flex-col" {...alArrastrar('panel')}>
            <input ref={selector} type="file" accept={TIPOS.join(',')} multiple className="hidden" aria-label="Elegir fotos"
                onChange={e => { agregar([...(e.target.files || [])], colorDelSelector.current); e.target.value = ''; }} />
            <Detalle clave={idFamilia} onVolver={onVolver} volverTexto="Familias"
                cabecera={<CabeceraDetalle inicio={null} titulo={familia.nombre}
                    contexto={faltan ? `${plural(faltan, 'color', 'colores')} sin foto de ${familia.colores.length}` : 'Todos los colores tienen foto'} />}
                pie={fotos.length > 0 || siguiente ? <>
                    <p className="mr-auto text-sm text-slate-600 tabular-nums" role="status">
                        {progreso ? `Subiendo ${Math.min(progreso.van + 1, progreso.total)} de ${progreso.total}…`
                            : conFallas ? <span className="font-semibold text-rose-700">{plural(conFallas, 'foto no se subió', 'fotos no se subieron')}. Guarda otra vez para reintentar.</span>
                            : sinColor.length ? <span className="font-semibold text-amber-800">{plural(sinColor.length, 'foto', 'fotos')} sin color</span>
                            : conColor.length ? <><b className="text-slate-900">{plural(conColor.length, 'foto', 'fotos')}</b> para {plural(productos, 'producto', 'productos')}</>
                            : hecho && <span className="font-semibold text-emerald-700">{hecho}</span>}
                    </p>
                    {fotos.length > 0
                        ? <>
                            <Interruptor etiqueta="Publicar al guardar" activo={publicarAlGuardar} onCambio={setPublicarAlGuardar} deshabilitado={guardando} />
                            <Boton variante={siguiente && !sinColor.length ? 'secondary' : 'danger'} onClick={() => void guardar(false)} disabled={!conColor.length || guardando}>Guardar</Boton>
                            {siguiente && !sinColor.length && <Boton variante="danger" onClick={() => void guardar(true)} cargando={guardando} textoCargando="Guardando…">Guardar y seguir</Boton>}
                        </>
                        : siguiente && <Boton variante="secondary" onClick={onSiguiente}>Siguiente: {siguiente.nombre}</Boton>}
                </> : undefined}>

                <div className="flex flex-col gap-3">
                    {fotos.length === 0 || sinColor.length === 0
                        ? <button type="button" onClick={() => abrirSelector(null)} disabled={guardando}
                            className={`w-full rounded-2xl border-2 border-dashed px-6 cursor-pointer flex items-center justify-center gap-4 text-left transition-[background-color,border-color] duration-150 disabled:opacity-50
                                ${fotos.length ? 'py-4' : 'py-9'} ${encima === 'panel' ? 'border-gh-primaryHover bg-gh-primarySoft' : 'border-slate-300 bg-slate-50 hover:border-gh-primary hover:bg-gh-primarySoft/40'}`}>
                            <i className="fi fi-rr-cloud-upload-alt text-2xl leading-none text-gh-primaryHover" aria-hidden="true" />
                            <span>
                                <span className="block text-[15px] font-semibold text-slate-900">{fotos.length ? 'Agregar más fotos' : 'Suelta aquí todas las fotos de la familia'}</span>
                                {!fotos.length && <span className="block text-[13px] text-slate-600">o toca para elegirlas. Si el archivo trae el color en el nombre, se pone sola.</span>}
                            </span>
                        </button>
                        : <section aria-label="Fotos sin color">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 mb-2.5">
                                <h3 className="text-[17px] font-bold tracking-[-0.01em]">¿De qué color es?</h3>
                                <p className="text-[13px] text-slate-600">Toca el color de la foto marcada, o arrástrala.</p>
                            </div>
                            <ul className={`flex gap-2.5 overflow-x-auto overscroll-x-contain rounded-2xl border p-3 ${encima === 'panel' ? 'border-gh-primaryHover bg-gh-primarySoft' : 'border-slate-200 bg-slate-50'}`}>
                                {sinColor.map(f => (
                                    <li key={f.id} className="relative flex-shrink-0">
                                        <button type="button" onClick={() => setElegida(f.id)} aria-pressed={f.id === elegida} title={f.archivo.name}
                                            draggable onDragStart={e => { arrastrar(e, TIPO_ARRASTRE, f.id); setElegida(f.id); }} onDragEnd={() => setEncima(null)}
                                            className={`block rounded-xl overflow-hidden cursor-grab active:cursor-grabbing outline-offset-2 transition-opacity duration-150 ${f.id === elegida ? 'outline-3 outline-gh-primaryHover' : 'opacity-70 hover:opacity-100'}`}>
                                            <img src={f.url} alt={f.archivo.name} draggable={false} className="h-36 w-28 object-cover bg-slate-200" />
                                        </button>
                                        <BotonFoto etiqueta={`Descartar ${f.archivo.name}`} onClick={() => descartar(f.id)} />
                                    </li>
                                ))}
                                <li className="flex-shrink-0">
                                    <button type="button" onClick={() => abrirSelector(null)}
                                        className="h-36 w-28 rounded-xl border-2 border-dashed border-slate-300 bg-white text-[13px] font-semibold text-slate-600 flex flex-col items-center justify-center gap-1.5 cursor-pointer hover:border-gh-primary">
                                        <i className="fi fi-rr-plus leading-none" aria-hidden="true" />Agregar
                                    </button>
                                </li>
                            </ul>
                        </section>}
                    <Aviso>{aviso}</Aviso>
                </div>

                <Bloque titulo="Colores" lado={<p className="text-[13px] text-slate-600">La foto con estrella es la que se ve en el catálogo. Arrastra una foto para cambiarla de color.</p>}>
                    <ul className="grid gap-2.5 grid-cols-1 sm:grid-cols-2">
                        {familia.colores.map(c => {
                            const nuevas = conColor.filter(f => f.idColor === c.idColor);
                            const marcada = nuevas.find(f => f.principal);
                            // Sin elegir ninguna, en un color sin fotos la primera queda de principal.
                            const principalNueva = marcada ?? (c.fotos.length ? undefined : nuevas[0]);
                            const activo = encima === c.idColor;
                            return (
                                <li key={c.idColor} {...alArrastrar(c.idColor)}
                                    className={`rounded-2xl border transition-[background-color,border-color] duration-150 ${activo ? 'border-gh-primaryHover bg-gh-primarySoft' : 'border-slate-200 bg-white'}`}>
                                    <button type="button" disabled={guardando} onClick={() => (elegida ? poner(elegida, c.idColor) : abrirSelector(c.idColor))}
                                        aria-label={elegida ? `Poner la foto marcada en ${c.nombre}` : `Subir fotos de ${c.nombre}`}
                                        className="w-full min-h-16 rounded-2xl px-3.5 py-3 flex items-center gap-3 text-left cursor-pointer transition-[background-color,transform] duration-150 hover:bg-gh-primarySoft/50 active:scale-[0.985] disabled:cursor-default">
                                        <Muestra hex={tono(c.tonos)} tam="w-10 h-10" />
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-[15px] font-semibold text-slate-900 truncate">{c.nombre}</span>
                                            <span className="block text-[13px] text-slate-600 truncate">{c.tallas.join(', ')}</span>
                                        </span>
                                        <EstadoColor color={c} nuevas={nuevas.length} />
                                    </button>
                                    {(c.fotos.length > 0 || nuevas.length > 0) && (
                                        <ul className="flex flex-wrap gap-2 px-3.5 pb-3.5">
                                            {nuevas.map(f => (
                                                <li key={f.id} className="relative gh-aparece w-16">
                                                    <img src={f.url} alt={`Foto nueva de ${c.nombre}`} title={f.error ?? f.archivo.name}
                                                        draggable={!guardando} onDragStart={e => arrastrar(e, TIPO_ARRASTRE, f.id)} onDragEnd={() => setEncima(null)}
                                                        className={`cursor-grab active:cursor-grabbing h-20 w-16 rounded-lg object-cover bg-slate-200 outline-2 outline-offset-1 ${f.error ? 'outline-rose-600' : 'outline-gh-primary'}`} />
                                                    {!guardando && <BotonFoto etiqueta={`Quitar ${f.archivo.name} de ${c.nombre}`} onClick={() => poner(f.id, null)} />}
                                                    <Estrella color={c.nombre} activa={f === principalNueva} bloqueada={guardando} onClick={() => marcarNueva(f)} />
                                                    {f.porNombre && !f.error && <span className="block mt-1.5 text-[11px] leading-tight text-slate-600">Por nombre</span>}
                                                </li>
                                            ))}
                                            {c.fotos.map(f => (
                                                <li key={f.nombre} className="relative w-16">
                                                    <img src={f.url} alt={`Foto de ${c.nombre}`} loading="lazy"
                                                        draggable={!guardando} onDragStart={e => arrastrar(e, TIPO_GUARDADA, JSON.stringify({ idColor: c.idColor, nombre: f.nombre }))} onDragEnd={() => setEncima(null)}
                                                        className="cursor-grab active:cursor-grabbing h-20 w-16 rounded-lg object-cover bg-slate-200" />
                                                    {!guardando && <BotonFoto etiqueta={`Quitar esta foto de ${c.nombre}`} onClick={() => setPorQuitar({ color: c, foto: f })} />}
                                                    <Estrella color={c.nombre} activa={f.principal && !marcada} bloqueada={guardando} onClick={() => void marcarGuardada(c, f)} />
                                                    {f.tallas.length < c.productos && <span className="block mt-1.5 text-[11px] leading-tight text-slate-600 truncate" title={f.tallas.join(', ')}>Solo {f.tallas.join(', ')}</span>}
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                    <EnLaWeb color={c} bloqueado={guardando} onCambio={si => void publicar(c, si)} />
                                    {nuevas.find(f => f.error) && <p className="px-3.5 pb-3 text-[13px] text-rose-700" role="alert">{nuevas.find(f => f.error)!.error}</p>}
                                </li>
                            );
                        })}
                    </ul>
                </Bloque>

                <Bloque titulo="Textos para la web" lado={<Boton variante="secondary" icono="fi-rr-edit" onClick={() => setEditandoTextos(true)}>{hayTextos(textos) ? 'Seguir con el borrador' : 'Escribir textos'}</Boton>}>
                    <p className="text-[15px] text-slate-700 text-pretty">{faltantesDeTexto(familia)}</p>
                </Bloque>
            </Detalle>
            <Presencia valor={editandoTextos}>{() => (
                <VentanaTextos familia={familia} borrador={textos} onCambio={setTextos} onCerrar={() => setEditandoTextos(false)}
                    onGuardado={mensaje => { setTextos(SIN_TEXTOS); setEditandoTextos(false); setHecho(mensaje); void cargar(); }} />
            )}</Presencia>
            <Presencia valor={porQuitar}>{({ color, foto }) => (
                <VentanaQuitar idFamilia={idFamilia} color={color} foto={foto} onCerrar={() => setPorQuitar(null)}
                    onHecho={() => { setPorQuitar(null); void cargar(); void onGuardado(); }} />
            )}</Presencia>
        </div>
    );
}

function faltantesDeTexto({ textos: t }: Familia) {
    const faltan = ([['descripción', t.sinDescripcion], ['meta descripción', t.sinMeta], ['etiquetas', t.sinEtiquetas]] as const)
        .filter(([, n]) => n > 0).map(([que, n]) => `${que} en ${n}`);
    return faltan.length ? `Falta ${faltan.join(', ')} de ${plural(t.productos, 'producto', 'productos')}. Se escriben una vez para toda la familia.` : 'Todos los productos tienen sus textos.';
}

/** Publica o retira todas las tallas de un color. Con solo unas publicadas, prenderlo completa. */
function EnLaWeb({ color: c, bloqueado, onCambio }: { color: ColorFamilia; bloqueado: boolean; onCambio: (si: boolean) => void }) {
    const completo = c.activos > 0 && c.enWeb === c.activos;
    const impedido = !c.activos ? 'Sin productos activos' : c.faltaWeb.length ? `Falta ${c.faltaWeb.join(', ')}` : null;
    const parcial = c.enWeb > 0 && !completo;
    return (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 py-2.5 border-t border-slate-100">
            <Interruptor etiqueta="En la web" ayuda={`${c.nombre} en la web`} activo={completo} deshabilitado={bloqueado || (!completo && !!impedido)} onCambio={onCambio} />
            <span className="flex items-center gap-2 text-[13px] text-slate-600">
                {parcial && <>{c.enWeb} de {c.activos} tallas <button type="button" disabled={bloqueado} onClick={() => onCambio(false)} className="font-semibold text-pink-700 underline underline-offset-2 cursor-pointer disabled:opacity-50">Retirar</button></>}
                {impedido && <span className={c.enWeb ? 'font-semibold text-amber-800' : ''}>{impedido}</span>}
            </span>
        </div>
    );
}

function EstadoColor({ color, nuevas }: { color: ColorFamilia; nuevas: number }) {
    if (nuevas) return <span className="flex-shrink-0 text-[13px] font-semibold text-pink-700">{plural(nuevas, 'nueva', 'nuevas')}</span>;
    if (!color.sinFoto) return <i className="fi fi-rr-check flex-shrink-0 leading-none text-emerald-600" role="img" aria-label="Con foto" />;
    return <span className="flex-shrink-0 text-[13px] font-semibold text-amber-800">{color.sinFoto === color.productos ? 'Sin foto' : plural(color.sinFoto, 'talla sin foto', 'tallas sin foto')}</span>;
}

/** La equis en la esquina de una miniatura; el área de toque es mayor que el círculo. */
const BotonFoto = ({ etiqueta, onClick }: { etiqueta: string; onClick: () => void }) => (
    <button type="button" onClick={onClick} aria-label={etiqueta} title={etiqueta}
        className="group absolute -top-2.5 -right-2.5 w-9 h-9 flex items-center justify-center cursor-pointer">
        <span className="w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center ring-2 ring-white group-hover:bg-rose-600 transition-colors duration-150">
            <i className="fi fi-rr-cross-small text-sm leading-none" aria-hidden="true" />
        </span>
    </button>
);

/** La estrella de la principal: la foto que se ve en el catálogo y en los listados. */
const Estrella = ({ color, activa, bloqueada, onClick }: { color: string; activa: boolean; bloqueada: boolean; onClick: () => void }) => {
    const etiqueta = activa ? `Es la principal de ${color}` : `Usar como principal de ${color}`;
    return (
        <button type="button" onClick={onClick} disabled={bloqueada} aria-pressed={activa} aria-label={etiqueta} title={etiqueta}
            className="group absolute top-[52px] -left-2 w-9 h-9 flex items-center justify-center cursor-pointer disabled:cursor-default">
            <span className={`w-6 h-6 rounded-full flex items-center justify-center ring-2 ring-white transition-colors duration-150 ${activa ? 'bg-amber-400 text-slate-900' : 'bg-white/90 text-slate-600 group-hover:bg-amber-100 group-hover:text-slate-900'}`}>
                <i className="fi fi-rr-star text-xs leading-none" aria-hidden="true" />
            </span>
        </button>
    );
};

function VentanaQuitar({ idFamilia, color, foto, onCerrar, onHecho }: { idFamilia: string; color: ColorFamilia; foto: FotoGuardada; onCerrar: () => void; onHecho: () => void }) {
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const quitar = async () => {
        setGuardando(true); setError(null);
        try { await quitarFoto(idFamilia, color.idColor, foto.nombre); onHecho(); }
        catch (e) { setError(mensajeDeError(e, 'No se pudo quitar la foto.')); setGuardando(false); }
    };
    return (
        <Ventana titulo={`Quitar foto de ${color.nombre}`} icono="fi-rr-trash" bloqueada={guardando} onCerrar={onCerrar}
            pie={<><Boton variante="secondary" onClick={onCerrar} disabled={guardando}>Volver</Boton><Boton variante="danger" onClick={() => void quitar()} cargando={guardando} textoCargando="Quitando…">Quitar foto</Boton></>}>
            <div className="flex items-center gap-5">
                <img src={foto.url} alt="" className="h-40 w-32 rounded-xl object-cover bg-slate-200" />
                <p className="text-[15px] text-slate-700 text-pretty">Se quita de {plural(foto.tallas.length, 'producto', 'productos')} ({foto.tallas.join(', ')}). No se puede deshacer.</p>
            </div>
            <Aviso>{error}</Aviso>
        </Ventana>
    );
}
