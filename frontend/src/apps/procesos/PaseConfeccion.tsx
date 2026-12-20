import { useEffect, useState } from 'react';
import { Aviso } from '../../compartido/formulario';
import { mensajeDeError } from '../../compartido/api';
import { Muestra, plural } from '../../compartido/formato';
import { pasarAConfeccion, pedirPase, type VistaPase } from './api';

// "Pasar a proceso de confección" (decidido con el dueño el 2026-12-20): la ventana muestra lo
// que va a pasar antes de hacerlo —prendas completas por color y talla según la receta del DXF
// de la ficha, y las piezas que sobran y quedan en el Banco de piezas— y pide confirmarlo.
// Las cuentas son del servidor (helpers/bancoPiezas.js); aquí solo se muestran.

export type EstadoPase =
    | { fase: 'cargando' }
    | { fase: 'lista'; vista: VistaPase }
    | { fase: 'error'; mensaje: string }
    | { fase: 'hecho'; mensaje: string; url: string; numero: string };

export function usePase(idFicha: string) {
    const [estado, setEstado] = useState<EstadoPase>({ fase: 'cargando' });
    const [enviando, setEnviando] = useState(false);
    const [errorEnvio, setErrorEnvio] = useState('');
    useEffect(() => {
        let vivo = true;
        pedirPase(idFicha)
            .then(v => { if (vivo) setEstado({ fase: 'lista', vista: v }); })
            .catch(e => { if (vivo) setEstado({ fase: 'error', mensaje: mensajeDeError(e, 'No se pudo calcular el paso a confección.') }); });
        return () => { vivo = false; };
    }, [idFicha]);
    const confirmar = async (alTerminar: () => void) => {
        setEnviando(true);
        setErrorEnvio('');
        try {
            const r = await pasarAConfeccion(idFicha);
            setEstado({ fase: 'hecho', mensaje: r.mensaje, url: r.orden.url, numero: r.orden.numero });
            alTerminar();
        } catch (e) {
            setErrorEnvio(mensajeDeError(e, 'No se pudo pasar a confección.'));
        } finally {
            setEnviando(false);
        }
    };
    const puede = estado.fase === 'lista' && !estado.vista.motivo && estado.vista.prendas > 0;
    return { estado, enviando, errorEnvio, confirmar, puede };
}

export function PaseConfeccion({ estado, errorEnvio }: { estado: EstadoPase; errorEnvio: string }) {
    if (estado.fase === 'cargando') return <p className="text-sm text-slate-500">Calculando las prendas completas…</p>;
    if (estado.fase === 'error') return <Aviso>{estado.mensaje}</Aviso>;
    if (estado.fase === 'hecho') {
        return (
            <div className="flex flex-col gap-3">
                <Aviso tipo="ok">{estado.mensaje}</Aviso>
                <a href={estado.url} className="inline-flex items-center gap-1 text-sm font-semibold text-gh-primaryHover hover:underline underline-offset-4">
                    Ver la orden {estado.numero}<i className="fi fi-rr-angle-small-right leading-none" aria-hidden="true" />
                </a>
            </div>
        );
    }
    const v = estado.vista;
    if (v.motivo) return <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{v.motivo}</p>;
    const origen = [v.cortes.length ? (v.cortes.length > 1 ? `los cortes ${v.cortes.join(', ')}` : `el corte ${v.cortes[0]}`) : '', v.desdeBanco ? 'el Banco de piezas' : ''].filter(Boolean).join(' y ');
    return (
        <div className="flex flex-col gap-6">
            <section aria-label="Prendas completas" className="flex flex-col gap-3">
                <p className="text-sm text-slate-600">Con las piezas de {origen}, según la receta de la ficha, se arman:</p>
                <p className="text-[26px] font-extrabold leading-none text-slate-900 tabular-nums tracking-[-0.02em]">{plural(v.prendas, 'prenda completa', 'prendas completas')}</p>
                {v.prendas === 0 && <p className="text-sm text-amber-800">Todavía no alcanza para ninguna prenda: falta cortar piezas de alguna tela.</p>}
                <ul className="flex flex-col divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {v.porColor.map(c => (
                        <li key={`${c.color}|${c.talla}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                            <Muestra hex={c.hex} tam="w-4 h-4" />
                            <span className="font-medium text-slate-800">{c.color}</span>
                            <span className="text-slate-500">{c.talla}</span>
                            <span className="ml-auto font-bold text-slate-900 tabular-nums">{c.cantidad.toLocaleString('es-CO')}</span>
                        </li>
                    ))}
                </ul>
            </section>
            <section aria-label="Al Banco de piezas" className="flex flex-col gap-2">
                <h3 className="text-sm font-bold text-slate-900">Al Banco de piezas</h3>
                {v.alBanco.length
                    ? <>
                        <p className="text-xs text-slate-500">Lo que sobra queda guardado con su tela, color y rollo, y se suma solo la próxima vez que esta prenda pase a confección.</p>
                        <ul className="flex flex-wrap gap-2">
                            {v.alBanco.map(b => (
                                <li key={`${b.color}|${b.tela}|${b.pieza}|${b.talla}`} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700 tabular-nums">
                                    <Muestra hex={b.hex} tam="w-3 h-3" />
                                    <span className="font-semibold">{b.pieza}</span>
                                    <span className="text-slate-500">{b.color} · {b.talla} · {b.tela}</span>
                                    <span className="font-bold text-slate-900">{b.cantidad.toLocaleString('es-CO')}</span>
                                </li>
                            ))}
                        </ul>
                    </>
                    : <p className="text-xs text-slate-500">No sobra ninguna pieza.</p>}
            </section>
            {errorEnvio && <Aviso>{errorEnvio}</Aviso>}
        </div>
    );
}
