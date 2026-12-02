import { HOST_OPERADOR } from '../config/marca.js';

// El portal del operador tiene subdominio propio en producción (operador.grupogh.co) pero lo
// sirve esta misma app. En ese host, TODA ruta se traduce a `/operador/...`: la raíz es el
// ingreso del operador y nada del panel ni de la tienda queda alcanzable desde ahí (un
// `/admin` en ese host termina en `/operador/admin`, que no existe).
//
// Va después de `express.static`: los estilos, scripts e imágenes de `public/` se sirven
// igual en los dos hosts.
//
// En local no hay subdominio (HOST_OPERADOR = null): el portal se abre en `/operador`.
const hostOperador = (req, res, next) => {
    if (HOST_OPERADOR && req.hostname === HOST_OPERADOR) {
        req.esHostOperador = true;
        if (req.url !== '/operador' && !req.url.startsWith('/operador/') && !req.url.startsWith('/operador?')) {
            req.url = `/operador${req.url}`;
        }
    }
    next();
};

export default hostOperador;
