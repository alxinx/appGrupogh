// Map<idPuntoDeVenta, Set<Response>>
const clients = new Map();

export const addClient = (idPdv, res) => {
    if (!clients.has(idPdv)) clients.set(idPdv, new Set());
    clients.get(idPdv).add(res);
};

export const removeClient = (idPdv, res) => {
    clients.get(idPdv)?.delete(res);
};

export const sendEvent = (res, event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

export const cuantosClientes = (idPdv) => clients.get(idPdv)?.size ?? 0;

export const broadcast = (idPdv, event, data) => {
    clients.get(idPdv)?.forEach(res => sendEvent(res, event, data));
};

/**
 * Abre una conexión SSE en `canal` (la respuesta queda abierta): cabeceras, latido cada 25 s
 * para que ningún proxy la corte, y cierre a los `vidaMs` para que al reconectar se revise de
 * nuevo la sesión o el token. Más de `maxConexiones` en el canal → 429. Una sola copia para
 * el portal del proveedor y el portal de corte.
 */
export function abrirCanalSse(req, res, canal, { maxConexiones = 10, vidaMs = 30 * 60 * 1000, mensajeLleno = 'Hay demasiadas ventanas abiertas.' } = {}) {
    if (cuantosClientes(canal) >= maxConexiones) {
        return res.status(429).json({ ok: false, success: false, mensaje: mensajeLleno });
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.write('event: conectado\ndata: {}\n\n');

    addClient(canal, res);
    const latido = setInterval(() => res.write(': ping\n\n'), 25000);
    const fin = setTimeout(() => res.end(), vidaMs);
    req.on('close', () => {
        clearInterval(latido);
        clearTimeout(fin);
        removeClient(canal, res);
    });
}
