import { useEffect, useRef, useState } from 'react';

// Canal en vivo de una app (SSE, helpers/sseManager.js abrirCanalSse): cada evento del tipo
// pedido llama a `alCambiar`, que vuelve a pedir los datos (los eventos no traen datos). La
// sesión es la cookie httpOnly, que EventSource manda sola por ser del mismo origen: ningún
// token pasa por este código.
//
// El servidor cierra el canal a los 30 min para revisar la sesión otra vez; EventSource
// reconecta solo. Si el servidor lo rechaza (sesión vencida), el navegador lo deja CERRADO:
// ahí se llama `alCaer` (la app pregunta la sesión) y se reintenta a los 5 s.
export type EstadoEnVivo = 'conectando' | 'en_vivo' | 'sin_conexion';

export function useEnVivo(url: string, evento: string, alCambiar: () => void, alCaer?: () => void): EstadoEnVivo {
    const [estado, setEstado] = useState<EstadoEnVivo>('conectando');
    const llamadas = useRef({ alCambiar, alCaer });
    llamadas.current = { alCambiar, alCaer };

    useEffect(() => {
        let fuente: EventSource | null = null;
        let reintento: ReturnType<typeof setTimeout> | undefined;
        let vivo = true;
        const abrir = () => {
            fuente = new EventSource(url);
            fuente.addEventListener('conectado', () => setEstado('en_vivo'));
            fuente.addEventListener(evento, () => llamadas.current.alCambiar());
            fuente.onerror = () => {
                if (!vivo || !fuente) return;
                if (fuente.readyState === EventSource.CLOSED) {
                    setEstado('sin_conexion');
                    fuente.close();
                    llamadas.current.alCaer?.();
                    reintento = setTimeout(abrir, 5000);
                } else setEstado('conectando');
            };
        };
        abrir();
        return () => { vivo = false; clearTimeout(reintento); fuente?.close(); };
    }, [url, evento]);

    return estado;
}

// ── Una app montada dentro del panel (Pug) ──────────────────────────────────────────────
// Usa la conexión en vivo que el panel ya abrió (`window.adminSSE`, src/js/sseCompartido.js:
// una sola por navegador, compartida entre pestañas) en vez de abrir otra: cada EventSource
// ocupa para siempre una de las 6 conexiones que Chrome permite por dominio en HTTP/1.1. El
// menú del panel (adminAlertas.js, un script clásico) la instala antes de que corra la app.
// Varios avisos seguidos (un despiece de 10 rollos) se juntan en una sola recarga.
type CanalPanel = { on(evento: string, handler: () => void): void; connect(): void };

const ESPERA_AVISOS_MS = 400;

export function usePanelEnVivo(evento: string, alCambiar: () => void): void {
    const llamada = useRef(alCambiar);
    llamada.current = alCambiar;

    useEffect(() => {
        const canal = (window as unknown as { adminSSE?: CanalPanel }).adminSSE;
        if (!canal) return;
        // El canal compartido no tiene "off": al desmontar se apaga con esta bandera.
        let vivo = true;
        let espera: ReturnType<typeof setTimeout> | undefined;
        canal.on(evento, () => {
            if (!vivo) return;
            clearTimeout(espera);
            espera = setTimeout(() => llamada.current(), ESPERA_AVISOS_MS);
        });
        canal.connect();
        return () => { vivo = false; clearTimeout(espera); };
    }, [evento]);
}
