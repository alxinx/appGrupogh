import crypto from 'crypto';
import Decimal from 'decimal.js';
import { Op } from 'sequelize';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import db from '../config/bd.js';
import {
    OrdenCorte, OrdenCorteReferencia, OrdenCortePieza, OrdenCorteRollo, OrdenCorteRolloPieza, OrdenCorteEstado,
    FichaConfeccion, FichaConfeccionDxf, FichaConfeccionDxfMaterial, FichaConfeccionDxfPieza, FichaConfeccionEstado,
    FichaConfeccionInsumo, Familia, Material, InsumoRollo, InsumoRolloEstado,
    OrdenProduccion, OrdenProduccionEstado
} from '../models/index.js';
import r2PrivateClient, { R2_PRIVATE_BUCKET } from '../config/r2Private.js';
import { keyDocumento, bajarObjetoPrivado } from './almacenamientoDocumentos.js';
import { esDxfValido, asociarCamposDxf } from './dxf.js';
import { leerTrazo, referenciasDeTrazo, preguntasEspejo, aplicarEspejos, recetaConEspejos, resultadoReferencia, recetaDeDxf, recetaDeTela, dxfDeReferencia } from './trazo.js';
import { esTelaPorRollo, rollosEnBodega, estadoVisible, estaMedido, medirRollo, corregirLargoMedido, metrajesDesdeMetros, anchoDesdeMetros, METRAJE_ROLLO_MAX_M, leerMotivoRollo, MOTIVO_ROLLO_MIN, MOTIVO_ROLLO_MAX } from './rollosTela.js';
import { moverFIFO, columnasActor } from './inventarioInsumos.js';
import { tallasDeFicha, escribirDetalleOrden } from './ordenesProduccion.js';
import { crearConCodigo } from './secuencias.js';
import { errorPublico, montoNoNegativo } from './helpers.js';
import { resolverIdFamilia } from './productos.js';
import { dec, a4 } from './unidadesInsumo.js';
import { fechaHoyBogota } from './fechas.js';
import { TAMANO_MAXIMO_BYTES } from '../middlewares/uploadDxf.js';
import { validarDatosFicha, columnasDatosFicha, guardarDatosFicha } from './fichaConfeccionDatos.js';

// Orden de corte desde el trazo (decidido con el dueño el 2026-11-21; CLAUDE.md §6.2):
//
//   1. El operador sube el trazo que armó en Optitex. Se leen sus referencias (Style Name),
//      piezas, tallas, la tela y el largo (helpers/trazo.js).
//   2. Cada referencia se cruza con la ficha cuyo DXF tiene ese mismo Style Name. Una sin
//      ficha entra igual: el operador elige crearla ya (con molde y familia), dejarla como
//      ficha base pendiente, o decir que es una ficha que ya existe con otro nombre.
//   3. "@MANGA" junto a "MANGA": se pregunta si es su espejo. Piezas que no forman prendas
//      completas: se pregunta si quedan pendientes (otro corte las completa) o no se cortan.
//   4. El operador elige los rollos listos y cuántas capas salen de cada uno; el color de la
//      capa es el del rollo.
//   5. Al registrar el corte la tela sale de esos rollos (de SU capa, no FIFO), el gasto se
//      reparte entre las referencias por el área de sus piezas y nacen las órdenes de
//      confección (ORDENES_PRODUCCION, en borrador) con lo que de verdad se cortó.
//
// Una ficha no pasa a confección sin molde y sin familia (faltantesFicha).

/** Prendas por capa de una referencia ({ talla: n }) sumadas: lo mismo para el panel y el portal del operador. */
export const sumaPrendas = (porTalla) => Object.values(porTalla || {}).reduce((s, n) => s + (Number(n) || 0), 0);

export const ETIQUETA_ESTADO_CORTE = { borrador: 'Borrador', cortada: 'Cortada', cancelada: 'Cancelada' };
// precioConfeccionMax: más que eso es un error de captura, y FICHAS_CONFECCION.precioConfeccion
// es DECIMAL(15,2): un número de 14 dígitos reventaría el insert con un 500.
export const LIMITES_CORTE = {
    capasMax: 500, rollosMax: 60, referenciasMax: 30, notasMax: 2000, motivoMax: 500,
    dxfMaxBytes: TAMANO_MAXIMO_BYTES, precioConfeccionMax: 99999999
};

// ── Fichas ───────────────────────────────────────────────────────────────────────────────

/** Lo que le falta a una ficha para pasar a confección: [] si nada. */
export const faltantesFicha = (ficha) => {
    const faltan = [];
    if (!ficha?.idMolde) faltan.push('el molde');
    if (!ficha?.dxf?.idFamiliaAsociada) faltan.push('la familia');
    return faltan;
};

/** Una ficha pendiente que ya tiene molde y familia pasa a activa (con su constancia). */
export async function promoverFichaSiCompleta(idFicha, idUsuario, transaction) {
    const ficha = await FichaConfeccion.findByPk(idFicha, {
        attributes: ['idFicha', 'estado', 'idMolde'],
        include: [{ model: FichaConfeccionDxf, as: 'dxf', attributes: ['idFamiliaAsociada'] }],
        transaction, lock: transaction ? transaction.LOCK.UPDATE : undefined
    });
    if (!ficha || ficha.estado !== 'pendiente' || faltantesFicha(ficha).length) return false;
    const [filas] = await FichaConfeccion.update({ estado: 'activa' }, { where: { idFicha, estado: 'pendiente' }, transaction });
    if (filas) await FichaConfeccionEstado.create({ idFicha, accion: 'completada', idUsuario }, { transaction });
    return filas > 0;
}

/** Las piezas de un DXF de ficha listas para FICHAS_CONFECCION_DXF_PIEZAS; [] si no se pueden leer. */
export function piezasParaGuardar(buffer) {
    try {
        return recetaDeDxf(buffer.toString('utf8')).map(p => ({ nombrePieza: p.nombre.slice(0, 120), talla: p.talla.slice(0, 20), porPrenda: p.porPrenda, codigoMaterial: p.material }));
    } catch {
        return [];
    }
}

const tallaAFicha = (codigo) => (codigo === 'UNICA' ? 'Talla Única' : `Talla ${codigo}`);

// ── Análisis del trazo ───────────────────────────────────────────────────────────────────

const ATRIBUTOS_FICHA = ['idFicha', 'referencia', 'estado', 'idMolde', 'createdAt'];
const INCLUDE_DXF_FICHA = {
    model: FichaConfeccionDxf, as: 'dxf', attributes: ['idArchivoDxf', 'estiloNombre', 'talla', 'idFamiliaAsociada'],
    include: [{ model: FichaConfeccionDxfPieza, as: 'piezas', attributes: ['nombrePieza', 'talla', 'porPrenda', 'codigoMaterial'] }]
};

// Una ficha frente a un trazo: su receta es solo la de la tela del trazo; las piezas de sus
// otros materiales se cortan en otro trazo (`otrosMateriales`, para avisarlo).
const presentarFicha = (f, codigoTela) => {
    const { receta, otrosMateriales } = recetaDeTela(
        (f.dxf?.piezas || []).map(p => ({ nombre: p.nombrePieza, talla: p.talla, porPrenda: p.porPrenda, material: p.codigoMaterial })),
        codigoTela
    );
    return {
        idFicha: f.idFicha,
        referencia: f.referencia,
        estado: f.estado,
        tallas: tallasDeFicha(f.dxf?.talla).map(t => t.codigo),
        receta: receta.map(({ nombre, talla, porPrenda }) => ({ nombre, talla, porPrenda })),
        otrosMateriales,
        faltan: faltantesFicha(f)
    };
};

