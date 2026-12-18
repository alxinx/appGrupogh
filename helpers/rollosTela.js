import { Op } from 'sequelize';
import { InsumoRollo, InsumoRolloEstado, InsumoCapa, InsumoMovimiento, Material, Atributos, DetallesOrdenCompra, MesaCorte, OrdenCorte, OrdenCorteRollo } from '../models/index.js';
import { crearConCodigo, siguienteNumero } from './secuencias.js';
import { errorPublico } from './helpers.js';
import { dec, a4 } from './unidadesInsumo.js';
import { columnasActor, registrarSalidaAjuste, registrarEntrada } from './inventarioInsumos.js';
import { codigoEtiquetaRollo } from './etiquetaCodigo.js';
import { enviarExcelCodigos } from './excelCodigos.js';

// Rollos de tela (decidido con el dueño el 2026-11-21). Toda tela que entra queda "sin
// tender"; el operador elige los rollos que tiende y desde ahí reposan las horas del
// material (48 por defecto) antes de poder cortarse. Adelantar ese reposo o deshacer un
// tendido se hace a mano, con motivo y código de empleado, y queda en la bitácora.
//
// Qué se lleva por rollo: toda TELA, es decir materia prima que se gasta en cm. Comprada
// por rollo, nace un rollo por cada uno con su metraje; comprada por metro o kilo, una sola
// pieza con lo que llegó (también hay que tenderla).
//
// Comprada POR ROLLO (decidido con el dueño el 2026-12-01): al recibir no se miden. Cada
// rollo que el proveedor declaró se confirma con un interruptor y entra "sin medir", con sus
// kilos y su costo por rollo pero SIN capa: no suma cm al inventario. Se mide al usarlo en un
// corte (medirRollo), y ahí nace su capa en cm con el costo del rollo repartido en sus cm.
//
// Todo lo que mueve un rollo pasa por acá, dentro de la transacción del llamador, para que
// la suma de los rollos vivos de una capa no se separe de lo que la capa tiene.

export const REPOSO_HORAS_MAX = 720;   // 30 días: más que eso es un error de captura
export const METRAJE_ROLLO_MAX_M = 5000;
export const ROLLOS_POR_LINEA_MAX = 200;
// Un rollo de tela de más de 150 kg no se carga a mano. Lo usa también el portal del
// proveedor (LIMITES_DESPACHO.maxPesoKg): una sola copia del tope.
export const PESO_ROLLO_MAX_KG = 150;
export const DECIMALES_PESO_ROLLO = 3;

/** LOT-AAAA-NNN: el año en que entró y el consecutivo global (no se reinicia por año). */
export const codigoLote = (numero, fecha = new Date()) =>
    `LOT-${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric' }).format(fecha)}-${String(numero).padStart(3, '0')}`;

/**
 * Un lote nuevo: la tela + color de una recepción (decidido con el dueño el 2026-12-01). Lo
 * pide la recepción una vez por línea; todos los rollos de esa línea que entran juntos lo
 * comparten. Es lo que el panel de corte agrupa para medir y tender.
 */
export const nuevoLote = async (transaction) => codigoLote(await siguienteNumero('lote_tela', transaction));

/** ¿El rollo ya tiene metros? Uno sin medir no tiene capa ni metraje. */
export const estaMedido = (rollo) => rollo.metrajeInicialCm !== null && rollo.metrajeInicialCm !== undefined;

/** Kilos de un rollo escritos a mano ("22,8" o "22.8"): Decimal, o null si no sirve. */
export const pesoRolloDesdeTexto = (crudo) => {
    let texto = String(crudo ?? '').trim();
    if (/^\d+,\d+$/.test(texto)) texto = texto.replace(',', '.');
    if (!new RegExp(`^\\d{1,3}(\\.\\d{1,${DECIMALES_PESO_ROLLO}})?$`).test(texto)) return null;
    const kg = dec(texto);
    return kg.gt(0) && kg.lte(PESO_ROLLO_MAX_KG) ? kg : null;
};

/** ¿Este material se lleva por rollo? Telas: materia prima que se gasta en cm. */
export const esTelaPorRollo = (material) => material?.tipo === 'materia_prima' && material.unidadConsumo === 'cm';

/**
 * El estado que se muestra. El guardado es sin_tender / tendido / en_corte / agotado;
 * "tendido" se ve como "en reposo" hasta `listoDesde` y como "listo" desde ahí.
 */
export const estadoVisible = (rollo, ahora = new Date()) => {
    if (rollo.estado !== 'tendido') return rollo.estado;
    return rollo.listoDesde && new Date(rollo.listoDesde) <= ahora ? 'listo' : 'en_reposo';
};

export const ETIQUETA_ESTADO_ROLLO = {
    sin_tender: 'Sin tender',
    en_reposo: 'En reposo',
    listo: 'Listo para cortar',
    en_corte: 'En corte',
    agotado: 'Agotado',
    devuelto: 'Devuelto al proveedor'
};

const sumarHoras = (fecha, horas) => new Date(fecha.getTime() + horas * 3600 * 1000);

const constancia = (rollo, { accion, desde, hacia, cantidadCm = null, motivo = null }, actor, transaction) =>
    InsumoRolloEstado.create({
        idRollo: rollo.idRollo, accion, estadoAnterior: desde, estadoNuevo: hacia,
        cantidadCm: cantidadCm === null ? null : a4(cantidadCm), motivo, ...columnasActor(actor)
    }, { transaction });

