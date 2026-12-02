// Las rutas JSON de una app de React solo responden a la propia app (fetch / EventSource),
// nunca a alguien que escribe la URL en la barra del navegador (pedido del dueño, 2026-12-01:
// "las rutas de los json que consultan deben estar bloqueadas"). Es una capa más, no la
// garantía: la garantía es la sesión y el rol (rutaProtegidaApi + verificarRolApi), que se
// revisan igual en cada petición.
//
// Una navegación la delata el navegador con `Sec-Fetch-Mode: navigate` (cabecera que ningún
// script puede escribir) o, en navegadores viejos sin esa cabecera, un Accept que pide HTML
// y no JSON ni event-stream. A esa se le responde lo mismo que a una ruta que no existe.
export function soloDesdeLaApp(req, res, next) {
    const modo = req.get('Sec-Fetch-Mode');
    const accept = req.get('Accept') || '';
    const navegacion = modo === 'navigate' || (!modo && accept.includes('text/html') && !/json|event-stream/.test(accept));
    if (navegacion) return res.status(404).json({ ok: false, mensaje: 'No encontrado.' });
    return next();
}