/**
 * Lee el trazo y lo cruza con el catálogo: la tela, la ficha de cada referencia y los rollos
 * listos de esa tela. No guarda nada. Lanza un error público si el archivo no sirve.
 */
export async function analizarTrazo(buffer) {
    if (!esDxfValido(buffer)) throw errorPublico('El archivo no parece ser un DXF válido.', 422);
    const lectura = leerTrazo(buffer.toString('utf8'));
    const refs = referenciasDeTrazo(lectura.piezas);
    if (refs.length > LIMITES_CORTE.referenciasMax) throw errorPublico(`El trazo trae ${refs.length} referencias: el máximo es ${LIMITES_CORTE.referenciasMax}.`, 422);

    // Un trazo, una tela.
    const codigos = [...new Set(lectura.piezas.map(p => p.material).filter(Boolean))];
    if (!codigos.length) throw errorPublico('Las piezas del trazo no dicen de qué tela son (falta "Material:" en la etiqueta).', 422);
    const { materialesAsociados } = await asociarCamposDxf({ materiales: codigos, estiloNombre: null });
    if (materialesAsociados.length > 1) {
        throw errorPublico(`El trazo trae piezas de ${materialesAsociados.length} telas (códigos ${materialesAsociados.map(m => m.codigoMaterial).join(', ')}). Exporta un trazo por tela.`, 422);
    }
    const asociado = materialesAsociados[0];
    const tela = asociado?.idMaterial
        ? await Material.findByPk(asociado.idMaterial, { attributes: ['idMaterial', 'nombre', 'codigoMaterial', 'tipo', 'unidadConsumo', 'activo'] })
        : null;
    if (!tela) throw errorPublico(`No hay ninguna tela con el código ${asociado?.codigoMaterial ?? codigos[0]} en el catálogo de insumos.`, 422);
    if (!esTelaPorRollo(tela)) throw errorPublico(`El código ${tela.codigoMaterial} es "${tela.nombre}", que no es una tela que se lleve por rollo.`, 422);

    // La ficha de cada referencia: la de su DXF con el mismo Style Name (la más reciente).
    const estilos = refs.map(r => r.estilo);
    const [coincidentes, todas, rollos] = await Promise.all([
        FichaConfeccion.findAll({
            where: { estado: ['activa', 'pendiente'] },
            attributes: ATRIBUTOS_FICHA,
            include: [{ ...INCLUDE_DXF_FICHA, where: { estiloNombre: estilos }, required: true }],
            order: [['createdAt', 'DESC'], ['idFicha', 'ASC']]
        }),
        // Todas las fichas vivas, con sus tallas y piezas, para "es una ficha que ya existe".
        FichaConfeccion.findAll({
            where: { estado: ['activa', 'pendiente'] },
            attributes: ATRIBUTOS_FICHA,
            include: [INCLUDE_DXF_FICHA],
            order: [['referencia', 'ASC'], ['idFicha', 'ASC']]
        }),
        rollosEnBodega(tela.idMaterial)
    ]);
    const porEstilo = new Map();
    for (const f of coincidentes) {
        const clave = f.dxf.estiloNombre.trim().toUpperCase();
        if (!porEstilo.has(clave)) porEstilo.set(clave, presentarFicha(f, tela.codigoMaterial));
    }

    const largo = lectura.largoCm;
    return {
        lectura,
        tela: { idMaterial: tela.idMaterial, nombre: tela.nombre, codigo: tela.codigoMaterial },
        trazo: {
            largoCm: Number(largo.toFixed(2)),
            anchoCm: Number(lectura.anchoCm.toFixed(2)),
            areaPiezasCm2: Number(lectura.areaPiezasCm2.toFixed(2)),
            aprovechamiento: Number((lectura.areaPiezasCm2 / (largo * lectura.anchoCm) * 100).toFixed(1)),
            piezas: lectura.piezas.length
        },
        preguntasEspejo: preguntasEspejo(lectura.piezas),
        referencias: refs.map(r => ({
            estilo: r.estilo,
            areaCm2: Number(r.areaCm2.toFixed(2)),
            tallas: [...new Set(r.piezas.map(p => p.talla))],
            ficha: porEstilo.get(r.estilo.trim().toUpperCase()) || null
        })),
        fichas: todas.map(f => presentarFicha(f, tela.codigoMaterial)),
        ...rollosDelTrazo(rollos, largo, lectura.anchoCm, null, tela.idMaterial)
    };
}

/**
 * Los rollos de la tela vistos contra el trazo: los listos que se pueden elegir, los que
 * todavía reposan y cuántos no se pueden usar aún. Una sola copia para el análisis y para
 * la recarga en vivo de la pantalla (rollosParaCorte).
 */
function rollosDelTrazo(todos, largoCm, anchoTrazoCm, idOrdenCorte = null, idMaterial = null, excluir = null) {
    // Separados (2026-12-11): un rollo apartado para otra orden no existe para ésta; uno
    // apartado para ésta llega marcado (`separado`) y la pantalla lo elige sola.
    // `excluir` (idRollo): los que este corte ya lleva, al agregarle más (2026-12-17).
    const rollos = todos.filter(r => (!r.separadoPara || r.separadoPara === idOrdenCorte) && !excluir?.has(r.idRollo));
    const esSuyo = (r) => Boolean(idOrdenCorte) && r.separadoPara === idOrdenCorte;
    const listos = rollos.filter(r => r.estado === 'listo').map(r => ({
        separado: esSuyo(r),
        idRollo: r.idRollo, codigo: r.codigo, color: r.color, colorHex: r.colorHex, idAtributoColor: r.idAtributoColor,
        sinMedir: r.sinMedir, pesoKg: r.pesoKg, anchoCm: r.anchoCm,
        anchoCorto: anchoMasAngosto(r.anchoCm, anchoTrazoCm),
        metrajeCm: r.sinMedir ? null : Number(r.metrajeCm),
        capasMax: r.sinMedir ? null : Math.floor(Number(r.metrajeCm) / largoCm)
    }));
    return {
        // Un rollo sin medir (tela pedida por rollo) se elige igual: sus metros se escriben acá
        // y se mide al crear el corte. Hasta entonces no se sabe cuántas capas le caben.
        // Ancho (2026-12-02): un rollo más angosto que el trazo no se puede usar (anchoCorto);
        // uno sin ancho medido sí, con su nota. La regla es anchoMasAngosto, una sola copia.
        rollos: listos,
        // ¿Hay tela para este trazo? Un rollo listo que se pueda elegir. Sin ella, el corte se
        // guarda en borrador sin rollos y se le eligen en su detalle cuando llegue (2026-12-11).
        hayTela: listos.some(rolloElegible),
        // Los tendidos que todavía reposan: no se eligen, pero se ve cuándo quedan listos.
        enReposo: rollos.filter(r => r.estado === 'en_reposo')
            .map(r => ({
                codigo: r.codigo, color: r.color, colorHex: r.colorHex, listoDesde: r.listoDesde, anchoCm: r.anchoCm, separado: esSuyo(r),
                // ¿Se puede apartar para este corte (o para el que se está creando, 2026-12-16)?
                // Misma regla que al separar.
                separable: Boolean(idMaterial) && !r.separadoPara && !motivoNoSeparable({ ...r, idMaterial }, { idMaterial, anchoCm: anchoTrazoCm })
            }))
            .sort((x, y) => new Date(x.listoDesde) - new Date(y.listoDesde)),
        rollosEnReposo: rollos.filter(r => ['en_reposo', 'sin_tender'].includes(r.estado)).length
    };
}

/**
 * Recarga de los rollos de una tela para la pantalla del corte nuevo, sin volver a subir el
 * trazo: un rollo que termina su reposo (por la hora o porque el cortador lo finalizó) aparece
 * solo. Largo y ancho del trazo vienen del navegador y solo sirven para mostrar: al crear el
 * corte el servidor vuelve a leer el DXF y valida todo (validarCorte).
 */