// ── Entrada ──────────────────────────────────────────────────────────────────────────────

/**
 * Crea los rollos de una capa recién entrada. `metrajesCm` es la lista de lo que mide cada
 * uno (en cm); su suma tiene que ser la cantidad de la capa. Nacen sin tender.
 * `codigos` (opcional): los códigos ya reservados para estos rollos, en el mismo orden (los
 * que el proveedor declaró y el operador etiquetó antes de recibir). Los que falten toman
 * el siguiente número de la secuencia.
 */
export async function crearRollos({ capa, metrajesCm, codigos = [], lote = null, actor, transaction }) {
    if (!transaction) throw new Error('crearRollos: va dentro de una transacción');
    const total = metrajesCm.reduce((s, m) => s.plus(dec(m)), dec(0));
    if (!total.eq(dec(capa.cantidadInicial))) throw new Error('crearRollos: los rollos no suman lo que entró a la capa');
    const creados = [];
    for (const [i, m] of metrajesCm.entries()) {
        // Uno por uno: cada rollo toma su código reservado o su número de SECUENCIAS.
        // Acotado por ROLLOS_POR_LINEA_MAX.
        const datos = {
            idCapa: capa.idCapa, idMaterial: capa.idMaterial, idAtributoColor: capa.idAtributoColor ?? null,
            metrajeInicialCm: a4(m), metrajeActualCm: a4(m), estado: 'sin_tender', lote
        };
        const rollo = codigos[i]
            ? await InsumoRollo.create({ ...datos, codigoRollo: codigos[i] }, { transaction })
            : await crearConCodigo(InsumoRollo, 'codigoRollo', 'R-', 'rollo_tela', datos, transaction);
        await constancia(rollo, { accion: 'recibido', desde: null, hacia: 'sin_tender', cantidadCm: m }, actor, transaction);
        creados.push(rollo);
    }
    return creados;
}

/**
 * Rollos que llegan sin medir (tela pedida por rollo). `rollos`: [{ codigo, pesoKg, lote? }] —
 * el código reservado del despacho declarado, o null para uno que no venía en él (toma el
 * siguiente de la secuencia). Sin capa: el costo por rollo queda en el rollo hasta medirlo.
 * Lote: el que el rollo traía reservado del despacho; uno que no venía en él toma el del
 * primer rollo declarado de esta misma entrega, o uno nuevo si ninguno lo trae.
 */
export async function crearRollosSinMedir({ detalle, rollos, costoRollo, ivaRollo, actor, transaction }) {
    if (!transaction) throw new Error('crearRollosSinMedir: va dentro de una transacción');
    const loteDeEntrega = rollos.find(r => r.lote)?.lote || await nuevoLote(transaction);
    const creados = [];
    for (const { codigo, pesoKg, lote: loteReservado } of rollos) {
        const lote = loteReservado || loteDeEntrega;
        // Uno por uno, acotado por ROLLOS_POR_LINEA_MAX (mismo motivo que crearRollos).
        const datos = {
            idCapa: null, idMaterial: detalle.idMaterial, idAtributoColor: detalle.idAtributoColor ?? null,
            metrajeInicialCm: null, metrajeActualCm: null, pesoKg: dec(pesoKg).toFixed(DECIMALES_PESO_ROLLO),
            idDetalleOrdenCompra: detalle.idDetalleOrdenCompra, costoRollo: a4(costoRollo), ivaRollo: a4(ivaRollo),
            estado: 'sin_tender', lote
        };
        const rollo = codigo
            ? await InsumoRollo.create({ ...datos, codigoRollo: codigo }, { transaction })
            : await crearConCodigo(InsumoRollo, 'codigoRollo', 'R-', 'rollo_tela', datos, transaction);
        await constancia(rollo, { accion: 'recibido', desde: null, hacia: 'sin_tender', motivo: `Sin medir: ${dec(pesoKg).toString()} kg` }, actor, transaction);
        creados.push(rollo);
    }
    return creados;
}

/**
 * Mide un rollo que entró sin medir: nace su capa con esos cm (origen compra, de su línea) y
 * el costo del rollo repartido en ellos, y la línea suma esos cm a lo recibido. Lo llama la
 * orden de corte al elegir el rollo. 409 si otro lo midió en el medio.
 */
export async function medirRollo({ idRollo, idMaterial, metrajeCm, actor, transaction }) {
    if (!transaction) throw new Error('medirRollo: va dentro de una transacción');
    const [rollo] = await bloquear({ idRollo, idMaterial }, transaction);
    if (!rollo) throw errorPublico('Ese rollo no es de esta tela.', 404);
    if (estaMedido(rollo)) throw errorPublico(`${rollo.codigoRollo} ya se midió: recarga la página.`, 409);
    const cm = dec(metrajeCm);
    const capa = await registrarEntrada({
        idMaterial: rollo.idMaterial,
        idAtributoColor: rollo.idAtributoColor,
        cantidad: cm,
        costoUnitario: dec(rollo.costoRollo).div(cm),
        ivaUnitario: dec(rollo.ivaRollo || 0).div(cm),
        origen: 'compra',
        idDetalleOrdenCompra: rollo.idDetalleOrdenCompra,
        motivo: `${rollo.codigoRollo}: medido (${cm.div(100).toString()} m)`,
        actor,
        transaction
    });
    const [filas] = await InsumoRollo.update(
        { idCapa: capa.idCapa, metrajeInicialCm: a4(cm), metrajeActualCm: a4(cm), medidoEn: new Date() },
        { where: { idRollo, metrajeInicialCm: null }, transaction });
    if (!filas) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
    if (rollo.idDetalleOrdenCompra) {
        await DetallesOrdenCompra.increment({ cantidadConsumoRecibida: a4(cm) }, { where: { idDetalleOrdenCompra: rollo.idDetalleOrdenCompra }, transaction });
    }
    await constancia(rollo, { accion: 'medido', desde: rollo.estado, hacia: rollo.estado, cantidadCm: cm }, actor, transaction);
    return { ...rollo.get({ plain: true }), idCapa: capa.idCapa, metrajeInicialCm: a4(cm), metrajeActualCm: a4(cm) };
}

