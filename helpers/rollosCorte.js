// Los rollos de una orden de corte en el día a día del portal del operador: separar rollos
// en reposo para una orden sin tela, asignar un rollo listo, pasar a cortar los separados,
// corregir ancho y largo, sacar o mover un rollo de una orden por cortar y anotar las piezas
// que salieron de cada rollo. Salió de helpers/ordenesCorte.js (2026-12-18), que guarda el
// análisis del trazo y el ciclo de la orden (crear, validar, registrar, cancelar).

import { Op } from 'sequelize';
import { OrdenCorte, OrdenCorteReferencia, OrdenCortePieza, OrdenCorteRollo, OrdenCorteRolloPieza, OrdenCorteEstado, InsumoRollo } from '../models/index.js';
import { estadoVisible, estaMedido, medirRollo, corregirLargoMedido, metrajesDesdeMetros, anchoDesdeMetros, METRAJE_ROLLO_MAX_M, leerMotivoRollo, MOTIVO_ROLLO_MIN, MOTIVO_ROLLO_MAX } from './rollosTela.js';
import { columnasActor } from './inventarioInsumos.js';
import { errorPublico } from './helpers.js';
import { LIMITES_CORTE, anchoMasAngosto, asignarRollosCorte, constanciaSeparado, corteParaSeparar, metrosTexto, motivoNoSeparable, soltarSeparados } from './ordenesCorte.js';

/**
 * Lo que manda el portal al asignar un rollo listo: { metros?, corte? } (whitelist, §12). El
 * largo con la misma regla que los demás (metrajesDesdeMetros). @returns { cm, numeroCorte } | { error }
 */
export function leerAsignacionRollo(body = {}) {
    const vacio = body.metros === undefined || body.metros === null || body.metros === '';
    const [cm] = vacio ? [null] : metrajesDesdeMetros([body.metros]) || [];
    if (cm === undefined) return { error: `Escribe el largo en metros (mayor a 0 y hasta ${METRAJE_ROLLO_MAX_M.toLocaleString('es-CO')} m).` };
    const crudo = body.corte === undefined || body.corte === null || body.corte === '' ? null : String(body.corte).trim();
    if (crudo !== null && !/^CT-\d+$/.test(crudo)) return { error: 'Ese corte no es válido: recarga la página.' };
    if (!cm && !crudo) return { error: 'Escribe el largo o elige un corte.' };
    return { cm, numeroCorte: crudo };
}

/**
 * Desde la tarjeta de un rollo ya listo (portal, 2026-12-15): se le escribe el largo (si estaba
 * sin medir: se mide, como al elegirlo en un corte) y/o se aparta para un corte sin tela de su
 * tela al que le sirve por ancho y le cabe al menos una capa. Apartado, aparece en el detalle de
 * esa orden con sus capas, listo para "Pasar a cortar". Dentro de la transacción del llamador.
 * @param cm  Decimal (largo escrito) o null; @param numeroCorte  'CT-N' o null
 * @returns { codigo, metros, corte: numero|null, capas: n|null }
 */