export async function rollosParaCorte(idMaterial, largoCm, anchoCm, idOrdenCorte = null) {
    const tela = await Material.findByPk(idMaterial, { attributes: ['idMaterial', 'tipo', 'unidadConsumo'] });
    if (!tela || !esTelaPorRollo(tela)) throw errorPublico('La tela no existe.', 404);
    return rollosDelTrazo(await rollosEnBodega(tela.idMaterial), largoCm, anchoCm, idOrdenCorte, tela.idMaterial, await rollosYaEnCorte(idOrdenCorte));
}

/** Los rollos (idRollo) que un corte ya lleva; vacío sin corte. */
async function rollosYaEnCorte(idOrdenCorte, transaction) {
    if (!idOrdenCorte) return new Set();
    const filas = await OrdenCorteRollo.findAll({ where: { idOrdenCorte }, attributes: ['idRollo'], transaction });
    return new Set(filas.map(f => f.idRollo));
}

/** Lo que ve el navegador del análisis: sin la lectura interna (geometría). */
export const analisisParaNavegador = (a) => ({
    tela: a.tela, trazo: a.trazo, preguntasEspejo: a.preguntasEspejo, referencias: a.referencias,
    fichas: a.fichas, rollos: a.rollos, enReposo: a.enReposo, rollosEnReposo: a.rollosEnReposo, hayTela: a.hayTela,
    // Las piezas tal como vienen, para que la pantalla calcule con helpers/trazo.js.
    piezas: a.lectura.piezas.map(({ estilo, nombre, talla, porPrenda, areaCm2 }) => ({ estilo, nombre, talla, porPrenda, areaCm2 }))
});

/** Un rollo listo que sirve para el trazo: con color, no más angosto y con al menos una capa (sin medir, no se sabe aún). */
const rolloElegible = (r) => Boolean(r.idAtributoColor) && !r.anchoCorto && (r.sinMedir || r.capasMax >= 1);

/** ¿El rollo es más angosto que el trazo? Sin ancho medido no se sabe: no lo bloquea. */
export const anchoMasAngosto = (anchoRolloCm, anchoTrazoCm) =>
    anchoRolloCm !== null && anchoRolloCm !== undefined && Number(anchoRolloCm) < Number(anchoTrazoCm);

// ── Separar rollos en reposo para un corte sin tela (2026-12-11) ─────────────────────────
// Decidido con el dueño: una orden guardada sin tela espera rollos; el cortador (portal del
// operador, con su código de empleado) APARTA para ella rollos que todavía reposan y que le
// sirven por ancho. Apartado, ninguna otra orden lo ve (rollosDelTrazo) y al terminar el
// reposo aparece ya elegido en ésa; sus capas y metros se ponen ahí, como siempre. Solo se
// aparta para órdenes sin tela. Cada paso queda en la bitácora del rollo.

const metrosTexto = (cm) => `${(Number(cm) / 100).toLocaleString('es-CO')} m`;

/**
 * Por qué este rollo NO se puede apartar para este corte, o null si sí. Una sola copia: la usa
 * el servidor al separar y el tablero del portal para ofrecerlo (aptoPara). Exige el ancho
 * MEDIDO: el dueño pidió que solo se aparten los que sirven según el ancho, y sin medir no se sabe.
 * @param rollo  { codigo, estado (guardado), listoDesde, idMaterial, idAtributoColor, anchoCm }
 * @param corte  { idMaterial, anchoCm }
 * @param conListos  también un rollo que ya terminó su reposo (asignarlo desde su tarjeta,
 *                   asignarRolloListo, 2026-12-15); sin esto, solo los que reposan.
 */
export function motivoNoSeparable(rollo, corte, ahora = new Date(), { conListos = false } = {}) {
    const visible = estadoVisible(rollo, ahora);
    if (!(visible === 'en_reposo' || (conListos && visible === 'listo'))) {
        return `${rollo.codigo} no está ${conListos ? 'tendido' : 'en reposo'}: recarga la página.`;
    }
    if (rollo.idMaterial !== corte.idMaterial) return `${rollo.codigo} es de otra tela.`;
    if (!rollo.idAtributoColor) return `${rollo.codigo} no tiene color: las prendas salen del color del rollo.`;
    if (rollo.anchoCm === null || rollo.anchoCm === undefined) return `${rollo.codigo} no tiene el ancho medido.`;
    if (anchoMasAngosto(rollo.anchoCm, corte.anchoCm)) return `${rollo.codigo} mide ${metrosTexto(rollo.anchoCm)} de ancho: es más angosto que el trazo (${metrosTexto(corte.anchoCm)}).`;
    return null;
}

/** El corte por su número, bloqueado: tiene que estar por cortar. */
async function corteParaSeparar(numeroCorte, transaction) {
    const corte = await OrdenCorte.findOne({ where: { numeroCorte }, transaction, lock: transaction.LOCK.UPDATE });
    if (!corte) throw errorPublico('Esa orden de corte no existe.', 404);
    if (corte.estado !== 'borrador') throw errorPublico(`${numeroCorte} ya se cortó o se canceló: recarga la página.`, 409);
    return corte;
}

const constanciaSeparado = (r, accion, motivo, actor, transaction) => InsumoRolloEstado.create({
    idRollo: r.idRollo, accion, estadoAnterior: r.estado, estadoNuevo: r.estado, motivo: motivo.slice(0, 300), ...columnasActor(actor)
}, { transaction });

/**
 * Aparta rollos en reposo para un corte sin tela. Dentro de la transacción del llamador; corte
 * y rollos bloqueados, update condicionado (dos cortadores no apartan el mismo rollo).
 * @returns { corte, rollos: [codigo] }
 */
export async function separarRollosParaCorte({ numeroCorte, codigos, actor, transaction, ahora = new Date() }) {
    if (!transaction) throw new Error('separarRollosParaCorte: va dentro de una transacción');
    const corte = await corteParaSeparar(numeroCorte, transaction);
    if (await OrdenCorteRollo.count({ where: { idOrdenCorte: corte.idOrdenCorte }, transaction })) {
        throw errorPublico(`${numeroCorte} ya tiene sus rollos: solo se separan rollos para un corte sin tela.`, 409);
    }
    const rollos = await InsumoRollo.findAll({ where: { codigoRollo: codigos }, transaction, lock: transaction.LOCK.UPDATE });
    if (rollos.length !== codigos.length) throw errorPublico('Alguno de los rollos no existe: recarga la página.', 404);
    rollos.sort((x, y) => codigos.indexOf(x.codigoRollo) - codigos.indexOf(y.codigoRollo));
    const trazo = { idMaterial: corte.idMaterial, anchoCm: Number(corte.anchoCm) };
    for (const r of rollos) {
        if (r.idOrdenCorteSeparado) {
            throw errorPublico(r.idOrdenCorteSeparado === corte.idOrdenCorte
                ? `${r.codigoRollo} ya está separado para ${numeroCorte}.` : `${r.codigoRollo} ya está separado para otro corte.`, 409);
        }
        const motivo = motivoNoSeparable({ codigo: r.codigoRollo, estado: r.estado, listoDesde: r.listoDesde, idMaterial: r.idMaterial,
            idAtributoColor: r.idAtributoColor, anchoCm: r.anchoCm === null ? null : Number(r.anchoCm) }, trazo, ahora);
        if (motivo) throw errorPublico(motivo, 422);
        const [n] = await InsumoRollo.update({ idOrdenCorteSeparado: corte.idOrdenCorte, separadoEn: ahora },
            { where: { idRollo: r.idRollo, estado: 'tendido', idOrdenCorteSeparado: null }, transaction });
        if (!n) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
        await constanciaSeparado(r, 'separado', `Separado para ${numeroCorte}`, actor, transaction);
    }
    return { corte, rollos: rollos.map(r => r.codigoRollo) };
}

