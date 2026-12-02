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
