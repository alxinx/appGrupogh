import { useEffect, useRef, useState } from 'react';
import type { Punto } from './coordenadas';

// El mapa de Google con el pin del taller: se arrastra, o se toca el mapa para moverlo. La
// clave es la de navegador (GOOGLE_MAPS_BROWSER_KEY), restringida al dominio del panel. Sin
// clave no se dibuja: el taller se ubica pegando sus coordenadas (coordenadas.ts).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Google = any;
declare global { interface Window { google?: Google; __mapaListo?: () => void } }

let cargando: Promise<Google> | null = null;
function cargarGoogle(clave: string): Promise<Google> {
    if (window.google?.maps) return Promise.resolve(window.google);
    if (!cargando) {
        cargando = new Promise((resolver, rechazar) => {
            window.__mapaListo = () => resolver(window.google);
            const s = document.createElement('script');
            s.src = `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key: clave, callback: '__mapaListo', language: 'es', region: 'CO', loading: 'async' })}`;
            s.async = true;
            s.onerror = () => { cargando = null; rechazar(new Error('No cargó el mapa')); };
            document.head.appendChild(s);
        });
    }
    return cargando;
}

export function Mapa({ clave, pin, referencia, onMover, alto = 'h-[360px]' }: {
    clave: string; pin: Punto | null; referencia: Punto | null; onMover: (p: Punto) => void; alto?: string;
}) {
    const caja = useRef<HTMLDivElement>(null);
    const mapa = useRef<Google>(null);
    const marcador = useRef<Google>(null);
    const mover = useRef(onMover);
    const [error, setError] = useState(false);
    useEffect(() => { mover.current = onMover; }, [onMover]);

    useEffect(() => {
        let vivo = true;
        cargarGoogle(clave).then((g) => {
            if (!vivo || !caja.current || mapa.current) return;
            mapa.current = new g.maps.Map(caja.current, {
                center: { lat: 6.2442, lng: -75.5812 }, zoom: 13, streetViewControl: false, mapTypeControl: false, fullscreenControl: false, clickableIcons: false
            });
            marcador.current = new g.maps.Marker({ map: mapa.current, draggable: true, visible: false });
            marcador.current.addListener('dragend', (e: Google) => mover.current({ latitud: e.latLng.lat(), longitud: e.latLng.lng() }));
            mapa.current.addListener('click', (e: Google) => mover.current({ latitud: e.latLng.lat(), longitud: e.latLng.lng() }));
        }).catch(() => { if (vivo) setError(true); });
        return () => { vivo = false; };
    }, [clave]);

    // Lleva el pin y el encuadre al taller elegido (o al centro de su municipio, sin pin).
    useEffect(() => {
        const ubicar = () => {
            if (!mapa.current) return void setTimeout(ubicar, 150);
            const destino = pin || referencia;
            if (pin) { marcador.current.setPosition({ lat: pin.latitud, lng: pin.longitud }); marcador.current.setVisible(true); }
            else marcador.current.setVisible(false);
            if (destino) { mapa.current.panTo({ lat: destino.latitud, lng: destino.longitud }); mapa.current.setZoom(pin ? 17 : 13); }
        };
        ubicar();
    }, [pin, referencia]);

    if (error) {
        return <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="alert">No cargó el mapa. Revisa la conexión o la clave del mapa; mientras tanto, pega las coordenadas abajo.</p>;
    }
    return <div ref={caja} className={`${alto} w-full rounded-2xl border border-slate-200 bg-slate-100`} role="application" aria-label="Mapa: arrastra el pin o toca el lugar del taller" />;
}