/**
 * Suelta rollos apartados para un corte (vuelven a estar libres). `codigos` null = todos los
 * de ese corte; `excepto` (idRollo) no deja constancia (los que acaban de entrar al corte).
 * Dentro de la transacción del llamador. @returns [codigo]
 */
async function soltarSeparados({ idOrdenCorte, codigos = null, motivo, excepto = [], actor, transaction }) {
    const where = { idOrdenCorteSeparado: idOrdenCorte, ...(codigos ? { codigoRollo: codigos } : {}) };
    const rollos = await InsumoRollo.findAll({ where, transaction, lock: transaction.LOCK.UPDATE });
    if (codigos && rollos.length !== codigos.length) throw errorPublico('Alguno de los rollos ya no está separado para este corte: recarga la página.', 409);
    for (const r of rollos) {
        await InsumoRollo.update({ idOrdenCorteSeparado: null, separadoEn: null }, { where: { idRollo: r.idRollo, idOrdenCorteSeparado: idOrdenCorte }, transaction });
        if (!excepto.includes(r.idRollo)) await constanciaSeparado(r, 'separado_soltado', motivo, actor, transaction);
    }
    return rollos.map(r => r.codigoRollo);
}

/** "Soltar" desde el portal: rollos apartados para un corte vuelven a estar libres. */
export async function soltarRollosDeCorte({ numeroCorte, codigos, actor, transaction }) {
    if (!transaction) throw new Error('soltarRollosDeCorte: va dentro de una transacción');
    const corte = await corteParaSeparar(numeroCorte, transaction);
    const rollos = await soltarSeparados({ idOrdenCorte: corte.idOrdenCorte, codigos, motivo: `Soltado de ${numeroCorte}`, actor, transaction });
    return { corte, rollos };
}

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

// ── Validación ───────────────────────────────────────────────────────────────────────────

const entero = (v) => { const n = Number(v); return Number.isInteger(n) ? n : null; };
const texto = (v, max) => String(v ?? '').trim().slice(0, max);

/**
 * Valida lo que respondió el operador contra el análisis (que el servidor vuelve a hacer con
 * el mismo archivo: nunca se toma el del navegador). Arma todo campo por campo (§12).
 * @returns { datos } | { error }
 */
export async function validarCorte(body, analisis, idUsuario) {
    const fechaRequerida = texto(body?.fechaRequerida, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaRequerida) || Number.isNaN(Date.parse(fechaRequerida))) return { error: 'Elige para qué fecha se necesitan las prendas.' };
    if (fechaRequerida < fechaHoyBogota()) return { error: 'La fecha requerida no puede ser anterior a hoy.' };
    const notas = String(body?.notas ?? '').trim();
    if (notas.length > LIMITES_CORTE.notasMax) return { error: `Las notas no pueden pasar de ${LIMITES_CORTE.notasMax} caracteres.` };

    // Espejos: todas las preguntas respondidas.
    const respuestasEspejo = body?.espejos && typeof body.espejos === 'object' ? body.espejos : {};
    const espejos = new Set();
    for (const p of analisis.preguntasEspejo) {
        const clave = `${p.estilo}|${p.pieza}`;
        if (typeof respuestasEspejo[clave] !== 'boolean') return { error: `Responde si "@${p.pieza}" de ${p.estilo} es el espejo de "${p.pieza}".` };
        if (respuestasEspejo[clave]) espejos.add(clave);
    }
    const piezas = aplicarEspejos(analisis.lectura.piezas, espejos);
    const refsTrazo = new Map(referenciasDeTrazo(piezas).map(r => [r.estilo, r]));

    const fichasValidas = new Map(analisis.fichas.map(f => [f.idFicha, f]));
    const respuestasRef = body?.referencias && typeof body.referencias === 'object' ? body.referencias : {};
    const idsVinculadas = [];
    const videosUsados = new Set();
    const referencias = [];
    for (const [orden, ref] of analisis.referencias.entries()) {
        const r = respuestasRef[ref.estilo] || {};
        const trazo = refsTrazo.get(ref.estilo);
        let ficha = ref.ficha;
        let nueva = null;
        if (!ficha) {
            if (r.modo === 'vincular') {
                const id = texto(r.idFicha, 36);
                if (!fichasValidas.has(id)) return { error: `Elige la ficha de ${ref.estilo}.` };
                idsVinculadas.push(id);
                ficha = { idFicha: id };          // se completa abajo con una consulta
            } else if (r.modo === 'ahora') {
                // Lo mismo que pide el asistente "Nueva ficha", salvo el DXF (sale del trazo):
                // una sola copia de las reglas (helpers/fichaConfeccionDatos.js). Una consulta
                // por referencia creada ahora, acotada por LIMITES_CORTE.referenciasMax.
                const nombreFamilia = texto(r.nombreFamilia, 150);
                if (!nombreFamilia) return { error: `Escribe la familia de ${ref.estilo}.` };
                if (!texto(r.idMolde, 36)) return { error: `Sube el molde de ${ref.estilo}.` };
                const precio = r.precioConfeccion === '' || r.precioConfeccion === undefined || r.precioConfeccion === null ? 0 : montoNoNegativo(r.precioConfeccion);
                if (precio === null) return { error: `El precio de confección de ${ref.estilo} no es válido.` };
                if (precio > LIMITES_CORTE.precioConfeccionMax) return { error: `El precio de confección de ${ref.estilo} no puede pasar de $${LIMITES_CORTE.precioConfeccionMax.toLocaleString('es-CO')}.` };
                const { datos: datosFicha, error } = await validarDatosFicha(r, idUsuario);
                if (error) return { error: `${ref.estilo}: ${error}` };
                for (const idVideo of datosFicha.idsVideos) {
                    if (videosUsados.has(idVideo)) return { error: `Un mismo video está en dos fichas (${ref.estilo}).` };
                    videosUsados.add(idVideo);
                }
                nueva = { modo: 'ahora', nombreFamilia, precioConfeccion: precio, datosFicha };
            } else if (r.modo === 'despues') {
                nueva = { modo: 'despues' };
            } else {
                return { error: `${ref.estilo} no tiene ficha: elige si la creas ahora, más adelante o si es una que ya existe.` };
            }
        }
        // Una referencia sin ficha puede llevar piezas que el trazo no trae: lo dice el operador.
        const faltanPiezas = !ref.ficha && !ficha?.idFicha ? r.faltanPiezas === true : false;
        const piezasSueltas = ['pendientes', 'excluir'].includes(r.piezasSueltas) ? r.piezasSueltas : null;
        referencias.push({ orden, estilo: ref.estilo, trazo, ficha, nueva, faltanPiezas, piezasSueltas });
    }

    // Fichas vinculadas a mano: una consulta para todas.
    const vinculadas = idsVinculadas.length
        ? await FichaConfeccion.findAll({ where: { idFicha: idsVinculadas, estado: ['activa', 'pendiente'] }, attributes: ATRIBUTOS_FICHA, include: [INCLUDE_DXF_FICHA] })
        : [];
    const vinculadaPorId = new Map(vinculadas.map(f => [f.idFicha, presentarFicha(f)]));

    let algunaSeCorta = false;
    for (const ref of referencias) {
        if (ref.ficha && !ref.ficha.referencia) {
            ref.ficha = vinculadaPorId.get(ref.ficha.idFicha);
            if (!ref.ficha) return { error: `La ficha elegida para ${ref.estilo} ya no está disponible.` };
        }

        // Las tallas del trazo tienen que ser tallas de la ficha.
        if (ref.ficha) {
            const ajenas = ref.trazo.piezas.map(p => p.talla).filter(t => !ref.ficha.tallas.includes(t));
            if (ajenas.length && !(ref.ficha.tallas.length === 1 && ref.ficha.tallas[0] === 'UNICA' && ref.trazo.piezas.every(p => p.talla === 'UNICA'))) {
                return { error: `${ref.estilo} viene en talla ${[...new Set(ajenas)].join(', ')} pero su ficha "${ref.ficha.referencia}" es de ${ref.ficha.tallas.join(', ')}.` };
            }
        }
        const receta = ref.ficha?.receta?.length ? recetaConEspejos(ref.ficha.receta, ref.estilo, espejos) : null;
        const resultado = resultadoReferencia({ colocadas: ref.trazo.piezas, receta, faltanPiezas: ref.faltanPiezas, piezasSueltas: ref.piezasSueltas });
        if (resultado.necesitaDecision && !ref.piezasSueltas) return { error: `${ref.estilo} tiene piezas que no forman prendas completas: elige qué hacer con ellas.` };
        if (!resultado.necesitaDecision) ref.piezasSueltas = null;
        ref.resultado = resultado;
        if (!resultado.excluida) algunaSeCorta = true;
    }
    if (!algunaSeCorta) return { error: 'Todas las referencias quedaron fuera del corte: no hay nada que cortar.' };

    // Sin rollos: se guarda en borrador y se le eligen en el detalle cuando lleguen o terminen
    // de reposar (asignarRollosCorte). Desde el 2026-12-16 también si ya hay alguno listo: el
    // operador puede preferir esperar los que reposan. Con rollos elegidos, se validan todos.
    if (body?.sinTela === true) {
        if (Array.isArray(body?.rollos) && body.rollos.length) return { error: 'Un borrador sin tela no lleva rollos.' };
        const { separar, error: errorSeparar } = leerSeparadosAlCrear(body?.separar, analisis.enReposo);
        if (errorSeparar) return { error: errorSeparar };
        return { datos: { fechaRequerida, notas: notas || null, espejos, referencias, rollos: [], separar } };
    }
    if (Array.isArray(body?.separar) && body.separar.length) return { error: 'Un corte con rollos elegidos no separa rollos en reposo: quita unos u otros.' };
    const { rollos, error: errorRollos } = validarRollosCorte(body?.rollos, analisis.rollos, analisis.trazo);
    if (errorRollos) return { error: errorRollos };

    return { datos: { fechaRequerida, notas: notas || null, espejos, referencias, rollos } };
}

