import { FichaConfeccion, FichaConfeccionDxf, FichaConfeccionDxfMaterial, FichaConfeccionDxfPieza, FichaConfeccionEstado } from '../models/index.js';
import { normalizarCodigoDxf } from './trazo.js';
import { errorPublico } from './helpers.js';

// La ficha de confección frente a los cortes: si está terminada, qué telas lleva y las órdenes
// de producción que nacen de lo cortado. Decidido con el dueño el 2026-12-19 (wiki "Proceso de
// confección", "Prendas de varias telas" y "Ficha que nace de los cortes"):
//   - Una prenda puede llevar varias telas; cada tela se corta en su propia orden de corte y
//     da JUEGOS de esa tela, no prendas.
//   - Prenda completa = la menor cuenta entre las telas de la ficha, por color y talla (por
//     defecto el mismo color en todas las telas).
//   - Avance parcial: lo completo sigue a confección aunque falte cortar el resto. La orden de
//     producción nace con "Pasar a proceso de confección" (helpers/bancoPiezas.js), no al
//     registrar el corte (2026-12-20).
//   - Una ficha que nació de un corte queda "telas sin confirmar": suma las telas de los cortes
//     siguientes de su referencia y no pasa a confección hasta que alguien la confirma.
// Lo usan helpers/ordenesCorte.js (crear y registrar cortes) y el tablero de procesos; nunca
// importa de ordenesCorte.js.

/** Lo que le falta a una ficha para pasar a confección: [] si nada. */
export const faltantesFicha = (ficha) => {
    const faltan = [];
    if (!ficha?.idMolde) faltan.push('el molde');
    if (!ficha?.dxf?.idFamiliaAsociada) faltan.push('la familia');
    if (ficha?.telasConfirmadas === false) faltan.push('confirmar sus telas');
    return faltan;
};

/** Una ficha pendiente que ya tiene todo lo de faltantesFicha pasa a activa (con su constancia). */
export async function promoverFichaSiCompleta(idFicha, idUsuario, transaction) {
    const ficha = await FichaConfeccion.findByPk(idFicha, {
        attributes: ['idFicha', 'estado', 'idMolde', 'telasConfirmadas'],
        include: [{ model: FichaConfeccionDxf, as: 'dxf', attributes: ['idFamiliaAsociada'] }],
        transaction, lock: transaction ? transaction.LOCK.UPDATE : undefined
    });
    if (!ficha || ficha.estado !== 'pendiente' || faltantesFicha(ficha).length) return false;
    const [filas] = await FichaConfeccion.update({ estado: 'activa' }, { where: { idFicha, estado: 'pendiente' }, transaction });
    if (filas) await FichaConfeccionEstado.create({ idFicha, accion: 'completada', idUsuario }, { transaction });
    return filas > 0;
}

// ── Telas ────────────────────────────────────────────────────────────────────────────────

/** Las telas (códigos del catálogo) de una receta de ficha, sin repetir. Puro. */
export const telasDeReceta = (piezas) => [...new Set((piezas || [])
    .map(p => normalizarCodigoDxf(p.codigoMaterial ?? p.material))
    .filter(Boolean))].sort();

/**
 * Prendas completas por color y talla: la menor cuenta entre las telas de la ficha. Con una
 * sola tela (o una ficha vieja sin tela en sus piezas) las prendas son los juegos de todos sus
 * cortes. Puro.
 * @param juegos  Map código de tela → Map "idAtributoColor|talla" → juegos cortados
 * @param telas   códigos de tela de la ficha (telasDeReceta)
 * @returns Map "idAtributoColor|talla" → prendas completas
 */
export function completasPorTelas(juegos, telas) {
    if (telas.length < 2) {
        const todas = new Map();
        for (const porClave of juegos.values()) for (const [k, n] of porClave) todas.set(k, (todas.get(k) || 0) + n);
        return todas;
    }
    const claves = new Set([...juegos.values()].flatMap(m => [...m.keys()]));
    const completas = new Map();
    for (const k of claves) {
        const n = Math.min(...telas.map(t => juegos.get(t)?.get(k) || 0));
        if (n > 0) completas.set(k, n);
    }
    return completas;
}

