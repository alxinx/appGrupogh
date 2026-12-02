import { Op } from 'sequelize';
import { InsumoRollo, InsumoRolloEstado, Material, Atributos, DetallesOrdenCompra } from '../models/index.js';
import { crearConCodigo } from './secuencias.js';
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

export const REPOSO_HORAS_DEFECTO = 48;
export const REPOSO_HORAS_MAX = 720;   // 30 días: más que eso es un error de captura
export const METRAJE_ROLLO_MAX_M = 5000;
export const ROLLOS_POR_LINEA_MAX = 200;
// Un rollo de tela de más de 150 kg no se carga a mano. Lo usa también el portal del
// proveedor (LIMITES_DESPACHO.maxPesoKg): una sola copia del tope.
export const PESO_ROLLO_MAX_KG = 150;
export const DECIMALES_PESO_ROLLO = 3;

/** ¿El rollo ya tiene metros? Uno sin medir no tiene capa ni metraje. */
export const estaMedido = (rollo) => rollo?.metrajeInicialCm !== null && rollo?.metrajeInicialCm !== undefined;

/** Kilos de un rollo escritos a mano ("22,8" o "22.8"): Decimal, o null si no sirve. */
export const pesoRolloDesdeTexto = (crudo) => {
    let texto = String(crudo ?? '').trim();
    if (/^\d+,\d+$/.test(texto)) texto = texto.replace(',', '.');
    if (!new RegExp(`^\\d{1,3}(\\.\\d{1,${DECIMALES_PESO_ROLLO}})?$`).test(texto)) return null;
    const kg = dec(texto);
    return kg.gt(0) && kg.lte(PESO_ROLLO_MAX_KG) ? kg : null;
};