/**
 * Rollos en reposo que se apartan al crear un corte sin rollos (2026-12-16): códigos R-N, sin
 * repetir, y cada uno `separable` en lo que el servidor ve ahora (motivoNoSeparable). Al crear
 * se vuelve a revisar con el rollo bloqueado (separarRollosParaCorte).
 * @returns { separar: [codigo] } | { error }
 */
function leerSeparadosAlCrear(pedidos, enReposo = []) {
    if (pedidos === undefined || pedidos === null) return { separar: [] };
    if (!Array.isArray(pedidos) || pedidos.length > LIMITES_CORTE.rollosMax) return { error: 'Los rollos a separar no son válidos: recarga la página.' };
    const codigos = pedidos.map(c => String(c ?? '').trim());
    if (codigos.some(c => !/^R-\d+$/.test(c)) || new Set(codigos).size !== codigos.length) return { error: 'Los rollos a separar no son válidos: recarga la página.' };
    const porCodigo = new Map(enReposo.map(r => [r.codigo, r]));
    const malo = codigos.find(c => !porCodigo.get(c)?.separable);
    if (malo) return { error: `${malo} ya no se puede separar para este corte (terminó su reposo, lo tomó otro corte o no cabe en el ancho): recarga la página.` };
    return { separar: codigos };
}

/**
 * Los rollos elegidos para un corte: listos, de su tela, con color, sin repetir, no más angostos
 * que el trazo y con las capas que les caben (un rollo sin medir trae sus metros). Una sola
 * copia para crear el corte y para elegirle la tela después (asignarRollosCorte).
 * @param listosDeTela  los `rollos` de rollosDelTrazo (lo que el servidor ve ahora, nunca el navegador)
 * @param trazo         { largoCm, anchoCm }
 * @returns { rollos } | { error }
 */
export function validarRollosCorte(rollosPedidos, listosDeTela, trazo) {
    const rollosBody = Array.isArray(rollosPedidos) ? rollosPedidos.slice(0, LIMITES_CORTE.rollosMax + 1) : [];
    if (rollosBody.length > LIMITES_CORTE.rollosMax) return { error: `Un corte no puede llevar más de ${LIMITES_CORTE.rollosMax} rollos.` };
    const listos = new Map(listosDeTela.map(r => [r.idRollo, r]));
    const rollos = [];
    const vistos = new Set();
    for (const fila of rollosBody) {
        const idRollo = texto(fila?.idRollo, 36);
        const capas = entero(fila?.capas);
        const rollo = listos.get(idRollo);
        if (!rollo) return { error: 'Uno de los rollos elegidos ya no está listo para cortar: recarga la página.' };
        if (vistos.has(idRollo)) return { error: `${rollo.codigo} está dos veces.` };
        vistos.add(idRollo);
        if (!rollo.idAtributoColor) return { error: `${rollo.codigo} no tiene color: las prendas salen del color del rollo.` };
        if (anchoMasAngosto(rollo.anchoCm, trazo.anchoCm)) {
            return { error: `${rollo.codigo} mide ${(rollo.anchoCm / 100).toLocaleString('es-CO')} m de ancho: es más angosto que el trazo (${(trazo.anchoCm / 100).toLocaleString('es-CO')} m).` };
        }
        // Sin medir: los metros que se escriben ahora son su medida (se mide al crear el corte).
        let medido = rollo;
        if (rollo.sinMedir) {
            const [cm] = metrajesDesdeMetros([fila?.metros]) || [];
            if (!cm) return { error: `Escribe los metros que mide ${rollo.codigo} (mayor a 0, hasta ${METRAJE_ROLLO_MAX_M.toLocaleString('es-CO')} m, con punto para los decimales).` };
            medido = { ...rollo, medirCm: cm, metrajeCm: cm.toNumber(), capasMax: Math.floor(cm.toNumber() / trazo.largoCm) };
        }
        if (!capas || capas < 1 || capas > LIMITES_CORTE.capasMax) return { error: `Escribe cuántas capas salen de ${rollo.codigo}.` };
        if (capas > medido.capasMax) return { error: `${rollo.codigo} tiene ${(medido.metrajeCm / 100).toLocaleString('es-CO')} m: le caben ${medido.capasMax} capa(s) de ${(trazo.largoCm / 100).toLocaleString('es-CO')} m.` };
        rollos.push({ ...medido, capas });
    }
    if (!rollos.length) return { error: 'Elige al menos un rollo listo para cortar y cuántas capas salen de él.' };
    return { rollos };
}

// ── Crear la orden de corte (borrador) ───────────────────────────────────────────────────

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

const subirDxfPrivado = (key, buffer, nombre) => r2PrivateClient.send(new PutObjectCommand({
    Bucket: R2_PRIVATE_BUCKET, Key: key, Body: buffer, ContentType: 'application/dxf', CacheControl: 'no-store',
    Metadata: { sha256: sha256(buffer), nombreOriginal: encodeURIComponent(nombre) }
}));