export async function asignarRolloListo({ codigo, cm = null, numeroCorte = null, actor, transaction, ahora = new Date() }) {
    if (!transaction) throw new Error('asignarRolloListo: va dentro de una transacción');
    if (!cm && !numeroCorte) throw errorPublico('Escribe el largo o elige un corte.', 422);
    // El corte primero (mismo orden de bloqueo que separar: corte, luego rollo).
    const corte = numeroCorte ? await corteParaSeparar(numeroCorte, transaction) : null;
    // Un corte que ya lleva rollos (2026-12-18) recibe el rollo de una vez; uno sin tela lo aparta
    // y el cortador lo pasa a cortar desde su orden.
    const agregar = !!corte && (await OrdenCorteRollo.count({ where: { idOrdenCorte: corte.idOrdenCorte }, transaction })) > 0;
    const r = await InsumoRollo.findOne({ where: { codigoRollo: codigo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!r) throw errorPublico('Ese rollo no existe: recarga la página.', 404);
    if (estadoVisible(r, ahora) !== 'listo') throw errorPublico(`${codigo} todavía está en reposo: el largo y el corte se asignan cuando quede listo.`, 409);
    const enOrden = await OrdenCorteRollo.findOne({
        where: { idRollo: r.idRollo }, transaction,
        include: [{ model: OrdenCorte, as: 'ordenCorte', attributes: ['numeroCorte'], where: { estado: ['borrador', 'cortada'] }, required: true }]
    });
    if (enOrden) throw errorPublico(`${codigo} ya está en ${enOrden.ordenCorte.numeroCorte}.`, 409);

    let largoCm = estaMedido(r) ? Number(r.metrajeActualCm) : null;
    if (cm) {
        if (largoCm !== null) throw errorPublico(`${codigo} ya tiene su largo: recarga la página.`, 409);
        await medirRollo({ idRollo: r.idRollo, idMaterial: r.idMaterial, metrajeCm: cm, actor, transaction });
        largoCm = cm.toNumber();
    }
    if (!corte) return { codigo, metros: largoCm / 100, corte: null, capas: null };

    if (largoCm === null) throw errorPublico(`Escribe el largo de ${codigo}.`, 422);
    if (r.idOrdenCorteSeparado && r.idOrdenCorteSeparado !== corte.idOrdenCorte) throw errorPublico(`${codigo} ya está separado para otro corte: suéltalo primero.`, 409);
    if (agregar && r.idOrdenCorteSeparado) throw errorPublico(`${codigo} ya está separado para ${numeroCorte}: recarga la página.`, 409);
    const motivo = motivoNoSeparable({ codigo, estado: r.estado, listoDesde: r.listoDesde, idMaterial: r.idMaterial,
        idAtributoColor: r.idAtributoColor, anchoCm: r.anchoCm === null ? null : Number(r.anchoCm) },
    { idMaterial: corte.idMaterial, anchoCm: Number(corte.anchoCm) }, ahora, { conListos: true });
    if (motivo) throw errorPublico(motivo, 422);
    const capas = capasQueCaben(largoCm, Number(corte.largoCm));
    if (capas < 1) throw errorPublico(`${codigo} mide ${metrosTexto(largoCm)}: no le cabe ni una capa del trazo de ${numeroCorte} (${metrosTexto(corte.largoCm)}).`, 422);
    if (agregar) {
        // Mismas reglas que "Agregar más rollos" del panel: rollo listo, de la tela, con color y
        // ancho, y todas las capas que le caben.
        await asignarRollosCorte({ idOrdenCorte: corte.idOrdenCorte, rollosPedidos: [{ idRollo: r.idRollo, capas }], actor, transaction });
        return { codigo, metros: largoCm / 100, corte: numeroCorte, capas, agregado: true };
    }
    if (!r.idOrdenCorteSeparado) {
        const [n] = await InsumoRollo.update({ idOrdenCorteSeparado: corte.idOrdenCorte, separadoEn: ahora },
            { where: { idRollo: r.idRollo, idOrdenCorteSeparado: null }, transaction });
        if (!n) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
        await constanciaSeparado(r, 'separado', `Asignado a ${numeroCorte} (${capas} capa(s))`, actor, transaction);
    }
    return { codigo, metros: largoCm / 100, corte: numeroCorte, capas };
}

/** "R-17: largo 69,3 m. Quedó en CT-2 (11 capas): pásala a cortar desde su orden." */
export const mensajeAsignado = ({ codigo, metros, corte, capas, agregado = false }) => `${codigo}: largo ${metros.toLocaleString('es-CO')} m.`
    + (!corte ? '' : agregado
        ? ` Se sumó a ${corte} (${capas === 1 ? '1 capa' : `${capas} capas`}).`
        : ` Quedó en ${corte} (${capas === 1 ? '1 capa' : `${capas} capas`}): pásala a cortar desde su orden.`);

// ── Corregir el ancho de un rollo tendido (portal, 2026-12-16) ────────────────────────────
// El ancho se escribe al tender y decide a qué trazos sirve (anchoMasAngosto). Si quedó mal
// escrito, el cortador lo corrige con un motivo. No en un rollo que ya está en una orden de
// corte (por cortar o cortada): esa orden ya se validó con el ancho viejo. Si estaba separado
// para un corte y el ancho nuevo ya no le alcanza, se suelta.

/** Lo que manda el portal: { anchoM, motivo } (whitelist, §12). @returns { anchoCm, motivo } | { error } */
export function leerCorreccionAncho(body = {}) {
    const anchoCm = anchoDesdeMetros(body.anchoM);
    if (!anchoCm) return { error: 'Escribe el ancho en metros (por ejemplo 1,60), con máximo 2 decimales.' };
    const motivo = leerMotivoRollo(body.motivo);
    if (!motivo) return { error: `Escribe por qué se corrige el ancho (de ${MOTIVO_ROLLO_MIN} a ${MOTIVO_ROLLO_MAX} caracteres).` };
    return { anchoCm, motivo };
}

/** Dentro de la transacción del llamador. @returns { codigo, antes, ahora, soltadoDe: 'CT-N'|null } */
export async function corregirAnchoRollo({ codigo, anchoCm, motivo, actor, transaction }) {
    if (!transaction) throw new Error('corregirAnchoRollo: va dentro de una transacción');
    const r = await InsumoRollo.findOne({ where: { codigoRollo: codigo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!r) throw errorPublico('Ese rollo no existe: recarga la página.', 404);
    if (r.estado !== 'tendido') throw errorPublico(`${codigo} no está tendido: el ancho se corrige en un rollo en reposo o listo.`, 409);
    const enOrden = await OrdenCorteRollo.findOne({
        where: { idRollo: r.idRollo }, transaction,
        include: [{ model: OrdenCorte, as: 'ordenCorte', attributes: ['numeroCorte'], where: { estado: ['borrador', 'cortada'] }, required: true }]
    });
    if (enOrden) throw errorPublico(`${codigo} ya está en ${enOrden.ordenCorte.numeroCorte}: su ancho ya no se cambia.`, 409);
    const antes = r.anchoCm === null ? null : Number(r.anchoCm);
    const nuevo = Number(anchoCm.toFixed(2));
    if (antes === nuevo) throw errorPublico(`${codigo} ya tiene ${metrosTexto(nuevo)} de ancho.`, 422);

    const [n] = await InsumoRollo.update({ anchoCm: anchoCm.toFixed(2) }, { where: { idRollo: r.idRollo, estado: 'tendido' }, transaction });
    if (!n) throw errorPublico('El rollo cambió mientras tanto. Intenta de nuevo.', 409);
    await constanciaSeparado(r, 'medido', `Ancho corregido de ${antes === null ? 'sin medir' : metrosTexto(antes)} a ${metrosTexto(nuevo)}: ${motivo}`, actor, transaction);

    // Separado para un corte al que ya no le alcanza: se suelta (con su constancia).
    let soltadoDe = null;
    if (r.idOrdenCorteSeparado) {
        const corte = await OrdenCorte.findByPk(r.idOrdenCorteSeparado, { attributes: ['idOrdenCorte', 'numeroCorte', 'anchoCm'], transaction });
        if (corte && anchoMasAngosto(nuevo, corte.anchoCm)) {
            await soltarSeparados({ idOrdenCorte: corte.idOrdenCorte, codigos: [codigo], motivo: `Soltado de ${corte.numeroCorte}: con el ancho corregido no cabe el trazo`, actor, transaction });
            soltadoDe = corte.numeroCorte;
        }
    }
    return { codigo, antes, ahora: nuevo, soltadoDe };
}

// ── Sacar un rollo de una orden por cortar (portal, 2026-12-18) ──────────────────────────
// Un rollo que ya está en una orden por cortar, mientras el cortador no haya confirmado su
// despiece, se puede devolver a "listo para cortar" o pasar a otra orden de su tela a la que le
// sirva. Sigue medido y con su capa: solo se quita su fila de la orden (la orden, que no guarda
// totales hasta registrarse, queda con los demás; si era el único, vuelve a quedar sin tela).

/** La orden por cortar, el rollo y su fila en ella; 409 si no está o ya se despiezó. */
async function rolloDeCorte(numeroCorte, codigo, transaction) {
    const corte = await corteParaSeparar(numeroCorte, transaction);
    const r = await InsumoRollo.findOne({ where: { codigoRollo: codigo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!r) throw errorPublico('Ese rollo no existe: recarga la página.', 404);
    const fila = await OrdenCorteRollo.findOne({ where: { idOrdenCorte: corte.idOrdenCorte, idRollo: r.idRollo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!fila) throw errorPublico(`${codigo} no está en ${numeroCorte}: recarga la página.`, 409);
    if (fila.piezasRegistradasEn) throw errorPublico(`${codigo} ya se despiezó (se confirmaron sus piezas en ${numeroCorte}): ya no sale de la orden.`, 409);
    return { corte, r, fila };
}

/** Lo que manda el portal al pasar un rollo a otro corte: { corte } (whitelist, §12). @returns { numeroCorte } | { error } */
export function leerMoverRollo(body = {}) {
    const numeroCorte = String(body?.corte ?? '').trim();
    return /^CT-\d+$/.test(numeroCorte) ? { numeroCorte } : { error: 'Elige el corte al que va el rollo.' };
}

/** Devuelve el rollo a "listo para cortar": sale de la orden. Dentro de la transacción del llamador. */
export async function quitarRolloDeCorte({ numeroCorte, codigo, actor, transaction }) {
    if (!transaction) throw new Error('quitarRolloDeCorte: va dentro de una transacción');
    const { corte, r, fila } = await rolloDeCorte(numeroCorte, codigo, transaction);
    const capas = fila.capas;
    await fila.destroy({ transaction });
    await constanciaSeparado(r, 'separado_soltado', `Quitado de ${numeroCorte}: vuelve a listo para cortar`, actor, transaction);
    await OrdenCorteEstado.create({
        idOrdenCorte: corte.idOrdenCorte, accion: 'rollos_asignados', estadoAnterior: 'borrador', estadoNuevo: 'borrador',
        motivo: `Se quitó ${codigo} (${capas} capa(s))`, ...columnasActor(actor)
    }, { transaction });
    return { codigo, desde: numeroCorte, capas };
}

/**
 * Pasa el rollo de una orden por cortar a otra de la misma tela: sale de la primera y entra a la
 * segunda con las mismas reglas de siempre (asignarRolloListo: tela, color, ancho y capas que
 * le caben). Si la segunda no lo acepta, no se mueve nada.
 */
export async function moverRolloDeCorte({ desde, hacia, codigo, actor, transaction }) {
    if (desde === hacia) throw errorPublico(`${codigo} ya está en ${desde}.`, 422);
    await quitarRolloDeCorte({ numeroCorte: desde, codigo, actor, transaction });
    const nuevo = await asignarRolloListo({ codigo, numeroCorte: hacia, actor, transaction });
    return { ...nuevo, desde };
}

export const mensajeQuitado = ({ codigo, desde }) => `${codigo} salió de ${desde} y volvió a Listo para cortar.`;
export const mensajeMovido = ({ codigo, desde, corte, capas, agregado = false }) =>
    `${codigo} pasó de ${desde} a ${corte} (${capas === 1 ? '1 capa' : `${capas} capas`}).`
    + (agregado ? '' : ' Pásalo a cortar desde su orden.');

// ── Corregir el largo de un rollo medido (portal, 2026-12-18) ─────────────────────────────
// Mientras el cortador no haya confirmado que despiezó el rollo (las piezas que salieron de él,
// en la orden de corte) y el corte no se haya registrado, el largo se puede corregir con un
// motivo. En un corte por cortar, las capas que ya lleva tienen que seguir cabiendo.

/** Lo que manda el portal: { metros, motivo } (whitelist, §12). @returns { cm, motivo } | { error } */
export function leerCorreccionLargo(body = {}) {
    const [cm] = metrajesDesdeMetros([body.metros]) || [];
    if (cm === undefined) return { error: `Escribe el largo en metros (mayor a 0 y hasta ${METRAJE_ROLLO_MAX_M.toLocaleString('es-CO')} m).` };
    const motivo = leerMotivoRollo(body.motivo);
    if (!motivo) return { error: `Escribe por qué se corrige el largo (de ${MOTIVO_ROLLO_MIN} a ${MOTIVO_ROLLO_MAX} caracteres).` };
    return { cm, motivo };
}

/** Dentro de la transacción del llamador. @returns { codigo, antes, ahora, corte: 'CT-N'|null, capas, soltadoDe } (metros) */
export async function corregirLargoRollo({ codigo, cm, motivo, actor, transaction }) {
    if (!transaction) throw new Error('corregirLargoRollo: va dentro de una transacción');
    const r = await InsumoRollo.findOne({ where: { codigoRollo: codigo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!r) throw errorPublico('Ese rollo no existe: recarga la página.', 404);
    if (r.estado !== 'tendido') throw errorPublico(`${codigo} no está tendido: el largo se corrige en un rollo en reposo o listo.`, 409);
    if (!estaMedido(r)) throw errorPublico(`${codigo} todavía no tiene largo: se escribe, no se corrige.`, 409);
    const enOrden = await OrdenCorteRollo.findOne({
        where: { idRollo: r.idRollo }, transaction,
        include: [{ model: OrdenCorte, as: 'ordenCorte', attributes: ['numeroCorte', 'largoCm', 'estado'], where: { estado: ['borrador', 'cortada'] }, required: true }]
    });
    if (enOrden?.ordenCorte.estado === 'cortada') throw errorPublico(`${codigo} ya se cortó en ${enOrden.ordenCorte.numeroCorte}: su largo ya no se corrige.`, 409);
    if (enOrden?.piezasRegistradasEn) throw errorPublico(`${codigo} ya se despiezó (se confirmaron sus piezas en ${enOrden.ordenCorte.numeroCorte}): su largo ya no se corrige.`, 409);
    const nuevo = cm.toNumber();
    if (enOrden) {
        const caben = capasQueCaben(nuevo, Number(enOrden.ordenCorte.largoCm));
        if (caben < enOrden.capas) {
            throw errorPublico(`Con ${metrosTexto(nuevo)} ${caben === 1 ? 'solo cabe 1 capa' : `solo caben ${caben} capas`} del trazo de ${enOrden.ordenCorte.numeroCorte} y ${codigo} lleva ${enOrden.capas}.`, 422);
        }
    }
    const { antesCm } = await corregirLargoMedido({ rollo: r, cm, motivo, actor, transaction });

    // Separado para un corte al que ya no le cabe ni una capa: se suelta (con su constancia).
    let soltadoDe = null;
    if (!enOrden && r.idOrdenCorteSeparado) {
        const corte = await OrdenCorte.findByPk(r.idOrdenCorteSeparado, { attributes: ['idOrdenCorte', 'numeroCorte', 'largoCm'], transaction });
        if (corte && capasQueCaben(nuevo, Number(corte.largoCm)) < 1) {
            await soltarSeparados({ idOrdenCorte: corte.idOrdenCorte, codigos: [codigo], motivo: `Soltado de ${corte.numeroCorte}: con el largo corregido no cabe una capa del trazo`, actor, transaction });
            soltadoDe = corte.numeroCorte;
        }
    }
    return { codigo, antes: antesCm / 100, ahora: nuevo / 100, corte: enOrden?.ordenCorte.numeroCorte ?? null, capas: enOrden?.capas ?? null, soltadoDe };
}

export const mensajeLargoCorregido = ({ codigo, ahora, soltadoDe }) => `${codigo}: largo corregido a ${ahora.toLocaleString('es-CO')} m.`
    + (soltadoDe ? ` Ya no le cabe una capa del trazo de ${soltadoDe}: se soltó de esa orden.` : '');

export const mensajeAnchoCorregido = ({ codigo, ahora, soltadoDe }) => `${codigo}: ancho corregido a ${metrosTexto(ahora)}.`
    + (soltadoDe ? ` Ya no cabe en el trazo de ${soltadoDe}: se soltó de esa orden.` : '');

// ── Piezas que salieron de cada rollo (portal, 2026-12-15) ───────────────────────────────
// El cortador anota, por pieza del trazo, cuántas sacó de verdad de un rollo (esperadas =
// capas del rollo × colocadas) y, si faltaron, por qué. Solo constancia: no cambia la orden de
// confección. Las referencias que se excluyeron del corte no cuentan (no se cortan).

/** La clave con que el portal nombra una pieza del corte (sin ids internos): referencia|pieza|talla. */
export const clavePieza = (estilo, pieza, talla) => `${estilo}|${pieza}|${talla}`;
const PIEZAS_RESPUESTA_MAX = 500;
const PIEZAS_POR_FILA_MAX = 100000;

/** Lo que manda el portal: { piezas: [{ clave, sacadas }], motivo? } (whitelist, §12). */
export function leerPiezasRollo(body = {}) {
    const lista = Array.isArray(body.piezas) ? body.piezas : [];
    if (!lista.length || lista.length > PIEZAS_RESPUESTA_MAX) return { error: 'Escribe cuántas piezas salieron.' };
    const piezas = new Map();
    for (const fila of lista) {
        const clave = String(fila?.clave ?? '').slice(0, 300);
        const n = Number(fila?.sacadas);
        if (!clave || piezas.has(clave)) return { error: 'Una de las piezas no es válida: recarga la página.' };
        if (!Number.isInteger(n) || n < 0 || n > PIEZAS_POR_FILA_MAX) return { error: 'Las piezas se escriben en números enteros, desde 0.' };
        piezas.set(clave, n);
    }
    return { piezas, motivo: typeof body.motivo === 'string' ? body.motivo : '' };
}

/** Las piezas que se cortan en una orden (sin las referencias excluidas), en el orden del trazo. */
const piezasQueSeCortan = (idOrdenCorte, transaction) => OrdenCortePieza.findAll({
    include: [{ model: OrdenCorteReferencia, as: 'referencia', attributes: ['estilo', 'orden'], required: true,
        where: { idOrdenCorte, [Op.or]: [{ piezasSueltas: null }, { piezasSueltas: { [Op.ne]: 'excluir' } }] } }],
    order: [[{ model: OrdenCorteReferencia, as: 'referencia' }, 'orden', 'ASC'], ['idDetalle', 'ASC']],
    transaction
});

/**
 * Registra (o corrige) lo que salió de un rollo de la orden. Dentro de la transacción del
 * llamador; la fila del rollo en la orden, bloqueada. Cada vez deja constancia en la bitácora
 * del corte. @returns { codigo, esperadas, sacadas, faltantes: [{ pieza, talla, estilo, faltan }] }
 */
export async function registrarPiezasRollo({ numeroCorte, codigo, piezas, motivo, actor, transaction, ahora = new Date() }) {
    if (!transaction) throw new Error('registrarPiezasRollo: va dentro de una transacción');
    const corte = await OrdenCorte.findOne({ where: { numeroCorte }, transaction, lock: transaction.LOCK.UPDATE });
    if (!corte) throw errorPublico('Esa orden de corte no existe.', 404);
    if (!['borrador', 'cortada'].includes(corte.estado)) throw errorPublico(`${numeroCorte} se canceló: recarga la página.`, 409);
    const rollo = await InsumoRollo.findOne({ where: { codigoRollo: codigo }, transaction });
    const fila = rollo && await OrdenCorteRollo.findOne({ where: { idOrdenCorte: corte.idOrdenCorte, idRollo: rollo.idRollo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!fila) throw errorPublico(`${codigo} no está en ${numeroCorte}: recarga la página.`, 404);
    if (corte.estado === 'borrador' && estadoVisible(rollo, ahora) !== 'listo') throw errorPublico(`${codigo} todavía está en reposo: no se ha cortado.`, 409);

    const delCorte = await piezasQueSeCortan(corte.idOrdenCorte, transaction);
    const filas = [];
    const faltantes = [];
    for (const p of delCorte) {
        const clave = clavePieza(p.referencia.estilo, p.nombrePieza, p.talla);
        if (!piezas.has(clave)) throw errorPublico(`Escribe cuántas piezas de ${p.nombrePieza} (${p.talla}) salieron.`, 422);
        const esperadas = fila.capas * p.colocadas;
        const sacadas = piezas.get(clave);
        if (sacadas > esperadas) throw errorPublico(`De ${p.nombrePieza} (${p.talla}) salen máximo ${esperadas} de ${codigo} (${fila.capas} capas × ${p.colocadas}).`, 422);
        filas.push({ idOrdenCorteRollo: fila.idDetalle, idPieza: p.idDetalle, esperadas, sacadas });
        if (sacadas < esperadas) faltantes.push({ estilo: p.referencia.estilo, pieza: p.nombrePieza, talla: p.talla, faltan: esperadas - sacadas });
    }
    if (piezas.size !== delCorte.length) throw errorPublico('Las piezas del corte cambiaron: recarga la página.', 409);
    const motivoOk = faltantes.length ? leerMotivoRollo(motivo) : null;
    if (faltantes.length && !motivoOk) throw errorPublico(`Escribe por qué faltaron piezas (de ${MOTIVO_ROLLO_MIN} a ${MOTIVO_ROLLO_MAX} caracteres).`, 422);

    await OrdenCorteRolloPieza.destroy({ where: { idOrdenCorteRollo: fila.idDetalle }, transaction });
    await OrdenCorteRolloPieza.bulkCreate(filas, { transaction });
    await fila.update({ piezasRegistradasEn: ahora, piezasRegistradasPor: (actor.nombreUsuario || '').slice(0, 150) || null, motivoFaltantes: motivoOk }, { transaction });
    const esperadas = filas.reduce((s, f) => s + f.esperadas, 0);
    const sacadas = filas.reduce((s, f) => s + f.sacadas, 0);
    await OrdenCorteEstado.create({
        idOrdenCorte: corte.idOrdenCorte, accion: 'piezas_registradas', estadoAnterior: corte.estado, estadoNuevo: corte.estado,
        motivo: (`${codigo}: ${sacadas} de ${esperadas} piezas`
            + (faltantes.length ? `. Faltaron ${faltantes.map(f => `${f.pieza} ${f.talla} ×${f.faltan}`).join(', ')}. Motivo: ${motivoOk}` : '')).slice(0, 2000),
        ...columnasActor(actor)
    }, { transaction });
    return { codigo, esperadas, sacadas, faltantes };
}

/** "R-17: salieron 236 de 240 piezas; faltaron 4 (FRENTE S ×4)." */
export const mensajePiezasRollo = ({ codigo, esperadas, sacadas, faltantes }) => (faltantes.length
    ? `${codigo}: salieron ${sacadas} de ${esperadas} piezas; faltaron ${esperadas - sacadas} (${faltantes.map(f => `${f.pieza} ${f.talla} ×${f.faltan}`).join(', ')}).`
    : `${codigo}: salieron las ${esperadas} piezas completas.`);

/** Lo que se le dice a quien separó o soltó (portal del operador y panel). */
export function mensajeSeparados(rollos, numeroCorte, separar) {
    const lista = rollos.join(', ');
    const uno = rollos.length === 1;
    return separar
        ? `${lista} ${uno ? 'quedó separado' : 'quedaron separados'} para ${numeroCorte}.`
        : `${lista} ya no ${uno ? 'está separado' : 'están separados'} para ${numeroCorte}.`;
}

// ── Largo de los rollos separados, desde el portal (decidido con el dueño el 2026-12-12) ─
// Cuando los rollos separados para un corte sin tela terminan su reposo, el cortador escribe
// en "Órdenes de corte" cuánto mide cada uno y ve cuántas capas del trazo le caben. Al guardar,
// la orden toma esos rollos con TODAS las capas que les caben (asignarRollosCorte, lo mismo que
// "Guardar rollos" del panel: los mide, sale de "sin tela" y su hoja de corte sale como
// siempre). Desde ahí el rollo es de esa orden: ya no se devuelve (devolverRollosEnBodega).

/** Capas del trazo que caben en un largo (los dos en cm). Una sola cuenta: portal y servidor. */
export const capasQueCaben = (largoRolloCm, largoTrazoCm) =>
    (Number(largoTrazoCm) > 0 ? Math.floor(Number(largoRolloCm) / Number(largoTrazoCm)) : 0);

/**
 * Lee { rollos: [{ codigo: 'R-1', metros: '32.5' }] }. `metros` (con punto decimal, como los
 * manda la app) solo para un rollo sin medir; uno ya medido va sin metros.
 * @returns { rollos: [{ codigo, cm: Decimal | null }] } | { error }
 */
export function leerLargosRollos(body = {}) {
    const lista = Array.isArray(body.rollos) ? body.rollos : [];
    if (!lista.length) return { error: 'Escribe el largo de al menos un rollo.' };
    if (lista.length > LIMITES_CORTE.rollosMax) return { error: `Máximo ${LIMITES_CORTE.rollosMax} rollos a la vez.` };
    const rollos = [];
    for (const fila of lista) {
        const codigo = String(fila?.codigo ?? '').trim().slice(0, 20);
        if (!/^R-\d+$/.test(codigo) || rollos.some(r => r.codigo === codigo)) return { error: 'Uno de los rollos no es válido: recarga la página.' };
        const vacio = fila?.metros === undefined || fila?.metros === null || fila?.metros === '';
        const [cm] = vacio ? [null] : metrajesDesdeMetros([fila.metros]) || [];
        if (cm === undefined) return { error: `Escribe el largo de ${codigo} en metros (mayor a 0 y hasta ${METRAJE_ROLLO_MAX_M.toLocaleString('es-CO')} m).` };
        rollos.push({ codigo, cm });
    }
    return { rollos };
}

/**
 * Pasa a cortar un corte sin tela con sus rollos separados ya listos: cada uno con su largo
 * (escrito ahora si estaba sin medir) y todas las capas que le caben. Dentro de la transacción
 * del llamador. @returns { corte, rollos: [{ codigo, metros, capas }], capas }
 */
export async function pasarACortarSeparados({ numeroCorte, rollos: pedidos, actor, transaction, ahora = new Date() }) {
    if (!transaction) throw new Error('pasarACortarSeparados: va dentro de una transacción');
    const corte = await corteParaSeparar(numeroCorte, transaction);
    const codigos = pedidos.map(p => p.codigo);
    const filas = await InsumoRollo.findAll({ where: { codigoRollo: codigos }, transaction, lock: transaction.LOCK.UPDATE });
    if (filas.length !== codigos.length) throw errorPublico('Alguno de los rollos no existe: recarga la página.', 404);
    const largoTrazoCm = Number(corte.largoCm);
    const resumen = [];
    const rollosPedidos = pedidos.map(({ codigo, cm }) => {
        const r = filas.find(x => x.codigoRollo === codigo);
        if (r.idOrdenCorteSeparado !== corte.idOrdenCorte) throw errorPublico(`${codigo} no está separado para ${numeroCorte}: recarga la página.`, 409);
        if (estadoVisible(r, ahora) !== 'listo') throw errorPublico(`${codigo} todavía está en reposo: el largo se escribe cuando quede listo.`, 409);
        const medido = estaMedido(r);
        if (medido && cm) throw errorPublico(`${codigo} ya tiene su largo: recarga la página.`, 409);
        if (!medido && !cm) throw errorPublico(`Escribe el largo de ${codigo}.`, 422);
        const largoCm = medido ? Number(r.metrajeActualCm) : cm.toNumber();
        const capas = capasQueCaben(largoCm, largoTrazoCm);
        if (capas < 1) throw errorPublico(`${codigo} mide ${metrosTexto(largoCm)}: no le cabe ni una capa del trazo (${metrosTexto(largoTrazoCm)}). Suéltalo de ${numeroCorte}.`, 422);
        resumen.push({ codigo, metros: largoCm / 100, capas });
        return { idRollo: r.idRollo, capas, ...(medido ? {} : { metros: cm.div(100).toString() }) };
    });
    const { capas } = await asignarRollosCorte({ idOrdenCorte: corte.idOrdenCorte, rollosPedidos, actor, transaction });
    return { corte, rollos: resumen, capas };
}

/** "CT-5 quedó lista para cortar: R-4 (69,3 m, 11 capas). 11 capas en total." */
export const mensajePasarACortar = (numeroCorte, rollos, capas) =>
    `${numeroCorte} quedó lista para cortar: ${rollos.map(r => `${r.codigo} (${r.metros.toLocaleString('es-CO')} m, ${r.capas === 1 ? '1 capa' : `${r.capas} capas`})`).join(', ')}.`
    + (rollos.length > 1 ? ` ${capas} capas en total.` : '');