/**
 * Corrige el largo de un rollo ya medido (2026-12-18). Solo mientras su capa esté intacta (nada
 * reservado, gastado ni dado de baja): la capa toma el largo nuevo y el costo del rollo se
 * reparte otra vez en esos cm, la línea de compra ajusta lo recibido y el libro de movimientos
 * deja la diferencia (ajuste de entrada o de salida) con el motivo. Va dentro de la transacción
 * del llamador y con el rollo ya bloqueado. @returns { antesCm, ahoraCm } (números)
 */
export async function corregirLargoMedido({ rollo, cm, motivo, actor, transaction }) {
    if (!transaction) throw new Error('corregirLargoMedido: va dentro de una transacción');
    if (!estaMedido(rollo) || !rollo.idCapa) throw errorPublico(`${rollo.codigoRollo} no está medido: se le escribe el largo.`, 409);
    const capa = await InsumoCapa.findByPk(rollo.idCapa, { transaction, lock: transaction.LOCK.UPDATE });
    if (!capa) throw errorPublico('Ese rollo no tiene su capa: recarga la página.', 409);
    const antes = dec(capa.cantidadInicial);
    if (!dec(capa.cantidadDisponible).eq(antes)) {
        throw errorPublico(`${rollo.codigoRollo} ya tiene tela usada, reservada o dada de baja: su largo ya no se corrige.`, 409);
    }
    const nuevo = dec(cm);
    if (nuevo.eq(antes)) throw errorPublico(`${rollo.codigoRollo} ya mide ${nuevo.div(100).toString()} m.`, 422);
    const costoUnitario = dec(rollo.costoRollo).div(nuevo);
    await capa.update({
        cantidadInicial: a4(nuevo), cantidadDisponible: a4(nuevo),
        costoUnitario: a4(costoUnitario), ivaUnitario: a4(dec(rollo.ivaRollo || 0).div(nuevo))
    }, { transaction });
    const [filas] = await InsumoRollo.update({ metrajeInicialCm: a4(nuevo), metrajeActualCm: a4(nuevo) },
        { where: { idRollo: rollo.idRollo, estado: 'tendido' }, transaction });
    if (!filas) throw errorPublico('El rollo cambió mientras tanto. Intenta de nuevo.', 409);
    if (rollo.idDetalleOrdenCompra) {
        await DetallesOrdenCompra.increment({ cantidadConsumoRecibida: a4(nuevo.minus(antes)) },
            { where: { idDetalleOrdenCompra: rollo.idDetalleOrdenCompra }, transaction });
    }
    await InsumoMovimiento.create({
        idCapa: capa.idCapa, idMaterial: capa.idMaterial, tipo: nuevo.gt(antes) ? 'ajuste_entrada' : 'ajuste_salida',
        cantidad: a4(nuevo.minus(antes).abs()), costoUnitario: a4(costoUnitario), idDetalleOrdenCompra: rollo.idDetalleOrdenCompra,
        motivo: `${rollo.codigoRollo}: largo corregido de ${antes.div(100).toString()} a ${nuevo.div(100).toString()} m (${motivo})`.slice(0, 300),
        ...columnasActor(actor)
    }, { transaction });
    await constancia(rollo, { accion: 'medido', desde: rollo.estado, hacia: rollo.estado, cantidadCm: nuevo,
        motivo: `Largo corregido de ${antes.div(100).toString()} m a ${nuevo.div(100).toString()} m: ${motivo}`.slice(0, 300) }, actor, transaction);
    return { antesCm: antes.toNumber(), ahoraCm: nuevo.toNumber() };
}

/**
 * Lee los metrajes de los rollos que llegan (en METROS, como los trae la etiqueta del rollo)
 * y los devuelve en cm. null si alguno no sirve.
 */
export const metrajesDesdeMetros = (lista) => {
    if (!Array.isArray(lista) || !lista.length || lista.length > ROLLOS_POR_LINEA_MAX) return null;
    const cm = [];
    for (const crudo of lista) {
        const texto = String(crudo ?? '').trim();
        if (!/^\d{1,6}(\.\d{1,2})?$/.test(texto)) return null;
        const m = dec(texto);
        if (!m.gt(0) || m.gt(METRAJE_ROLLO_MAX_M)) return null;
        cm.push(m.times(100));
    }
    return cm;
};

// ── Estado ───────────────────────────────────────────────────────────────────────────────

const bloquear = (where, transaction) => InsumoRollo.findAll({
    where, lock: transaction.LOCK.UPDATE, transaction,
    include: [{ model: Material, as: 'material', attributes: ['idMaterial', 'reposoHoras'] }]
});

/**
 * Tiende estos rollos de un material: sin tender → en reposo por las horas del material.
 * `mesa` ({ idMesa, nombre }, opcional): la mesa del panel de corte en que quedan tendidos.
 * `reposoHoras` (opcional): las horas de ESTE tendido si el cortador cambió las de la tela; la
 * tela no cambia y la bitácora anota las dos.
 */