/**
 * Crea la orden de corte en borrador con sus referencias, piezas y rollos, y las fichas base
 * de las referencias que no tenían. Solo sube el trazo, ANTES de la transacción (si ésta
 * falla, queda huérfano, igual que un DXF de ficha abandonado). El DXF de cada ficha base NO
 * se sube: es un recorte del trazo y se arma al pedirlo (dxfDeFichaDeCorte). Subir uno por
 * ficha hacía que un trazo con 12 referencias nuevas tardara ~24 s (2026-11-24).
 * `subir` es la subida al bucket; los tests pasan una que no sale de la máquina.
 * @returns { orden, fichasNuevas: [idFicha] }
 */
/**
 * El DXF de una ficha base creada en un corte, que no se guarda aparte: el recorte de su
 * referencia en el trazo de ese corte. null si la ficha no nació en un corte.
 * @returns { buffer, nombre } | null
 */
export async function dxfDeFichaDeCorte(idFicha) {
    const ref = await OrdenCorteReferencia.findOne({
        where: { idFicha, fichaCreadaEnCorte: true },
        attributes: ['estilo'],
        include: [{ model: OrdenCorte, as: 'ordenCorte', attributes: ['objectKey'], paranoid: false }]
    });
    if (!ref?.ordenCorte?.objectKey) return null;
    const trazo = await bajarObjetoPrivado(ref.ordenCorte.objectKey);
    return { buffer: Buffer.from(dxfDeReferencia(leerTrazo(trazo.toString('utf8')), ref.estilo), 'utf8'), nombre: `${ref.estilo}.dxf` };
}

/**
 * Guarda en el bucket privado el DXF de una ficha base que nació en un corte (su
 * FICHAS_CONFECCION_DXF.objectKey está en NULL porque se recorta del trazo al pedirlo) y le
 * pone su objectKey: desde ahí la ficha ya no depende del corte. La misma ruta que un DXF
 * subido desde el asistente (dxf/dxf-<idArchivoDxf>). Lo usa el formateo de compras y cortes
 * antes de borrar los cortes (seed/formatearComprasYCortes.js, 2026-12-12): sin esto, la ficha
 * se quedaba sin patrón. @returns el objectKey, o null si no hay de dónde sacarlo.
 */
export async function guardarDxfDeFichaDeCorte(idFicha, { subir = subirDxfPrivado } = {}) {
    const ficha = await FichaConfeccion.findByPk(idFicha, { attributes: ['idDxf'], paranoid: false });
    const dxf = ficha?.idDxf ? await FichaConfeccionDxf.findByPk(ficha.idDxf, { attributes: ['idArchivoDxf', 'objectKey'] }) : null;
    if (!dxf) return null;
    if (dxf.objectKey) return dxf.objectKey;
    const archivo = await dxfDeFichaDeCorte(idFicha);
    if (!archivo) return null;
    const key = keyDocumento({ carpeta: 'dxf', prefijo: 'dxf', idPropietario: dxf.idArchivoDxf, idx: 0, extension: 'dxf' });
    await subir(key, archivo.buffer, archivo.nombre);
    await FichaConfeccionDxf.update({ objectKey: key }, { where: { idArchivoDxf: dxf.idArchivoDxf, objectKey: null } });
    return key;
}

export async function crearOrdenCorte({ buffer, nombreArchivo, analisis, datos, idUsuario, actor, subir = subirDxfPrivado }) {
    const idOrdenCorte = crypto.randomUUID();
    const keyTrazo = keyDocumento({ carpeta: 'dxf', prefijo: 'trazo', idPropietario: idOrdenCorte, idx: 0, extension: 'dxf' });
    await subir(keyTrazo, buffer, nombreArchivo);

    // El patrón de cada ficha base: una pieza de cada, sacada del trazo.
    for (const ref of datos.referencias.filter(r => r.nueva)) {
        const texto = dxfDeReferencia(analisis.lectura, ref.estilo);
        ref.nueva.idArchivoDxf = crypto.randomUUID();
        ref.nueva.buffer = Buffer.from(texto, 'utf8');
    }
    // Familias que ya existen con el nombre de la referencia (para las que quedan pendientes).
    const familiaExistente = new Map();
    for (const ref of datos.referencias.filter(r => r.nueva?.modo === 'despues')) {
        const { familiaAsociada } = await asociarCamposDxf({ materiales: [], estiloNombre: ref.estilo });
        if (familiaAsociada) familiaExistente.set(ref.estilo, familiaAsociada);
    }

    const fichasNuevas = [];
    const orden = await db.transaction(async (t) => {
        const corte = await crearConCodigo(OrdenCorte, 'numeroCorte', 'CT-', 'orden_corte', {
            idOrdenCorte,
            estado: 'borrador',
            idMaterial: analisis.tela.idMaterial,
            nombreArchivo: nombreArchivo.slice(0, 255),
            objectKey: keyTrazo,
            shaHash: sha256(buffer),
            largoCm: analisis.trazo.largoCm,
            anchoCm: analisis.trazo.anchoCm,
            areaPiezasCm2: analisis.trazo.areaPiezasCm2,
            fechaRequerida: datos.fechaRequerida,
            notas: datos.notas,
            idUsuarioCreacion: idUsuario
        }, t);

        for (const ref of datos.referencias) {
            let idFicha = ref.ficha?.idFicha;
            if (ref.nueva) idFicha = await crearFichaBase({ ref, corte, analisis, espejos: datos.espejos, familiaExistente, idUsuario, transaction: t });
            if (ref.nueva) fichasNuevas.push(idFicha);
            const fila = await OrdenCorteReferencia.create({
                idOrdenCorte, estilo: ref.estilo.slice(0, 150), idFicha, fichaCreadaEnCorte: Boolean(ref.nueva),
                areaCm2: a4(ref.trazo.areaCm2), prendasPorCapa: ref.resultado.porTalla,
                faltanPiezas: ref.faltanPiezas, piezasSueltas: ref.piezasSueltas, orden: ref.orden + 1
            }, { transaction: t });
            await OrdenCortePieza.bulkCreate(ref.trazo.piezas.map(p => ({
                idReferencia: fila.idReferencia, nombrePieza: p.nombre.slice(0, 120), talla: p.talla.slice(0, 20),
                colocadas: p.colocadas, porPrenda: p.porPrenda, areaCm2: a4(p.areaCm2)
            })), { transaction: t });
        }

        await guardarRollosCorte({ idOrdenCorte, idMaterial: analisis.tela.idMaterial, largoCm: analisis.trazo.largoCm, rollos: datos.rollos, actor, transaction: t });

        await OrdenCorteEstado.create({ idOrdenCorte, accion: 'creada', estadoNuevo: 'borrador', ...columnasActor(actor) }, { transaction: t });
        // Rollos en reposo apartados al crearlo (2026-12-16): misma pieza que "Separar" del detalle.
        if (datos.separar?.length) await separarRollosParaCorte({ numeroCorte: corte.numeroCorte, codigos: datos.separar, actor, transaction: t });
        return corte;
    });
    return { orden, fichasNuevas };
}

/** Escribe los rollos de un corte; los sin medir se miden acá (nace su capa en cm con el costo del rollo). */
async function guardarRollosCorte({ idOrdenCorte, idMaterial, largoCm, rollos, actor, transaction }) {
    for (const r of rollos.filter(x => x.medirCm)) {
        await medirRollo({ idRollo: r.idRollo, idMaterial, metrajeCm: r.medirCm, actor, transaction });
    }
    await OrdenCorteRollo.bulkCreate(rollos.map(r => ({
        idOrdenCorte, idRollo: r.idRollo, idAtributoColor: r.idAtributoColor, capas: r.capas,
        cmUsados: a4(dec(largoCm).times(r.capas))
    })), { transaction });
}

/**
 * Le elige la tela a un corte que se guardó sin ella (2026-12-11) o le agrega más rollos a uno
 * que ya tiene (2026-12-17): mismas reglas que al crearlo (validarRollosCorte) contra los
 * rollos que el servidor ve ahora. Solo un borrador; los que ya lleva no se tocan ni se
 * repiten. Deja la constancia 'rollos_asignados'. En la transacción del llamador.
 */
