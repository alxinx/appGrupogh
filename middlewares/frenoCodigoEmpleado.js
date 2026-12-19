import { crearLimitador } from './loginRateLimit.js';
import { OPCIONES_COOKIE_SESION } from '../helpers/genToken.js';

// El freno del código de empleado: 5 fallos en 15 minutos por usuario y se cierra la
// sesión. Una sola copia para el POS (verificarCodigoEmpleado.js) y el panel
// (verificarCodigoEmpleadoAdmin.js), sobre el mismo contador del login (`crearLimitador`).
// Cada middleware crea el suyo: los contadores no se comparten entre POS y panel.

const MAX = 5;
const VENTANA_MS = 15 * 60 * 1000;
const MENSAJE_BLOQUEO = 'Demasiados intentos fallidos. Tu sesión ha sido cerrada por seguridad.';

const cerrarSesion = (res) => {
    res.clearCookie('_token', OPCIONES_COOKIE_SESION);
    return res.status(401).json({ success: false, mensaje: MENSAJE_BLOQUEO, logout: true });
};

/** El código que llegó en el body, como se guarda. */
export const codigoDelBody = (req) => String(req.body?.codigoEmpleado || '').trim().toUpperCase();

// EMPLEADOS.codigoEmpleado es STRING(5) con ceros a la izquierda: todo código tiene 5.
export const LARGO_CODIGO_EMPLEADO = 5;

/**
 * Un código vacío o incompleto se rechaza SIN contar como intento: no puede ser el de nadie,
 * así que no le sirve a quien prueba códigos, y contarlo le cerraba la sesión a quien solo
 * estaba escribiendo. Devuelve la respuesta enviada, o null si el código tiene su largo.
 */
export function rechazarCodigoIncompleto(codigo, res) {
    if (!codigo) return res.status(400).json({ success: false, mensaje: 'Código de empleado requerido.' });
    if (codigo.length < LARGO_CODIGO_EMPLEADO) {
        return res.status(400).json({ success: false, mensaje: `El código de empleado tiene ${LARGO_CODIGO_EMPLEADO} dígitos.` });
    }
    return null;
}

export function crearFrenoCodigo() {
    const limitador = crearLimitador({ max: MAX, ventanaMs: VENTANA_MS, claves: (req) => [`u:${req.usuario?.idUsuario}`] });
    return {
        /** Si el usuario ya agotó sus intentos, cierra la sesión y devuelve la respuesta. */
        bloqueado: (req, res) => (limitador.segundosBloqueo(req) ? cerrarSesion(res) : null),
        /** Cuenta un fallo y responde con los intentos que quedan (o cierra la sesión). */
        fallo(req, res, mensaje) {
            limitador.registrar(req);
            const r = limitador.restantes(req);
            if (!r) return cerrarSesion(res);
            return res.status(400).json({
                success: false,
                mensaje: `${mensaje} Te queda${r !== 1 ? 'n' : ''} ${r} intento${r !== 1 ? 's' : ''}.`
            });
        },
        /** Código válido: limpia el contador y deja el empleado en `req.empleadoVerificado`. */
        exito(req, empleado) {
            limitador.limpiar(req);
            req.empleadoVerificado = {
                idEmpleado:     empleado.idEmpleado,
                idUsuario:      empleado.idUsuario || null,
                nombre:         `${empleado.PrimerNombre} ${empleado.PrimerApellido}`.trim(),
                codigoEmpleado: empleado.codigoEmpleado
            };
        }
    };
}