export async function tenderRollos({ idMaterial, idsRollo, mesa = null, reposoHoras = null, actor, transaction, ahora = new Date() }) {
    const ids = [...new Set((idsRollo || []).map(String))];
    if (!ids.length) throw errorPublico('Elige al menos un rollo para tender.');
    const rollos = await bloquear({ idRollo: ids, idMaterial }, transaction);
    if (rollos.length !== ids.length) throw errorPublico('Alguno de los rollos no es de esta tela.', 404);
    const noSinTender = rollos.filter(r => r.estado !== 'sin_tender');
    if (noSinTender.length) throw errorPublico(`${noSinTender.map(r => r.codigoRollo).join(', ')} ya no está sin tender: recarga la página.`, 409);

    for (const r of rollos) {
        const recomendadas = r.material.reposoHoras;   // NOT NULL, y bloquear() siempre trae el material
        const horas = reposoHoras ?? recomendadas;
        const listoDesde = sumarHoras(ahora, horas);
        const notas = [mesa ? `En ${mesa.nombre}` : null, horas !== recomendadas ? `Reposo ${horas} h (recomendadas ${recomendadas} h)` : null].filter(Boolean);
        const [filas] = await InsumoRollo.update(
            { estado: 'tendido', tendidoEn: ahora, listoDesde, listoProgramado: listoDesde, idMesa: mesa?.idMesa ?? null },
            { where: { idRollo: r.idRollo, estado: 'sin_tender' }, transaction });
        if (!filas) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
        await constancia(r, { accion: 'tendido', desde: 'sin_tender', hacia: 'tendido', motivo: notas.join(' · ') || null }, actor, transaction);
    }
    return rollos.length;
}

// Terminar el reposo hasta 90 minutos antes de lo programado se toma como a tiempo; más que
// eso queda marcado como "finalizado manualmente" (decidido con el dueño el 2026-12-02).
export const MARGEN_ADELANTO_MIN = 90;

/** "5 h 20 min", "45 min": cuánto se adelantó un reposo. */
export const duracionTexto = (ms) => {
    const min = Math.max(0, Math.round(ms / 60000));
    const h = Math.floor(min / 60);
    return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
};

/** Cuánto se adelantó (ms) si pasa el margen, o null si se tomó como a tiempo. */
export const adelantoMarcado = (listoProgramado, finalizadoEn) => {
    if (!listoProgramado || !finalizadoEn) return null;
    const ms = new Date(listoProgramado).getTime() - new Date(finalizadoEn).getTime();
    return ms > MARGEN_ADELANTO_MIN * 60000 ? ms : null;
};

/**
 * Adelanta el reposo: el rollo queda listo para cortar ya. Motivo obligatorio. Si se adelanta
 * más que el margen, la constancia lo dice sola: "Finalizado manualmente 5 h 20 min antes de
 * lo recomendado · <motivo>", con el empleado del código (columnas del actor).
 */
export async function adelantarReposo({ idRollo, motivo, actor, transaction, ahora = new Date() }) {
    const [rollo] = await bloquear({ idRollo }, transaction);
    if (!rollo) throw errorPublico('Ese rollo no existe.', 404);
    if (estadoVisible(rollo, ahora) !== 'en_reposo') throw errorPublico(`${rollo.codigoRollo} no está en reposo: recarga la página.`, 409);
    const antes = adelantoMarcado(rollo.listoProgramado ?? rollo.listoDesde, ahora);
    await rollo.update({ listoDesde: ahora, listoProgramado: rollo.listoProgramado ?? rollo.listoDesde }, { transaction });
    const nota = antes ? `Finalizado manualmente ${duracionTexto(antes)} antes de lo recomendado · ${motivo}`.slice(0, 300) : motivo;
    await constancia(rollo, { accion: 'listo_adelantado', desde: 'tendido', hacia: 'tendido', motivo: nota }, actor, transaction);
    return rollo;
}

// Motivo de adelantar o deshacer: una sola regla para el panel y el portal del operador.
export const MOTIVO_ROLLO_MIN = 5;
export const MOTIVO_ROLLO_MAX = 300;
/** El motivo escrito, recortado, o null si no cumple el largo. */
export const leerMotivoRollo = (crudo) => {
    const motivo = String(crudo ?? '').trim();
    return motivo.length >= MOTIVO_ROLLO_MIN && motivo.length <= MOTIVO_ROLLO_MAX ? motivo : null;
};

/**
 * Valida una acción del panel de corte sobre rollos de un lote con motivo ("Finalizar reposo",
 * "Devolver rollo"; lo mismo valida el navegador). Body: { rollos: ['R-1', …], motivo }.
 * `que` completa el mensaje del motivo. Devuelve { datos: { codigos, motivo } } o { error }.
 */
/** La lista de códigos de rollo de un body (`rollos: ['R-1', …]`): { codigos } o { error }. */
export function leerCodigosRollos(body = {}) {
    const lista = Array.isArray(body.rollos) ? body.rollos : [];
    if (!lista.length) return { error: 'Elige al menos un rollo.' };
    if (lista.length > ROLLOS_POR_LINEA_MAX) return { error: `Máximo ${ROLLOS_POR_LINEA_MAX} rollos a la vez.` };
    const codigos = [...new Set(lista.map(c => String(c ?? '').trim().slice(0, 20)))];
    if (codigos.length !== lista.length || codigos.some(c => !/^R-\d+$/.test(c))) return { error: 'Uno de los rollos no es válido: recarga la página.' };
    return { codigos };
}

