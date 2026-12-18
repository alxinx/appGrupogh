import { Empleados } from '../models/index.js';
import { crearFrenoCodigo, codigoDelBody } from './frenoCodigoEmpleado.js';
import { EMPLEADO_AUTORIZA } from '../helpers/empleados.js';

const freno = crearFrenoCodigo();

const verificarCodigoEmpleado = async (req, res, next) => {
    const idPdv  = req.idPuntoDeVenta;
    const userId = req.usuario?.idUsuario;

    if (!idPdv || !userId)
        return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });

    const codigo = codigoDelBody(req);
    if (!codigo)
        return res.status(400).json({ success: false, mensaje: 'Código de empleado requerido.' });

    if (freno.bloqueado(req, res)) return;

    try {
        const empleado = await Empleados.findOne({
            where: { codigoEmpleado: codigo, idPuntoDeVenta: idPdv, ...EMPLEADO_AUTORIZA },
            attributes: ['idEmpleado', 'idUsuario', 'PrimerNombre', 'PrimerApellido', 'codigoEmpleado']
        });
        if (!empleado) return freno.fallo(req, res, 'El empleado no pertenece a esta tienda.');

        freno.exito(req, empleado);
        next();

    } catch (e) {
        console.error('verificarCodigoEmpleado:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

export default verificarCodigoEmpleado;
