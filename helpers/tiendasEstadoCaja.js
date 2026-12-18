// Las tiendas con el estado de su caja de hoy, para los tableros del panel.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { PuntosDeVenta, CajaTienda } from '../models/index.js';
import { Op } from 'sequelize';
import { hoyRango } from './rangosFecha.js';

// Puntos de venta con el estado de su caja de hoy (abierta / cuadrada / cerrada). Lo pintan
// el tablero principal y el de tiendas; estaba copiado entero en los dos.
const tiendasConEstadoCaja = async () => {
    const listaPuntosDeVenta = await PuntosDeVenta.findAll({
        raw: true,
        attributes: ['idPuntoDeVenta', 'nombreComercial', 'taxId']
    });

    const { inicio: hoyInicio, fin: hoyFin } = hoyRango();

    const cajasHoy = await CajaTienda.findAll({
        raw: true,
        attributes: ['idPuntoDeVenta', 'estado', 'fechaApertura', 'fechaCierre'],
        where: { fechaApertura: { [Op.between]: [hoyInicio, hoyFin] } }
    });

    const cajasMap = {};
    for (const c of cajasHoy) cajasMap[c.idPuntoDeVenta] = c;

    return listaPuntosDeVenta.map(t => {
        const caja = cajasMap[t.idPuntoDeVenta];
        let estadoCaja = 'cerrada';
        // 'auditoria' es la caja que se está cuadrando: sigue abierta hasta que se cierre.
        // Con solo 'abierto', el tablero mostraba como cerrada una tienda que estaba
        // contando su cajón.
        if (caja && ['abierto', 'auditoria'].includes(caja.estado) && !caja.fechaCierre) estadoCaja = 'abierta';
        else if (caja && caja.fechaCierre) estadoCaja = 'cuadrada';
        return { ...t, estadoCaja };
    });
};

export {
    tiendasConEstadoCaja
};