export function validarRollosConMotivo(body = {}, que = 'se finaliza el reposo') {
    const { codigos, error } = leerCodigosRollos(body);
    if (error) return { error };
    const motivo = leerMotivoRollo(body.motivo);
    if (!motivo) return { error: `Explica por qué ${que} (entre ${MOTIVO_ROLLO_MIN} y ${MOTIVO_ROLLO_MAX} caracteres).` };
    return { datos: { codigos, motivo } };
}

export const validarFinalizarExtendido = (body) => validarRollosConMotivo(body, 'se finaliza el reposo');

/**
 * Finaliza el extendido de rollos de un lote (panel de corte, decidido con el dueño el
 * 2026-12-02): quedan listos para cortar ya, para que entren en la orden de corte. Es el mismo
 * "adelantar el reposo" del panel (adelantarReposo, con su constancia y su motivo), por código
 * de rollo dentro del lote. Dentro de la transacción del llamador.
 */
export async function finalizarExtendidoLote({ lote, codigos, motivo, actor, transaction, ahora = new Date() }) {
    if (!transaction) throw new Error('finalizarExtendidoLote: va dentro de una transacción');
    const filas = await InsumoRollo.findAll({ where: { lote, codigoRollo: codigos }, attributes: ['idRollo', 'codigoRollo'], transaction });
    if (filas.length !== codigos.length) throw errorPublico('Alguno de los rollos no es de este lote: recarga la página.', 404);
    for (const r of filas) await adelantarReposo({ idRollo: r.idRollo, motivo, actor, transaction, ahora });
    return filas.length;
}

/** Deshace un tendido (en reposo o listo, todavía sin cortar): vuelve a sin tender. Motivo obligatorio. */
export async function deshacerTendido({ idRollo, motivo, actor, transaction }) {
    const [rollo] = await bloquear({ idRollo }, transaction);
    if (!rollo) throw errorPublico('Ese rollo no existe.', 404);
    if (rollo.estado !== 'tendido') throw errorPublico(`${rollo.codigoRollo} no está tendido: recarga la página.`, 409);
    // Ya no reposa: si estaba apartado para un corte, se suelta.
    await rollo.update({ estado: 'sin_tender', tendidoEn: null, listoDesde: null, listoProgramado: null, idMesa: null, idOrdenCorteSeparado: null, separadoEn: null }, { transaction });
    await constancia(rollo, { accion: 'tendido_deshecho', desde: 'tendido', hacia: 'sin_tender', motivo }, actor, transaction);
    return rollo;
}

// ── Medir y tender un lote (panel de corte) ──────────────────────────────────────────────

// El ancho de una tela, en metros con hasta 2 decimales (el panel lo pide así).
const ANCHO_MIN_M = 0.3;
const ANCHO_MAX_M = 4;
export const LOTE_RE = /^LOT-\d{4}-\d{3,}$/;

/** Ancho escrito en metros ("1,50" o "1.5") → cm como Decimal, o null si no sirve. */
export const anchoDesdeMetros = (crudo) => {
    let texto = String(crudo ?? '').trim();
    if (/^\d+,\d+$/.test(texto)) texto = texto.replace(',', '.');
    if (!/^\d(\.\d{1,2})?$/.test(texto)) return null;
    const m = dec(texto);
    return m.gte(ANCHO_MIN_M) && m.lte(ANCHO_MAX_M) ? m.times(100) : null;
};

/**
 * Valida "Medir y Tender" (lo mismo valida el navegador). Body: { idMesa, rollos: [{ codigo,
 * anchoM, metros? }] }. Cada rollo trae SU ancho (cada rollo mide distinto, decidido con el
 * dueño el 2026-12-01; el ancho de referencia y su tolerancia del panel solo avisan). `metros`
 * es opcional (2026-12-02): si un rollo sin medir no lo trae, se tiende igual y se mide en la
 * orden de corte; en uno ya medido se ignora (no se re-mide). `idMesa` también es opcional.
 * Devuelve { datos } o { error }.
 */