/** ¿Este material se lleva por rollo? Telas: materia prima que se gasta en cm. */
export const esTelaPorRollo = (material) => material?.tipo === 'materia_prima' && material?.unidadConsumo === 'cm';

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
    agotado: 'Agotado'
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
export async function crearRollos({ capa, metrajesCm, codigos = [], actor, transaction }) {
    if (!transaction) throw new Error('crearRollos: va dentro de una transacción');
    const total = metrajesCm.reduce((s, m) => s.plus(dec(m)), dec(0));
    if (!total.eq(dec(capa.cantidadInicial))) throw new Error('crearRollos: los rollos no suman lo que entró a la capa');
    const creados = [];
    for (const [i, m] of metrajesCm.entries()) {
        // Uno por uno: cada rollo toma su código reservado o su número de SECUENCIAS.
        // Acotado por ROLLOS_POR_LINEA_MAX.
        const datos = {
            idCapa: capa.idCapa, idMaterial: capa.idMaterial, idAtributoColor: capa.idAtributoColor ?? null,
            metrajeInicialCm: a4(m), metrajeActualCm: a4(m), estado: 'sin_tender'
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
 * Rollos que llegan sin medir (tela pedida por rollo). `rollos`: [{ codigo, pesoKg }] — el
 * código reservado del despacho declarado, o null para uno que no venía en él (toma el
 * siguiente de la secuencia). Sin capa: el costo por rollo queda en el rollo hasta medirlo.
 */
export async function crearRollosSinMedir({ detalle, rollos, costoRollo, ivaRollo, actor, transaction }) {
    if (!transaction) throw new Error('crearRollosSinMedir: va dentro de una transacción');
    const creados = [];
    for (const { codigo, pesoKg } of rollos) {
        // Uno por uno, acotado por ROLLOS_POR_LINEA_MAX (mismo motivo que crearRollos).
        const datos = {
            idCapa: null, idMaterial: detalle.idMaterial, idAtributoColor: detalle.idAtributoColor ?? null,
            metrajeInicialCm: null, metrajeActualCm: null, pesoKg: dec(pesoKg).toFixed(DECIMALES_PESO_ROLLO),
            idDetalleOrdenCompra: detalle.idDetalleOrdenCompra, costoRollo: a4(costoRollo), ivaRollo: a4(ivaRollo),
            estado: 'sin_tender'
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

/** Tiende estos rollos de un material: sin tender → en reposo por las horas del material. */
export async function tenderRollos({ idMaterial, idsRollo, actor, transaction, ahora = new Date() }) {
    const ids = [...new Set((idsRollo || []).map(String))];
    if (!ids.length) throw errorPublico('Elige al menos un rollo para tender.');
    const rollos = await bloquear({ idRollo: ids, idMaterial }, transaction);
    if (rollos.length !== ids.length) throw errorPublico('Alguno de los rollos no es de esta tela.', 404);
    const noSinTender = rollos.filter(r => r.estado !== 'sin_tender');
    if (noSinTender.length) throw errorPublico(`${noSinTender.map(r => r.codigoRollo).join(', ')} ya no está sin tender: recarga la página.`, 409);

    for (const r of rollos) {
        const listoDesde = sumarHoras(ahora, r.material?.reposoHoras ?? REPOSO_HORAS_DEFECTO);
        const [filas] = await InsumoRollo.update(
            { estado: 'tendido', tendidoEn: ahora, listoDesde },
            { where: { idRollo: r.idRollo, estado: 'sin_tender' }, transaction });
        if (!filas) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
        await constancia(r, { accion: 'tendido', desde: 'sin_tender', hacia: 'tendido' }, actor, transaction);
    }
    return rollos.length;
}

/** Adelanta el reposo: el rollo queda listo para cortar ya. Motivo obligatorio. */
export async function adelantarReposo({ idRollo, motivo, actor, transaction, ahora = new Date() }) {
    const [rollo] = await bloquear({ idRollo }, transaction);
    if (!rollo) throw errorPublico('Ese rollo no existe.', 404);
    if (estadoVisible(rollo, ahora) !== 'en_reposo') throw errorPublico(`${rollo.codigoRollo} no está en reposo: recarga la página.`, 409);
    await rollo.update({ listoDesde: ahora }, { transaction });
    await constancia(rollo, { accion: 'listo_adelantado', desde: 'tendido', hacia: 'tendido', motivo }, actor, transaction);
    return rollo;
}

/** Deshace un tendido (en reposo o listo, todavía sin cortar): vuelve a sin tender. Motivo obligatorio. */
export async function deshacerTendido({ idRollo, motivo, actor, transaction }) {
    const [rollo] = await bloquear({ idRollo }, transaction);
    if (!rollo) throw errorPublico('Ese rollo no existe.', 404);
    if (rollo.estado !== 'tendido') throw errorPublico(`${rollo.codigoRollo} no está tendido: recarga la página.`, 409);
    await rollo.update({ estado: 'sin_tender', tendidoEn: null, listoDesde: null }, { transaction });
    await constancia(rollo, { accion: 'tendido_deshecho', desde: 'tendido', hacia: 'sin_tender', motivo }, actor, transaction);
    return rollo;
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
export async function rollosEnBodega(idMaterial, ahora = new Date()) {
    const rollos = await InsumoRollo.findAll({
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
        estado: estadoVisible(r, ahora),
        tendidoEn: r.tendidoEn,
        listoDesde: r.listoDesde,
        entro: r.createdAt
    }));
}

// ── Etiquetas ────────────────────────────────────────────────────────────────────────────

export const ETIQUETAS_POR_PDF_MAX = 300;

/**
 * Lo que va en la etiqueta de cada rollo, en el orden en que llegaron los ids (el de la
 * recepción o el de la lista): código, tela, color, metros de la etiqueta del proveedor,
 * fecha de entrada y orden de compra. Una sola consulta (CLAUDE.md §7).
 */
export async function datosEtiquetasRollos(ids) {
    const unicos = [...new Set(ids.map(String))].slice(0, ETIQUETAS_POR_PDF_MAX);
    if (!unicos.length) return [];
    const filas = await InsumoRollo.sequelize.query(`
        SELECT r.idRollo, r.codigoRollo, r.metrajeInicialCm, r.pesoKg, r.createdAt,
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
    columnas: [{ titulo: 'TELA', ancho: 46 }, { titulo: 'CODIGO', ancho: 22 }, { titulo: 'FECHA', ancho: 14 }],
    filas: rollos.map(f => [
        f.color ? `${f.material} · ${f.color}` : f.material,
        codigoEtiquetaRollo(f.codigoRollo, f.numeroOrden),
        fechaEtiquetaRollo(f.createdAt)
    ])
});

/** La fecha de la etiqueta de un rollo: cuando entró a bodega (se confirmó al recibir). */
export const fechaEtiquetaRollo = (fecha) =>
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
        { texto: fecha, tamano: 6.5, alto: 8, recortar: true }
    ];
};
