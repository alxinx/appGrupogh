import { useId, useState, type ReactNode } from 'react';
import { mensajeDeError } from '../../compartido/api';
import { Aviso, Boton, Interruptor } from '../../compartido/formulario';
import { plural } from '../../compartido/formato';
import { Ventana } from '../../compartido/Ventana';
import { guardarTextos, redactarTextos, type Familia, type Textos } from './api';

// Los textos de la web de una familia: se escriben a mano o la IA los redacta a partir de los
// datos básicos. La IA solo llena el borrador; nada se guarda sin que alguien lo lea. Límites y
// reglas del servidor en helpers/textosFamilia.js.

export type Borrador = Textos & { base: string };
export const SIN_TEXTOS: Borrador = { base: '', descripcion: '', metaDescripcion: '', etiquetas: '', frases: {} };
export const hayTextos = (b: Borrador) => [b.base, b.descripcion, b.metaDescripcion, b.etiquetas, ...Object.values(b.frases)].some(t => t.trim());

const META = 160;
const conColor = (texto: string, color: string) => texto.replace(/\{color\}/gi, color.toLowerCase().replace(/\s*\+\s*/g, ' y '));

function Area({ etiqueta, ayuda, filas, ...area }: { etiqueta: string; ayuda?: ReactNode; filas: number } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows'>) {
    const id = useId();
    return (
        <div>
            <label className="label" htmlFor={id}>{etiqueta}</label>
            <textarea id={id} rows={filas} className="field-text w-full resize-y" aria-describedby={ayuda ? `${id}-ayuda` : undefined} {...area} />
            {ayuda && <p id={`${id}-ayuda`} className="mt-1 text-[13px] text-slate-600">{ayuda}</p>}
        </div>
    );
}

export function VentanaTextos({ familia, borrador, onCambio, onCerrar, onGuardado }: {
    familia: Familia; borrador: Borrador; onCambio: (b: Borrador) => void; onCerrar: () => void; onGuardado: (mensaje: string) => void;
}) {
    const [ocupada, setOcupada] = useState<'redactar' | 'guardar' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [reemplazar, setReemplazar] = useState(false);
    const [confirmando, setConfirmando] = useState(false);
    const poner = (cambio: Partial<Borrador>) => { onCambio({ ...borrador, ...cambio }); setConfirmando(false); };

    const colorLargo = familia.colores.reduce((a, c) => (c.nombre.length > a.length ? c.nombre : a), '');
    const largoMeta = conColor(borrador.metaDescripcion.trim(), colorLargo).length;
    const hayQueGuardar = [borrador.descripcion, borrador.metaDescripcion, borrador.etiquetas].some(t => t.trim());

    const redactar = async () => {
        setOcupada('redactar'); setError(null);
        try { onCambio({ ...borrador, ...(await redactarTextos(familia.idFamilia, borrador.base)) }); }
        catch (e) { setError(mensajeDeError(e, 'No se pudo redactar.')); }
        setOcupada(null);
    };
    const guardar = async () => {
        if (reemplazar && !confirmando) return setConfirmando(true);
        setOcupada('guardar'); setError(null);
        const { base: _base, ...textos } = borrador;
        try {
            const { productos } = await guardarTextos(familia.idFamilia, textos, reemplazar);
            onGuardado(productos ? `Textos guardados en ${plural(productos, 'producto', 'productos')}.` : 'Nada cambió: todos ya tenían esos textos.');
        } catch (e) { setError(mensajeDeError(e, 'No se pudieron guardar los textos.')); setConfirmando(false); setOcupada(null); }
    };

    return (
        <Ventana titulo="Textos para la web" subtitulo={familia.nombre} icono="fi-rr-edit" bloqueada={ocupada !== null} onCerrar={onCerrar}
            pie={<>
                <Boton variante="secondary" onClick={onCerrar} disabled={ocupada !== null}>Volver</Boton>
                <Boton variante="danger" onClick={() => void guardar()} disabled={!hayQueGuardar || largoMeta > META || ocupada !== null} cargando={ocupada === 'guardar'} textoCargando="Guardando…">
                    {confirmando ? 'Sí, reemplazar' : 'Guardar textos'}
                </Boton>
            </>}>
            <fieldset disabled={ocupada !== null} className="flex flex-col gap-6">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex flex-col gap-3">
                    <Area etiqueta="Datos básicos de la prenda" filas={2} maxLength={1500} value={borrador.base} onChange={e => poner({ base: e.target.value })}
                        placeholder="Ej.: corset en bengalina, con varillas, cierre atrás, talla única"
                        ayuda="La IA solo usa lo que escribas aquí: tela, detalles, cierre, largo, tallas." />
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <Boton variante="secondary" icono="fi-rr-magic-wand" onClick={() => void redactar()} disabled={borrador.base.trim().length < 10} cargando={ocupada === 'redactar'} textoCargando="Redactando…">Redactar con IA</Boton>
                        {hayQueGuardar && <span className="text-[13px] text-slate-600">Redactar de nuevo cambia lo que hay abajo.</span>}
                    </div>
                </div>
                <Aviso>{error}</Aviso>
                <Area etiqueta="Descripción" filas={5} maxLength={3000} value={borrador.descripcion} onChange={e => poner({ descripcion: e.target.value })}
                    ayuda={<>Se lee en la ficha del producto. Donde escribas <b>{'{color}'}</b> sale el color de cada uno.</>} />
                <Area etiqueta="Meta descripción" filas={2} value={borrador.metaDescripcion} onChange={e => poner({ metaDescripcion: e.target.value })}
                    ayuda={<span className={largoMeta > META ? 'font-semibold text-rose-700' : ''}>Es lo que muestran Google y las redes. {largoMeta} de {META} caracteres con el color más largo.</span>} />
                <Area etiqueta="Etiquetas" filas={2} value={borrador.etiquetas} onChange={e => poner({ etiquetas: e.target.value })}
                    ayuda="Separadas por comas. Sirven para el buscador de la tienda; a cada producto se le agrega la de su color." />
                <div>
                    <h3 className="label">Una frase por color (opcional)</h3>
                    <p className="text-[13px] text-slate-600 mb-2">Va al final de la descripción de ese color.</p>
                    <ul className="flex flex-col gap-2">
                        {familia.colores.map(c => (
                            <li key={c.idColor} className="grid sm:grid-cols-[9rem_1fr] sm:items-center gap-x-3 gap-y-1">
                                <span className="text-sm font-semibold text-slate-700">{c.nombre}</span>
                                <input className="field-text w-full" maxLength={300} aria-label={`Frase de ${c.nombre}`} value={borrador.frases[c.idColor] ?? ''}
                                    onChange={e => poner({ frases: { ...borrador.frases, [c.idColor]: e.target.value } })} />
                            </li>
                        ))}
                    </ul>
                </div>
                <div className="border-t border-slate-200 pt-4 flex flex-col gap-2">
                    <Interruptor etiqueta="Reemplazar los textos que ya existen" activo={reemplazar} onCambio={v => { setReemplazar(v); setConfirmando(false); }} />
                    <p className={`text-[13px] text-pretty ${confirmando ? 'font-semibold text-rose-700' : 'text-slate-600'}`} role={confirmando ? 'alert' : undefined}>
                        {confirmando ? `Se borran los textos actuales de ${plural(familia.textos.productos, 'producto', 'productos')} y no se pueden recuperar. ¿Reemplazar?`
                            : reemplazar ? 'Cambia los textos de todos los productos de la familia.' : 'Apagado: solo se llenan los productos que no tienen texto.'}
                    </p>
                </div>
            </fieldset>
        </Ventana>
    );
}