export function validarMedirYTender(body = {}) {
    // La mesa es opcional (2026-12-02: el modal del panel ya no la pide); si viene, válida.
    const sinMesa = body.idMesa === undefined || body.idMesa === null || body.idMesa === '';
    const idMesa = sinMesa ? null : Number(body.idMesa);
    if (!sinMesa && (!Number.isInteger(idMesa) || idMesa < 1)) return { error: 'La mesa no es válida: recarga la página.' };
    // Horas de reposo de ESTE tendido (2026-12-02): sin valor, las de la tela.
    const sinReposo = body.reposoHoras === undefined || body.reposoHoras === null || String(body.reposoHoras).trim() === '';
    const reposoHoras = sinReposo ? null : Number(String(body.reposoHoras).trim());
    if (!sinReposo && (!/^\d{1,3}$/.test(String(body.reposoHoras).trim()) || reposoHoras > REPOSO_HORAS_MAX)) {
        return { error: `Las horas de reposo van en horas enteras, de 0 a ${REPOSO_HORAS_MAX}.` };
    }
    const lista = Array.isArray(body.rollos) ? body.rollos : [];
    if (!lista.length) return { error: 'Elige al menos un rollo para tender.' };
    if (lista.length > ROLLOS_POR_LINEA_MAX) return { error: `Máximo ${ROLLOS_POR_LINEA_MAX} rollos a la vez.` };
    const vistos = new Set();
    const rollos = [];
    for (const r of lista) {
        const codigo = String(r?.codigo ?? '').trim().slice(0, 20);
        if (!/^R-\d+$/.test(codigo)) return { error: 'Uno de los rollos no es válido: recarga la página.' };
        if (vistos.has(codigo)) return { error: `${codigo} está dos veces.` };
        vistos.add(codigo);
        const sinMetros = r.metros === undefined || r.metros === null || String(r.metros).trim() === '';
        const [metrajeCm] = sinMetros ? [null] : (metrajesDesdeMetros([r.metros]) || [undefined]);
        if (metrajeCm === undefined) return { error: `Los metros de ${codigo} no son válidos (mayor a 0, hasta ${METRAJE_ROLLO_MAX_M.toLocaleString('es-CO')} m, máximo 2 decimales).` };
        const anchoCm = anchoDesdeMetros(r.anchoM);
        if (!anchoCm) return { error: `Escribe el ancho de ${codigo} en metros (entre ${ANCHO_MIN_M} y ${ANCHO_MAX_M}, máximo 2 decimales).` };
        rollos.push({ codigo, metrajeCm, anchoCm });
    }
    return { datos: { idMesa, reposoHoras, rollos } };
}

/**
 * Mide y tiende rollos de un lote en una mesa (panel de corte, decidido con el dueño el
 * 2026-12-01): el cortador escribe los metros de cada rollo sin medir (nace su capa,
 * medirRollo), el ancho de cada rollo, y quedan tendidos en esa mesa reposando las horas del
 * material. La mesa tiene que estar activa y libre: se bloquea (FOR UPDATE) para que dos
 * tablets no tiendan dos lotes en la misma. Dentro de la transacción del llamador.
 */
export async function medirYTenderLote({ lote, idMesa = null, reposoHoras = null, rollos, actor, transaction, ahora = new Date() }) {
    if (!transaction) throw new Error('medirYTenderLote: va dentro de una transacción');
    const mesa = idMesa === null ? null : await MesaCorte.findOne({ where: { idMesa, activa: true }, lock: transaction.LOCK.UPDATE, transaction });
    if (idMesa !== null && !mesa) throw errorPublico('Esa mesa no existe o está desactivada.', 404);
    if (mesa && await InsumoRollo.count({ where: { idMesa, estado: 'tendido' }, transaction })) {
        throw errorPublico(`${mesa.nombre} ya tiene tela tendida: elige otra mesa.`, 409);
    }

    const codigos = rollos.map(r => r.codigo);
    const filas = await InsumoRollo.findAll({ where: { lote, codigoRollo: codigos }, lock: transaction.LOCK.UPDATE, transaction });
    if (filas.length !== codigos.length) throw errorPublico('Alguno de los rollos no es de este lote: recarga la página.', 404);
    const ocupados = filas.filter(r => r.estado !== 'sin_tender');
    if (ocupados.length) throw errorPublico(`${ocupados.map(r => r.codigoRollo).join(', ')} ya se tendió: recarga la página.`, 409);
    const idMaterial = filas[0].idMaterial;

    const porCodigo = new Map(filas.map(r => [r.codigoRollo, r]));
    for (const { codigo, metrajeCm, anchoCm } of rollos) {
        const rollo = porCodigo.get(codigo);
        // Sin metros sigue sin medir: se mide al elegirlo en la orden de corte.
        if (!estaMedido(rollo) && metrajeCm) await medirRollo({ idRollo: rollo.idRollo, idMaterial, metrajeCm, actor, transaction });
        await InsumoRollo.update({ anchoCm: anchoCm.toFixed(2) }, { where: { idRollo: rollo.idRollo }, transaction });
    }
    await tenderRollos({ idMaterial, idsRollo: filas.map(r => r.idRollo), mesa, reposoHoras, actor, transaction, ahora });
    return { mesa: mesa?.nombre ?? null, rollos: filas.length };
}

// ── Devolver un rollo que ya está en bodega (panel de corte, 2026-12-02) ─────────────────
// El cortador, al tender, descubre un defecto: el rollo sale de bodega y vuelve al proveedor.
// Si estaba medido, sus cm salen de SU capa (baja); la línea de compra deja de contarlo como
// recibido. Lo del proveedor (cupo, correo, portal) lo hace devolverRollosDeBodega
// (helpers/despachosProveedor.js), que llama a esto.

/**
 * Pasa a "devuelto" rollos de un lote que siguen en bodega (sin tender o tendidos). Dentro de
 * la transacción del llamador. Devuelve [{ codigo, idDetalleOrdenCompra, pesoKg }].
 */