export async function asignarRollosCorte({ idOrdenCorte, rollosPedidos, actor, transaction }) {
    const corte = await OrdenCorte.findByPk(idOrdenCorte, { transaction, lock: transaction.LOCK.UPDATE });
    if (!corte) throw errorPublico('Esa orden de corte no existe.', 404);
    if (corte.estado !== 'borrador') throw errorPublico('Este corte ya se registró o se canceló: recarga la página.', 409);
    const yaEn = await rollosYaEnCorte(idOrdenCorte, transaction);
    const pedidos = Array.isArray(rollosPedidos) ? rollosPedidos : [];
    if (pedidos.some(p => yaEn.has(texto(p?.idRollo, 36)))) throw errorPublico('Uno de esos rollos ya está en este corte: recarga la página.', 409);
    if (yaEn.size + pedidos.length > LIMITES_CORTE.rollosMax) throw errorPublico(`Un corte no puede llevar más de ${LIMITES_CORTE.rollosMax} rollos.`, 422);
    const trazo = { largoCm: Number(corte.largoCm), anchoCm: Number(corte.anchoCm) };
    const { rollos: listos } = rollosDelTrazo(await rollosEnBodega(corte.idMaterial, new Date(), transaction), trazo.largoCm, trazo.anchoCm, idOrdenCorte, null, yaEn);
    const { rollos, error } = validarRollosCorte(rollosPedidos, listos, trazo);
    if (error) throw errorPublico(error, 422);
    await guardarRollosCorte({ idOrdenCorte, idMaterial: corte.idMaterial, largoCm: trazo.largoCm, rollos, actor, transaction });
    // Ya tiene su tela: lo apartado que no se usó vuelve a estar libre.
    await soltarSeparados({ idOrdenCorte, motivo: `${corte.numeroCorte} ya tiene su tela: no se usó`, excepto: rollos.map(r => r.idRollo), actor, transaction });
    const capas = rollos.reduce((s, r) => s + r.capas, 0);
    await OrdenCorteEstado.create({
        idOrdenCorte, accion: 'rollos_asignados', estadoAnterior: 'borrador', estadoNuevo: 'borrador',
        motivo: `${yaEn.size ? 'Se agregaron ' : ''}${rollos.length} rollo(s), ${capas} capa(s): ${rollos.map(r => r.codigo).join(', ')}`.slice(0, 2000),
        ...columnasActor(actor)
    }, { transaction });
    return { corte, rollos: rollos.length, capas, agregados: yaEn.size > 0 };
}

/** La ficha base de una referencia que no tenía ficha. Completa (activa) si se creó "ahora". */
async function crearFichaBase({ ref, corte, analisis, espejos, familiaExistente, idUsuario, transaction }) {
    const { nueva } = ref;
    const idFamilia = nueva.modo === 'ahora'
        ? await resolverIdFamilia(nueva.nombreFamilia, transaction)
        : familiaExistente.get(ref.estilo)?.idFamilia ?? null;
    const familia = idFamilia ? await Familia.findByPk(idFamilia, { attributes: ['idFamilia', 'nombreFamilia'], transaction }) : null;
    const tallas = [...new Set(ref.trazo.piezas.map(p => p.talla))];

    await FichaConfeccionDxf.create({
        idArchivoDxf: nueva.idArchivoDxf,
        idUsuarioCarga: idUsuario,
        nombreOriginal: `${ref.estilo}.dxf`.slice(0, 255),
        pesoBytes: nueva.buffer.length,
        estado: 'listo',
        objectKey: null,   // se arma desde el trazo del corte al pedirlo (dxfDeFichaDeCorte)
        shaHash: sha256(nueva.buffer),
        estiloNombre: ref.estilo,
        talla: tallas.map(tallaAFicha),
        idFamiliaAsociada: idFamilia,
        analizadoEn: new Date()
    }, { transaction });
    await FichaConfeccionDxfMaterial.create({
        idArchivoDxf: nueva.idArchivoDxf, codigoMaterial: analisis.tela.codigo, idMaterial: analisis.tela.idMaterial, orden: 1
    }, { transaction });
    // La receta de la prenda: las piezas del trazo, con los espejos que respondió el operador.
    const receta = recetaConEspejos(recetaDeDxf(nueva.buffer.toString('utf8')), ref.estilo, espejos);
    await FichaConfeccionDxfPieza.bulkCreate(receta.map(p => ({
        idArchivoDxf: nueva.idArchivoDxf, nombrePieza: p.nombre.slice(0, 120), talla: p.talla.slice(0, 20), porPrenda: p.porPrenda,
        codigoMaterial: p.material ?? analisis.tela.codigo
    })), { transaction });

    const completa = nueva.modo === 'ahora';
    const ficha = await FichaConfeccion.create({
        idUsuarioCreacion: idUsuario,
        idDxf: nueva.idArchivoDxf,
        // Creada "ahora": molde, foto, IA, complementos y observaciones, como en el asistente.
        ...(completa ? columnasDatosFicha(nueva.datosFicha) : {}),
        referencia: (familia?.nombreFamilia || ref.estilo).slice(0, 150),
        materialNombre: analisis.tela.nombre,
        precioConfeccion: completa ? nueva.precioConfeccion : 0,
        cantidadTotal: 0,
        estado: completa ? 'activa' : 'pendiente'
    }, { transaction });
    if (completa) await guardarDatosFicha(ficha.idFicha, nueva.datosFicha, transaction);   // insumos y videos
    else {
        await FichaConfeccionEstado.create({
            idFicha: ficha.idFicha, accion: 'creada_pendiente', idUsuario,
            motivo: `Ficha base creada desde el corte ${corte.numeroCorte}: falta ${faltantesFicha({ idMolde: null, dxf: { idFamiliaAsociada: idFamilia } }).join(' y ')}.`
        }, { transaction });
    }
    return ficha.idFicha;
}

// ── Registrar el corte ───────────────────────────────────────────────────────────────────

/**
 * Cantidades de la orden de confección de una referencia: prendas por capa de cada talla ×
 * capas de cada color. Puro.
 * @returns [{ idAtributoColor, talla, cantidad }]
 */
export function cantidadesDeCorte(prendasPorCapa, rollos) {
    const capasPorColor = new Map();
    for (const r of rollos) capasPorColor.set(r.idAtributoColor, (capasPorColor.get(r.idAtributoColor) || 0) + r.capas);
    const cantidades = [];
    for (const [idAtributoColor, capas] of capasPorColor) {
        for (const [talla, n] of Object.entries(prendasPorCapa || {})) {
            if (n > 0) cantidades.push({ idAtributoColor, talla, cantidad: n * capas });
        }
    }
    return cantidades;
}

/**
 * Reparte un total entre partes por su peso, en Decimal, sin perder ni sumar un centavo: la
 * última parte se lleva lo que queda. Puro.
 */
export function repartirPorPeso(total, pesos, decimales) {
    const suma = pesos.reduce((s, p) => s.plus(p), dec(0));
    if (!suma.gt(0)) return pesos.map(() => dec(0));
    const partes = [];
    let usado = dec(0);
    pesos.forEach((p, i) => {
        const parte = i === pesos.length - 1 ? dec(total).minus(usado) : dec(total).times(p).div(suma).toDecimalPlaces(decimales, Decimal.ROUND_HALF_UP);
        partes.push(parte);
        usado = usado.plus(parte);
    });
    return partes;
}