/**
 * Suma a una ficha sin confirmar las piezas de una tela que todavía no lleva (el corte de su
 * referencia con otra tela). Va en la transacción de crearOrdenCorte.
 */
export async function sumarTelaAFicha({ idFicha, receta, tela, numeroCorte, idUsuario, transaction }) {
    const ficha = await FichaConfeccion.findByPk(idFicha, { attributes: ['idFicha', 'idDxf', 'telasConfirmadas'], transaction, lock: transaction.LOCK.UPDATE });
    if (!ficha?.idDxf) throw errorPublico('Esa ficha ya no está disponible.', 409);
    if (ficha.telasConfirmadas) throw errorPublico('Las telas de esa ficha ya se confirmaron: no se le suman telas desde un corte.', 409);
    const [yaLaLleva, materiales] = await Promise.all([
        FichaConfeccionDxfPieza.count({ where: { idArchivoDxf: ficha.idDxf, codigoMaterial: tela.codigo }, transaction }),
        FichaConfeccionDxfMaterial.count({ where: { idArchivoDxf: ficha.idDxf }, transaction })
    ]);
    if (yaLaLleva) return false;
    await FichaConfeccionDxfPieza.bulkCreate(receta.map(p => ({
        idArchivoDxf: ficha.idDxf, nombrePieza: p.nombre.slice(0, 120), talla: p.talla.slice(0, 20), porPrenda: p.porPrenda, codigoMaterial: tela.codigo
    })), { transaction });
    await FichaConfeccionDxfMaterial.create({ idArchivoDxf: ficha.idDxf, codigoMaterial: tela.codigo, idMaterial: tela.idMaterial, orden: materiales + 1 }, { transaction });
    await FichaConfeccionEstado.create({
        idFicha, accion: 'tela_sumada', idUsuario,
        motivo: `${tela.nombre} (${tela.codigo}) desde el corte ${numeroCorte}: ${receta.map(p => p.nombre).filter((n, i, a) => a.indexOf(n) === i).join(', ')}.`
    }, { transaction });
    return true;
}

/**
 * Confirma las telas de una ficha ("esta prenda lleva solo estas telas"): desde ahí cuenta
 * prendas completas y puede pasar a confección (helpers/bancoPiezas.js). Permiso Procesos.
 */
export async function confirmarTelasFicha({ idFicha, actor, idUsuario, transaction }) {
    const ficha = await FichaConfeccion.findByPk(idFicha, { attributes: ['idFicha', 'estado', 'telasConfirmadas', 'idDxf'], transaction, lock: transaction.LOCK.UPDATE });
    if (!ficha || ficha.estado === 'anulada') throw errorPublico('Esa ficha no existe o está anulada.', 404);
    if (ficha.telasConfirmadas) throw errorPublico('Las telas de esta ficha ya estaban confirmadas: recarga la página.', 409);
    const [filas] = await FichaConfeccion.update({ telasConfirmadas: true }, { where: { idFicha, telasConfirmadas: false }, transaction });
    if (!filas) throw errorPublico('Las telas de esta ficha ya estaban confirmadas: recarga la página.', 409);
    const piezas = await FichaConfeccionDxfPieza.findAll({ where: { idArchivoDxf: ficha.idDxf }, attributes: ['codigoMaterial'], transaction });
    await FichaConfeccionEstado.create({
        idFicha, accion: 'telas_confirmadas', idUsuario,
        motivo: `Lleva ${telasDeReceta(piezas).join(' + ') || 'una tela'}.`
    }, { transaction });
    await promoverFichaSiCompleta(idFicha, idUsuario, transaction);
    return true;
}