export async function devolverRollosEnBodega({ lote, codigos, motivo, actor, transaction }) {
    if (!transaction) throw new Error('devolverRollosEnBodega: va dentro de una transacción');
    const filas = await InsumoRollo.findAll({ where: { lote, codigoRollo: codigos }, lock: transaction.LOCK.UPDATE, transaction });
    if (filas.length !== codigos.length) throw errorPublico('Alguno de los rollos no es de este lote: recarga la página.', 404);
    // En el orden en que se eligieron: sin esto MySQL los da en el de su índice (UUID al azar)
    // y el resumen del historial y del correo cambiaba de una vez a otra.
    filas.sort((x, y) => codigos.indexOf(x.codigoRollo) - codigos.indexOf(y.codigoRollo));
    const fuera = filas.filter(r => !['sin_tender', 'tendido'].includes(r.estado));
    if (fuera.length) throw errorPublico(`${fuera.map(r => r.codigoRollo).join(', ')} ya no está en bodega: recarga la página.`, 409);
    // Un rollo que ya es de una orden de corte (su largo y sus capas ya se pusieron) no se
    // devuelve (decidido con el dueño el 2026-12-12): queda listo para cortar en esa orden.
    const enCorte = await OrdenCorteRollo.findAll({
        where: { idRollo: filas.map(r => r.idRollo) }, transaction,
        include: [{ model: OrdenCorte, as: 'ordenCorte', attributes: ['numeroCorte'], where: { estado: ['borrador', 'cortada'] } }]
    });
    if (enCorte.length) {
        const r = filas.find(x => x.idRollo === enCorte[0].idRollo);
        throw errorPublico(`${r.codigoRollo} ya está en la orden de corte ${enCorte[0].ordenCorte.numeroCorte}: no se puede devolver.`, 409);
    }

    const devueltos = [];
    for (const r of filas) {
        const medido = estaMedido(r);
        const queda = medido ? dec(r.metrajeActualCm) : dec(0);
        if (queda.gt(0)) {
            await registrarSalidaAjuste({ idMaterial: r.idMaterial, idCapa: r.idCapa, cantidad: queda, motivo: `${r.codigoRollo}: devuelto al proveedor · ${motivo}`, actor, transaction });
        }
        const [n] = await InsumoRollo.update(
            { estado: 'devuelto', tendidoEn: null, listoDesde: null, listoProgramado: null, idMesa: null, idOrdenCorteSeparado: null, separadoEn: null, ...(medido ? { metrajeActualCm: a4(0) } : {}) },
            { where: { idRollo: r.idRollo, estado: r.estado }, transaction });
        if (!n) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
        // La línea de compra ya no lo cuenta como recibido (ni sus cm, si se midió).
        if (r.idDetalleOrdenCompra) {
            const detalle = await DetallesOrdenCompra.findByPk(r.idDetalleOrdenCompra, { attributes: ['idDetalleOrdenCompra', 'unidadCompra'], transaction });
            const menos = {
                ...(detalle?.unidadCompra === 'rollo' ? { cantidadRecibida: 1 } : {}),
                ...(queda.gt(0) ? { cantidadConsumoRecibida: a4(queda) } : {})
            };
            if (Object.keys(menos).length) await DetallesOrdenCompra.decrement(menos, { where: { idDetalleOrdenCompra: r.idDetalleOrdenCompra }, transaction });
        }
        await constancia(r, { accion: 'devuelto', desde: r.estado, hacia: 'devuelto', cantidadCm: queda.gt(0) ? queda : null, motivo }, actor, transaction);
        devueltos.push({ codigo: r.codigoRollo, idDetalleOrdenCompra: r.idDetalleOrdenCompra, pesoKg: r.pesoKg === null ? null : Number(r.pesoKg) });
    }
    return devueltos;
}

// ── Salida por ajuste ────────────────────────────────────────────────────────────────────

/**
 * Salida por conteo físico de un rollo puntual: baja su metraje y sale de SU capa (no FIFO).
 * Un rollo que queda en 0 pasa a agotado.
 */