/**
 * Registra el corte: la tela sale de cada rollo elegido (de su capa, a 'consumida'), el rollo
 * baja su metraje, el gasto se reparte entre las referencias por área y nace una orden de
 * confección en borrador por cada referencia que dio prendas. Todo en la transacción del
 * llamador; revisa estado y metraje con FOR UPDATE (§9).
 * @returns { corte, ordenes: [{ idOrdenProduccion, numeroProduccion, referencia }] }
 */
export async function registrarCorte({ idOrdenCorte, actor, idUsuario, transaction, ahora = new Date() }) {
    const corte = await OrdenCorte.findByPk(idOrdenCorte, { transaction, lock: transaction.LOCK.UPDATE });
    if (!corte) throw errorPublico('Esa orden de corte no existe.', 404);
    if (corte.estado !== 'borrador') throw errorPublico('Este corte ya se registró o se canceló: recarga la página.', 409);

    const [filasRollo, referencias] = await Promise.all([
        OrdenCorteRollo.findAll({ where: { idOrdenCorte }, order: [['idDetalle', 'ASC']], transaction }),
        OrdenCorteReferencia.findAll({
            where: { idOrdenCorte }, order: [['orden', 'ASC']], transaction,
            include: [{
                model: FichaConfeccion, as: 'ficha', attributes: ['idFicha', 'referencia', 'estado'],
                include: [{ model: FichaConfeccionInsumo, as: 'insumos', separate: true, order: [['orden', 'ASC'], ['idDetalle', 'ASC']] }]
            }]
        })
    ]);
    if (!filasRollo.length) throw errorPublico('Este corte todavía no tiene tela: elige los rollos antes de registrarlo.', 409);
    const rollos = await InsumoRollo.findAll({ where: { idRollo: filasRollo.map(r => r.idRollo) }, transaction, lock: transaction.LOCK.UPDATE });
    const rolloPorId = new Map(rollos.map(r => [r.idRollo, r]));

    let cmTotal = dec(0);
    let costoTotal = dec(0);
    for (const fila of filasRollo) {
        const rollo = rolloPorId.get(fila.idRollo);
        if (!rollo || rollo.idMaterial !== corte.idMaterial) throw errorPublico('Uno de los rollos ya no es de esta tela.', 409);
        if (estadoVisible(rollo, ahora) !== 'listo') throw errorPublico(`${rollo.codigoRollo} ya no está listo para cortar.`, 409);
        const usa = dec(fila.cmUsados);
        if (usa.gt(dec(rollo.metrajeActualCm))) {
            throw errorPublico(`${rollo.codigoRollo} tiene ${(Number(rollo.metrajeActualCm) / 100).toLocaleString('es-CO')} m: no le alcanzan ${fila.capas} capa(s).`, 409);
        }
        const tomadas = await moverFIFO({
            idMaterial: corte.idMaterial, idCapa: rollo.idCapa, cantidad: usa,
            desde: 'cantidadDisponible', hacia: 'cantidadConsumida', tipo: 'consumo',
            motivo: `Corte ${corte.numeroCorte}: ${rollo.codigoRollo}, ${fila.capas} capa(s)`, actor, transaction
        });
        const costo = tomadas.reduce((s, x) => s.plus(dec(x.cantidad).times(dec(x.costoUnitario))), dec(0));
        const queda = dec(rollo.metrajeActualCm).minus(usa);
        const hacia = queda.gt(0) ? rollo.estado : 'agotado';
        const [ok] = await InsumoRollo.update(
            { metrajeActualCm: a4(queda), estado: hacia },
            { where: { idRollo: rollo.idRollo, estado: rollo.estado, metrajeActualCm: rollo.metrajeActualCm }, transaction });
        if (!ok) throw errorPublico('Un rollo cambió mientras tanto. Intenta de nuevo.', 409);
        await InsumoRolloEstado.create({
            idRollo: rollo.idRollo, accion: 'corte', estadoAnterior: rollo.estado, estadoNuevo: hacia,
            cantidadCm: a4(usa), motivo: `Corte ${corte.numeroCorte}`, ...columnasActor(actor)
        }, { transaction });
        await fila.update({ costo: costo.toDecimalPlaces(2).toFixed(2) }, { transaction });
        cmTotal = cmTotal.plus(usa);
        costoTotal = costoTotal.plus(costo);
    }

    // La tela y su costo, repartidos por el área de las piezas de cada referencia que se
    // cortó. Lo de una referencia excluida no se cortó: su área no pesa.
    const cortadas = referencias.filter(r => r.piezasSueltas !== 'excluir');
    const pesos = cortadas.map(r => dec(r.areaCm2));
    const cms = repartirPorPeso(cmTotal, pesos, 4);
    const costos = repartirPorPeso(costoTotal.toDecimalPlaces(2), pesos, 2);
    for (const [i, r] of cortadas.entries()) {
        await r.update({ cmTela: a4(cms[i]), costoTela: costos[i].toFixed(2) }, { transaction });
    }

    // Una orden de confección por referencia que dio prendas.
    const ordenes = [];
    for (const r of cortadas) {
        const cantidades = cantidadesDeCorte(r.prendasPorCapa, filasRollo);
        if (!cantidades.length) continue;
        const nueva = await crearConCodigo(OrdenProduccion, 'numeroProduccion', 'OP-', 'orden_produccion', {
            idFicha: r.idFicha,
            referencia: r.ficha.referencia,
            estado: 'borrador',
            fechaRequerida: corte.fechaRequerida,
            notas: `Nace del corte ${corte.numeroCorte} (${r.estilo}).`,
            idOrdenCorte,
            idUsuarioCreacion: idUsuario
        }, transaction);
        await escribirDetalleOrden(nueva.idOrdenProduccion, {
            cantidades,
            // La receta arranca como la de la ficha; los colores de los insumos que los
            // manejan se eligen en la orden antes de confirmarla.
            insumos: (r.ficha.insumos || []).map(i => ({ idMaterial: i.idMaterial, nombreMaterial: i.nombreMaterial, cantidadPorPrenda: a4(i.cantidad), colores: [] }))
        }, transaction);
        await OrdenProduccionEstado.create({
            idOrdenProduccion: nueva.idOrdenProduccion, accion: 'creada', estadoNuevo: 'borrador',
            motivo: `Desde el corte ${corte.numeroCorte}`, idUsuario, nombreUsuario: actor.nombreUsuario
        }, { transaction });
        ordenes.push({ idOrdenProduccion: nueva.idOrdenProduccion, numeroProduccion: nueva.numeroProduccion, referencia: r.ficha.referencia });
    }

    await corte.update({ estado: 'cortada', cmTela: a4(cmTotal), costoTela: costoTotal.toDecimalPlaces(2).toFixed(2), cortadaEn: ahora }, { transaction });
    await OrdenCorteEstado.create({ idOrdenCorte, accion: 'cortada', estadoAnterior: 'borrador', estadoNuevo: 'cortada', ...columnasActor(actor) }, { transaction });
    return { corte, ordenes };
}

/** Cancela un corte en borrador (no movió nada). */
export async function cancelarCorte({ idOrdenCorte, motivo, actor, transaction }) {
    const corte = await OrdenCorte.findByPk(idOrdenCorte, { transaction, lock: transaction.LOCK.UPDATE });
    if (!corte) throw errorPublico('Esa orden de corte no existe.', 404);
    if (corte.estado !== 'borrador') throw errorPublico('Solo se cancela un corte que no se ha registrado.', 409);
    await corte.update({ estado: 'cancelada' }, { transaction });
    await soltarSeparados({ idOrdenCorte, motivo: `${corte.numeroCorte} se canceló`, actor, transaction });
    await OrdenCorteEstado.create({ idOrdenCorte, accion: 'cancelada', estadoAnterior: 'borrador', estadoNuevo: 'cancelada', motivo, ...columnasActor(actor) }, { transaction });
    return corte;
}
