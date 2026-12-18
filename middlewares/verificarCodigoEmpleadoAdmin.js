import { Empleados } from '../models/index.js';
import { crearFrenoCodigo, codigoDelBody } from './frenoCodigoEmpleado.js';
import { ESTADOS_SIN_AUTORIZACION } from '../helpers/empleados.js';

// Segundo factor operativo para acciones sensibles del panel admin (marcar un pedido web
// como pagado, cancelarlo). Mismo patrón que verificarCodigoEmpleado.js del POS —contador
// en memoria, bloqueo tras 5 fallos en 15 min, mensaje genérico— pero sin exigir punto de
// venta: en el panel no hay uno, el código identifica a cualquier empleado activo.
//
// Igual que los otros limitadores del proyecto, el contador vive en el proceso: si la app
// llega a correr en más de una instancia, deja de ser global.

const freno = crearFrenoCodigo();

export const MENSAJE_SIN_EMPLEADO = 'Tu usuario no está vinculado a un empleado. Pide que te vinculen en Personal para autorizar esta acción.';

/**
 * En el panel admin el código no identifica a "cualquier empleado": identifica a quien tiene la
 * sesión abierta. Se busca por código Y por el usuario logueado, así que el código de otra
 * persona no existe para esta sesión. Sin esto, un admin que puede ver Personal —donde se listan
 * los códigos— autorizaba acciones con dinero e inventario a nombre de otro empleado.
 *
 * Devuelve el empleado, o null si el código no es de esta sesión o el empleado ya no es de
 * confianza (se bloquea a suspendidos y despedidos, no a quien está de licencia).
 */
export async function empleadoDeLaSesion(codigo, idUsuario) {
    const limpio = String(codigo || '').trim().toUpperCase();
    if (!limpio || !idUsuario) return null;
    const empleado = await Empleados.findOne({
        where: { codigoEmpleado: limpio, idUsuario },
        attributes: ['idEmpleado', 'idUsuario', 'PrimerNombre', 'PrimerApellido', 'codigoEmpleado', 'estado']
    });
    return empleado && !ESTADOS_SIN_AUTORIZACION.includes(empleado.estado) ? empleado : null;
}

// Un usuario sin ficha de empleado no tiene código propio: se le dice por qué, en vez de
// contarle intentos fallidos por algo que no puede corregir escribiendo.
export const usuarioTieneEmpleado = async (idUsuario) =>
    !!idUsuario && (await Empleados.count({ where: { idUsuario } })) > 0;

const verificarCodigoEmpleadoAdmin = async (req, res, next) => {
    const userId = req.usuario?.idUsuario;
    if (!userId) return res.status(401).json({ success: false, mensaje: 'No autorizado.' });

    const codigo = codigoDelBody(req);
    if (!codigo)
        return res.status(400).json({ success: false, mensaje: 'Código de empleado requerido.' });

    if (freno.bloqueado(req, res)) return;

    try {
        const empleado = await empleadoDeLaSesion(codigo, userId);

        if (!empleado && !(await usuarioTieneEmpleado(userId))) {
            return res.status(403).json({ success: false, mensaje: MENSAJE_SIN_EMPLEADO });
        }

        // El código de otra persona, uno inexistente y el de un empleado dado de baja reciben
        // el mismo mensaje y cuentan igual para el bloqueo: no se le confirma a nadie qué
        // códigos existen. El intento con un código ajeno queda en el log.
        if (!empleado) {
            if (await Empleados.count({ where: { codigoEmpleado: codigo } })) {
                console.warn(`[seguridad] El usuario ${userId} intentó autorizar ${req.method} ${req.originalUrl} con el código de otro empleado.`);
            }
            return freno.fallo(req, res, 'Código de empleado inválido.');
        }

        freno.exito(req, empleado);
        next();

    } catch (e) {
        console.error('verificarCodigoEmpleadoAdmin:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

export default verificarCodigoEmpleadoAdmin;