export async function salidaDeRollo({ idMaterial, idRollo, cantidad, motivo, actor, transaction }) {
    const [rollo] = await bloquear({ idRollo, idMaterial }, transaction);
    if (!rollo) throw errorPublico('Ese rollo no es de esta tela.', 404);
    if (!['sin_tender', 'tendido'].includes(rollo.estado)) throw errorPublico(`${rollo.codigoRollo} no está en bodega.`, 409);
    if (!estaMedido(rollo)) throw errorPublico(`${rollo.codigoRollo} todavía no está medido: se mide al usarlo en un corte.`, 409);
    const sale = dec(cantidad);
    if (sale.gt(dec(rollo.metrajeActualCm))) {
        throw errorPublico(`${rollo.codigoRollo} tiene ${a4(rollo.metrajeActualCm).replace(/\.?0+$/, '')} cm: no pueden salir más.`, 409);
    }
    await registrarSalidaAjuste({ idMaterial, idCapa: rollo.idCapa, cantidad: sale, motivo: `${rollo.codigoRollo}: ${motivo}`, actor, transaction });
    const antes = rollo.estado;
    const queda = dec(rollo.metrajeActualCm).minus(sale);
    const hacia = queda.gt(0) ? antes : 'agotado';
    await rollo.update({ metrajeActualCm: a4(queda), estado: hacia }, { transaction });
    await constancia(rollo, { accion: 'ajuste_salida', desde: antes, hacia, cantidadCm: sale, motivo }, actor, transaction);
    return rollo;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────────

/** Los rollos en bodega de un material (sin agotados), para el perfil y el ajuste. */
export async function rollosEnBodega(idMaterial, ahora = new Date(), transaction = null) {
    const rollos = await InsumoRollo.findAll({
        transaction,   // con la del llamador ve lo que ella acaba de escribir (un rollo recién medido)
        where: { idMaterial, estado: { [Op.ne]: 'agotado' } },
        include: [{ model: Atributos, as: 'color', attributes: ['idAtributo', 'valor', 'codigo1'] }],
        order: [['createdAt', 'ASC'], ['codigoRollo', 'ASC']]
    });
    return rollos.map(r => ({
        idRollo: r.idRollo,
        codigo: r.codigoRollo,
        color: r.color?.valor ?? null,
        colorHex: r.color?.codigo1 ?? null,
        idAtributoColor: r.idAtributoColor,
        // null = sin medir: entró confirmado con sus kilos y se mide al cortarlo.
        sinMedir: !estaMedido(r),
        metrajeCm: estaMedido(r) ? a4(r.metrajeActualCm) : null,
        metrajeInicialCm: estaMedido(r) ? a4(r.metrajeInicialCm) : null,
        pesoKg: r.pesoKg === null ? null : Number(r.pesoKg),
        // El ancho medido al tender (panel de corte); null si se tendió sin medirlo.
        anchoCm: r.anchoCm === null ? null : Number(r.anchoCm),
        estado: estadoVisible(r, ahora),
        tendidoEn: r.tendidoEn,
        listoDesde: r.listoDesde,
        // Apartado para un corte sin tela (helpers/ordenesCorte.js): las demás órdenes no lo ven.
        separadoPara: r.idOrdenCorteSeparado,
        entro: r.createdAt
    }));
}

// ── Etiquetas ────────────────────────────────────────────────────────────────────────────

const ETIQUETAS_POR_PDF_MAX = 300;

/**
 * Lo que va en la etiqueta de cada rollo, en el orden en que llegaron los ids (el de la
 * recepción o el de la lista): código, tela, color, metros de la etiqueta del proveedor,
 * fecha de entrada y orden de compra. Una sola consulta (CLAUDE.md §7).
 */
export async function datosEtiquetasRollos(ids) {
    const unicos = [...new Set(ids.map(String))].slice(0, ETIQUETAS_POR_PDF_MAX);
    if (!unicos.length) return [];
    const filas = await InsumoRollo.sequelize.query(`
        SELECT r.idRollo, r.codigoRollo, r.lote, r.metrajeInicialCm, r.pesoKg, r.createdAt,
               m.nombre material, a.valor color, o.numeroOrden
        FROM INSUMOS_ROLLOS r
        JOIN MATERIAL m ON m.idMaterial = r.idMaterial
        LEFT JOIN ATRIBUTOS a ON a.idAtributo = r.idAtributoColor
        LEFT JOIN INSUMOS_CAPAS c ON c.idCapa = r.idCapa
        LEFT JOIN DETALLES_ORDEN_COMPRA d ON d.idDetalleOrdenCompra = COALESCE(c.idDetalleOrdenCompra, r.idDetalleOrdenCompra)
        LEFT JOIN ORDENES_COMPRA o ON o.idOrdenCompra = d.idOrdenCompra
        WHERE r.idRollo IN (:ids)`,
        { replacements: { ids: unicos }, type: InsumoRollo.sequelize.QueryTypes.SELECT });
    const porId = new Map(filas.map(f => [f.idRollo, f]));
    return unicos.map(id => porId.get(id)).filter(Boolean);
}

/**
 * Los códigos de barras de estos rollos en Excel, en vez de imprimirlos: la misma planilla
 * del listado de inventario (helpers/excelCodigos.js). El código es exactamente el que lleva
 * la etiqueta (T-{orden}R-{rollo}). Sirve a las etiquetas de bodega y a las del despacho
 * declarado: las dos filas traen material, color, codigoRollo, numeroOrden y createdAt (la
 * entrada a bodega, la misma fecha de la etiqueta).
 */
export const enviarExcelRollos = (res, rollos, nombreArchivo) => enviarExcelCodigos(res, {
    nombreArchivo,
    columnas: [{ titulo: 'TELA', ancho: 46 }, { titulo: 'CODIGO', ancho: 22 }, { titulo: 'LOTE', ancho: 16 }, { titulo: 'FECHA', ancho: 14 }],
    filas: rollos.map(f => [
        f.color ? `${f.material} · ${f.color}` : f.material,
        codigoEtiquetaRollo(f.codigoRollo, f.numeroOrden),
        f.lote || '',
        fechaEtiquetaRollo(f.createdAt)
    ])
});

/** La fecha de la etiqueta de un rollo: cuando entró a bodega (se confirmó al recibir). */
const fechaEtiquetaRollo = (fecha) =>
    new Date(fecha).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'short', year: 'numeric' });

/** Las líneas de texto de la etiqueta de un rollo (helpers/etiquetaCodigo.js). */
export const lineasEtiquetaRollo = (f) => {
    // Un rollo sin medir lleva sus kilos: los metros se escriben al cortarlo.
    const medida = f.metrajeInicialCm === null
        ? `${Number(f.pesoKg).toLocaleString('es-CO', { maximumFractionDigits: 3 })} kg`
        : `${(Number(f.metrajeInicialCm) / 100).toLocaleString('es-CO', { maximumFractionDigits: 2 })} m`;
    const fecha = fechaEtiquetaRollo(f.createdAt);
    const codigo = codigoEtiquetaRollo(f.codigoRollo, f.numeroOrden);
    return [
        { texto: f.color ? `${codigo} · ${f.color}` : codigo, tamano: 8.5, negrita: true, alto: 10, recortar: true },
        { texto: `${f.material} · ${medida}`, tamano: 7, alto: 9, recortar: true },
        // El lote en negrita (2026-12-02): es la referencia que el cortador busca en el panel.
        { texto: f.lote ? `${f.lote} · ${fecha}` : fecha, tamano: f.lote ? 7 : 6.5, negrita: Boolean(f.lote), alto: 8, recortar: true }
    ];
};
