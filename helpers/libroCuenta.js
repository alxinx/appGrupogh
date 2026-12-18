// El libro de movimientos de una caja o banco: signo de cada movimiento y filtros, compartidos por su perfil y su export.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { Op, literal } from 'sequelize';

// Suma con signo de un conjunto de movimientos: ingreso suma, egreso resta.
const SUMA_CON_SIGNO = literal("SUM(CASE WHEN tipo = 'ingreso' THEN valor ELSE -valor END)");

const despuesDe = ({ fecha, idMovimiento }) => ({
    [Op.or]: [
        { fecha: { [Op.gt]: fecha } },
        { fecha, idMovimiento: { [Op.gt]: idMovimiento } }
    ]
});

// Filtros compartidos por el listado y por la exportación: mismo criterio, un solo lugar.
const filtrosLibro = (idCajaBanco, { desde = null, hasta = null, tipo = null } = {}) => {
    const where = { idCajaBanco };
    if (tipo === 'ingreso' || tipo === 'egreso') where.tipo = tipo;
    if (desde || hasta) {
        where.fecha = {};
        if (desde) where.fecha[Op.gte] = new Date(`${desde}T00:00:00`);
        if (hasta) where.fecha[Op.lte] = new Date(`${hasta}T23:59:59.999`);
    }
    return where;
};

export {
    SUMA_CON_SIGNO,
    despuesDe,
    filtrosLibro
};
