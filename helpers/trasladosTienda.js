// Crear un traslado de mercancía y avisar su estado en vivo: lo comparten los traslados de la tienda.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Traslados } from '../models/index.js';
import { Op } from 'sequelize';
import { broadcast } from './sseManager.js';
import { crearConCodigo } from './secuencias.js';

const crearTraslado = async (idOrigen, idDestino, idEmpleado, notas, transaction) => {
    const traslado = await crearConCodigo(Traslados, 'codigoTraslado', 'TR-', 'traslado', {
        idOrigen,
        idDestino,
        idUsuarioDespacha: idEmpleado,
        notas:             notas || null,
        estado:            'EN_TRANSITO'
    }, transaction);
    return { traslado, codigo: traslado.codigoTraslado };
};

const broadcastEstadoTraslado = async (idDestino, idOrigen = null) => {
    const pendientes = await Traslados.count({
        where: { idDestino, estado: { [Op.in]: ['EN_TRANSITO', 'PENDIENTE'] } }
    });
    broadcast(idDestino, 'state', { pendientes });
    if (idOrigen && !['PRODUCCION', 'BODEGA-VIRTUAL'].includes(idOrigen)) {
        const controversias = await Traslados.count({
            where: { idOrigen, estado: 'EN_CONTROVERSIA' }
        });
        broadcast(idOrigen, 'state', { controversias });
    }
    return pendientes;
};

export {
    crearTraslado,
    broadcastEstadoTraslado
};
