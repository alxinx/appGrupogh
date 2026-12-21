import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { FichaConfeccion, FichaConfeccionInsumo, OrdenProduccion, OrdenProduccionEstado } from '../models/index.js';
import { escribirDetalleOrden, etiquetaTalla, ordenTalla } from './ordenesProduccion.js';
import { crearConCodigo } from './secuencias.js';
import { normalizarCodigoDxf } from './trazo.js';
import { errorPublico } from './helpers.js';
import { a4 } from './unidadesInsumo.js';

// Pasar a proceso de confección y el Banco de piezas (decidido con el dueño el 2026-12-20, wiki
// "Proceso de confección", "Después del corte"):
//   - El botón "Pasar a proceso de confección" (tablero de admin/procesos, columna Cortadas)
//     junta las piezas de los cortes REGISTRADOS de la prenda que todavía no pasaron, de todas
//     sus telas, más las que esperan en el Banco de piezas.
//   - La receta es la del DXF de la ficha: cuántas de cada pieza lleva una prenda. Prendas
//     completas, por color y talla = la menor de (piezas ÷ por prenda) entre todas las piezas.
//     Ej.: una blusa con 2 piezas de Polilicra y 1 de Mayatex, 1.000 de Polilicra y 250 de
//     Mayatex → 250 blusas.
//   - A confección va primero lo del rollo más viejo; lo que sobra queda en el banco con su
//     tela, prenda, color, rollo y lote reales, y se suma solo la próxima vez.
//   - Nace la orden de producción (borrador) con las prendas completas. Registrar un corte ya no
//     la crea.
// Las piezas viajan por nombre + talla + tela; "@MANGA" (el espejo de MANGA) cuenta como MANGA,
// igual que en el corte.

const nombreBase = (nombre) => String(nombre || '').trim().replace(/^@+/, '').toUpperCase();
const telaDe = (codigo) => (codigo ? normalizarCodigoDxf(codigo) || String(codigo) : null);

/**
 * La receta de la ficha, por pieza: [{ nombre, talla, tela, porPrenda }] (los espejos sumados).
 * Una pieza sin tela (ficha vieja) sirve con piezas de cualquier tela. Puro.
 */
export function recetaPorPieza(piezasFicha) {
    const receta = new Map();
    for (const p of piezasFicha) {
        const nombre = nombreBase(p.nombrePieza ?? p.nombre);
        const talla = String(p.talla);
        const tela = telaDe(p.codigoMaterial ?? p.tela);
        const k = `${nombre}|${talla}|${tela ?? ''}`;
        const previa = receta.get(k);
        receta.set(k, { nombre, talla, tela, porPrenda: (previa?.porPrenda || 0) + Math.max(1, Number(p.porPrenda) || 1) });
    }
    return [...receta.values()];
}

/**
 * Arma el paso a confección. Puro.
 * @param receta  recetaPorPieza(...)
 * @param fuentes [{ origen: 'corte'|'banco', idPiezaBanco?, idRollo, idOrdenCorte, idMaterial,
 *                   tela, idColor, nombre, talla, cantidad, edad }]  (edad: menor = rollo más viejo)
 * @returns { cantidades: [{ idColor, talla, cantidad }], consumos: [{ idPiezaBanco, cantidad }],
 *            sobrantes: [fuente con la cantidad que sobra], faltan: [{ idColor, talla, tela, nombre }] }
 */
export function armarPase(receta, fuentes) {
    const sirve = (f, r) => nombreBase(f.nombre) === r.nombre && String(f.talla) === r.talla && (!r.tela || telaDe(f.tela) === r.tela);
    const colores = [...new Set(fuentes.map(f => f.idColor ?? null))];
    const tallas = [...new Set(receta.map(r => r.talla))];
    const usado = new Map(fuentes.map((f, i) => [i, 0]));
    const cantidades = [];
    const faltan = [];
    for (const idColor of colores) {
        for (const talla of tallas) {
            const piezas = receta.filter(r => r.talla === talla).map(r => {
                const de = fuentes.map((f, i) => ({ f, i })).filter(({ f }) => (f.idColor ?? null) === idColor && sirve(f, r))
                    .sort((a, b) => a.f.edad - b.f.edad || (a.f.origen === 'banco' ? -1 : 1));
                return { r, de, hay: de.reduce((s, { f }) => s + f.cantidad, 0) };
            });
            // Solo cuenta un color y talla que tiene al menos una pieza cortada.
            if (!piezas.some(p => p.hay > 0)) continue;
            const prendas = Math.min(...piezas.map(p => Math.floor(p.hay / p.r.porPrenda)));
            if (prendas <= 0) {
                // Lo que no alcanza ni para una prenda: por eso este color y talla no pasa.
                for (const p of piezas) if (p.hay < p.r.porPrenda) faltan.push({ idColor, talla, tela: p.r.tela, nombre: p.r.nombre });
                continue;
            }
            cantidades.push({ idColor, talla, cantidad: prendas });
            // Del rollo más viejo al más nuevo: lo que sobra queda en los más nuevos.
            for (const p of piezas) {
                let falta = prendas * p.r.porPrenda;
                for (const { f, i } of p.de) {
                    if (!falta) break;
                    const toma = Math.min(falta, f.cantidad - usado.get(i));
                    usado.set(i, usado.get(i) + toma);
                    falta -= toma;
                }
            }
        }
    }
    const consumos = [];
    const sobrantes = [];
    fuentes.forEach((f, i) => {
        const u = usado.get(i);
        if (f.origen === 'banco') { if (u > 0) consumos.push({ idPiezaBanco: f.idPiezaBanco, cantidad: u }); }
        else if (f.cantidad - u > 0) sobrantes.push({ ...f, cantidad: f.cantidad - u });
    });
    return { cantidades, consumos, sobrantes, faltan };
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────────

/** La ficha, su receta y todo lo que puede pasar a confección (cortes registrados sin pasar + banco). */
async function datosDelPase(idFicha, transaction, bloquear = false) {
    const lock = bloquear ? ' FOR UPDATE' : '';
    const [ficha] = await db.query(`SELECT idFicha, referencia, estado, telasConfirmadas, idDxf FROM FICHAS_CONFECCION
        WHERE idFicha = :idFicha AND deletedAt IS NULL${lock}`, { replacements: { idFicha }, type: QueryTypes.SELECT, transaction });
    if (!ficha) throw errorPublico('Esa ficha no existe.', 404);
    const [piezasFicha, refs, banco] = await Promise.all([
        db.query('SELECT nombrePieza, talla, porPrenda, codigoMaterial FROM FICHAS_CONFECCION_DXF_PIEZAS WHERE idArchivoDxf = :idDxf',
            { replacements: { idDxf: ficha.idDxf }, type: QueryTypes.SELECT, transaction }),
        db.query(`SELECT r.idReferencia, r.idOrdenCorte, c.numeroCorte, c.idMaterial, c.cortadaEn, c.fechaRequerida, m.codigoMaterial
            FROM ORDENES_CORTE_REFERENCIAS r
            JOIN ORDENES_CORTE c ON c.idOrdenCorte = r.idOrdenCorte
            JOIN MATERIAL m ON m.idMaterial = c.idMaterial
            WHERE r.idFicha = :idFicha AND r.idOrdenProduccionPase IS NULL AND c.estado = 'cortada' AND c.deletedAt IS NULL
              AND (r.piezasSueltas IS NULL OR r.piezasSueltas <> 'excluir')${lock}`,
        { replacements: { idFicha }, type: QueryTypes.SELECT, transaction }),
        db.query(`SELECT b.idPiezaBanco, b.idRollo, b.idOrdenCorte, b.idMaterial, b.nombrePieza, b.talla, b.idAtributoColor, b.cantidad,
                         m.codigoMaterial, ir.createdAt rolloDesde
            FROM BANCO_PIEZAS b JOIN MATERIAL m ON m.idMaterial = b.idMaterial JOIN INSUMOS_ROLLOS ir ON ir.idRollo = b.idRollo
            WHERE b.idFicha = :idFicha AND b.cantidad > 0${lock}`, { replacements: { idFicha }, type: QueryTypes.SELECT, transaction })
    ]);
    const ids = refs.map(r => r.idReferencia);
    const cortes = [...new Set(refs.map(r => r.idOrdenCorte))];
    const [piezas, rollos, sacadas] = ids.length ? await Promise.all([
        db.query('SELECT idDetalle idPieza, idReferencia, nombrePieza, talla, colocadas FROM ORDENES_CORTE_PIEZAS WHERE idReferencia IN (:ids)',
            { replacements: { ids }, type: QueryTypes.SELECT, transaction }),
        db.query(`SELECT oc.idDetalle, oc.idOrdenCorte, oc.idRollo, oc.idAtributoColor, oc.capas, ir.createdAt rolloDesde
            FROM ORDENES_CORTE_ROLLOS oc JOIN INSUMOS_ROLLOS ir ON ir.idRollo = oc.idRollo WHERE oc.idOrdenCorte IN (:cortes)`,
        { replacements: { cortes }, type: QueryTypes.SELECT, transaction }),
        db.query(`SELECT x.idOrdenCorteRollo, x.idPieza, x.sacadas FROM ORDENES_CORTE_ROLLOS_PIEZAS x
            JOIN ORDENES_CORTE_ROLLOS oc ON oc.idDetalle = x.idOrdenCorteRollo WHERE oc.idOrdenCorte IN (:cortes)`,
        { replacements: { cortes }, type: QueryTypes.SELECT, transaction })
    ]) : [[], [], []];

    const edad = (fecha) => new Date(fecha).getTime();
    const sacadasDe = new Map();
    for (const x of sacadas) (sacadasDe.get(x.idOrdenCorteRollo) || sacadasDe.set(x.idOrdenCorteRollo, new Map()).get(x.idOrdenCorteRollo)).set(x.idPieza, Number(x.sacadas));
    const fuentes = [];
    for (const r of refs) {
        for (const ro of rollos.filter(x => x.idOrdenCorte === r.idOrdenCorte)) {
            const anotadas = sacadasDe.get(ro.idDetalle);
            for (const p of piezas.filter(x => x.idReferencia === r.idReferencia)) {
                const cantidad = anotadas ? (anotadas.get(p.idPieza) ?? 0) : Number(p.colocadas) * Number(ro.capas);
                if (cantidad > 0) fuentes.push({
                    origen: 'corte', idRollo: ro.idRollo, idOrdenCorte: r.idOrdenCorte, idMaterial: r.idMaterial, tela: r.codigoMaterial,
                    idColor: ro.idAtributoColor, nombre: p.nombrePieza, talla: p.talla, cantidad, edad: edad(ro.rolloDesde)
                });
            }
        }
    }
    for (const b of banco) fuentes.push({
        origen: 'banco', idPiezaBanco: b.idPiezaBanco, idRollo: b.idRollo, idOrdenCorte: b.idOrdenCorte, idMaterial: b.idMaterial,
        tela: b.codigoMaterial, idColor: b.idAtributoColor, nombre: b.nombrePieza, talla: b.talla, cantidad: Number(b.cantidad), edad: edad(b.rolloDesde)
    });
    return { ficha, receta: recetaPorPieza(piezasFicha), refs, fuentes };
}

/** Lo que no deja pasar la ficha a confección, o null. */
const impedimento = ({ ficha, receta, fuentes }) => {
    if (ficha.estado === 'anulada') return 'Esta ficha está anulada.';
    if (!ficha.telasConfirmadas) return 'Confirma primero las telas de esta prenda: sin eso no se sabe si le falta otra tela.';
    if (!receta.length) return 'La ficha no tiene las piezas de la prenda (su DXF): súbelo en el editor de la ficha.';
    if (!fuentes.length) return 'No hay piezas de esta prenda por pasar: los cortes tienen que estar registrados en el panel.';
    return null;
};

/** Nombres para mostrar: colores y telas. */
async function nombres(idsColor, codigos, transaction) {
    const [colores, telas] = await Promise.all([
        idsColor.length ? db.query('SELECT idAtributo, valor, codigo1 FROM ATRIBUTOS WHERE idAtributo IN (:idsColor)', { replacements: { idsColor }, type: QueryTypes.SELECT, transaction }) : [],
        codigos.length ? db.query('SELECT codigoMaterial, nombre FROM MATERIAL WHERE codigoMaterial IN (:codigos)', { replacements: { codigos }, type: QueryTypes.SELECT, transaction }) : []
    ]);
    return {
        color: new Map(colores.map(c => [c.idAtributo, { color: c.valor, hex: c.codigo1 || null }])),
        tela: new Map(telas.map(t => [telaDe(t.codigoMaterial), t.nombre]))
    };
}

/** Lo que pasaría a confección, sin guardar nada (la ventana de confirmación). */
export async function vistaPreviaPase(idFicha) {
    const datos = await datosDelPase(idFicha);
    const motivo = impedimento(datos);
    const { cantidades, sobrantes, faltan } = motivo ? { cantidades: [], sobrantes: [], faltan: [] } : armarPase(datos.receta, datos.fuentes);
    const n = await nombres([...new Set([...cantidades, ...sobrantes, ...faltan].map(x => x.idColor).filter(Boolean))],
        [...new Set([...sobrantes.map(s => telaDe(s.tela)), ...faltan.map(f => f.tela)].filter(Boolean))]);
    const delColor = (id) => n.color.get(id) || { color: 'Sin color', hex: null };
    const alBanco = new Map();
    for (const s of sobrantes) {
        const k = `${s.idColor}|${telaDe(s.tela)}|${nombreBase(s.nombre)}|${s.talla}`;
        const previa = alBanco.get(k);
        alBanco.set(k, { ...delColor(s.idColor), tela: n.tela.get(telaDe(s.tela)) || s.tela, pieza: nombreBase(s.nombre), talla: etiquetaTalla(s.talla), cantidad: (previa?.cantidad || 0) + s.cantidad });
    }
    return {
        referencia: datos.ficha.referencia,
        motivo,
        prendas: cantidades.reduce((s, c) => s + c.cantidad, 0),
        porColor: cantidades.sort((a, b) => ordenTalla(a.talla) - ordenTalla(b.talla)).map(c => ({ ...delColor(c.idColor), talla: etiquetaTalla(c.talla), cantidad: c.cantidad })),
        alBanco: [...alBanco.values()],
        cortes: datos.refs.map(r => r.numeroCorte),
        desdeBanco: datos.fuentes.some(f => f.origen === 'banco')
    };
}

// ── Escritura ────────────────────────────────────────────────────────────────────────────

/**
 * Pasa la prenda a confección: crea la orden de producción con las prendas completas, marca las
 * referencias de los cortes como pasadas, gasta del banco y guarda lo que sobra. En la
 * transacción del llamador.
 * @returns { orden: { idOrdenProduccion, numeroProduccion }, prendas, alBanco }
 */
export async function pasarAConfeccion({ idFicha, actor, idUsuario, transaction }) {
    const datos = await datosDelPase(idFicha, transaction, true);
    const motivo = impedimento(datos);
    if (motivo) throw errorPublico(motivo, 409);
    const { cantidades, consumos, sobrantes } = armarPase(datos.receta, datos.fuentes);
    if (!cantidades.length) throw errorPublico('Con lo cortado todavía no se arma ninguna prenda completa: falta cortar piezas de alguna tela.', 409);

    const ficha = await FichaConfeccion.findByPk(idFicha, {
        include: [{ model: FichaConfeccionInsumo, as: 'insumos', separate: true, order: [['orden', 'ASC'], ['idDetalle', 'ASC']] }], transaction
    });
    const ultimo = [...datos.refs].sort((a, b) => new Date(b.cortadaEn) - new Date(a.cortadaEn))[0];
    const cortes = [...new Set(datos.refs.map(r => r.numeroCorte))];
    const origen = [cortes.length ? `${cortes.length > 1 ? 'los cortes' : 'el corte'} ${cortes.join(', ')}` : null, datos.fuentes.some(f => f.origen === 'banco') ? 'el Banco de piezas' : null].filter(Boolean).join(' y ');
    const orden = await crearConCodigo(OrdenProduccion, 'numeroProduccion', 'OP-', 'orden_produccion', {
        idFicha,
        referencia: ficha.referencia,
        estado: 'borrador',
        fechaRequerida: ultimo?.fechaRequerida || null,
        notas: `Pasada a confección desde ${origen}.`,
        idOrdenCorte: ultimo?.idOrdenCorte || datos.fuentes.find(f => f.origen === 'banco')?.idOrdenCorte || null,
        idUsuarioCreacion: idUsuario
    }, transaction);
    await escribirDetalleOrden(orden.idOrdenProduccion, {
        cantidades: cantidades.map(c => ({ idAtributoColor: c.idColor, talla: c.talla, cantidad: c.cantidad })),
        insumos: (ficha.insumos || []).map(i => ({ idMaterial: i.idMaterial, nombreMaterial: i.nombreMaterial, cantidadPorPrenda: a4(i.cantidad), colores: [] }))
    }, transaction);
    await OrdenProduccionEstado.create({
        idOrdenProduccion: orden.idOrdenProduccion, accion: 'creada', estadoNuevo: 'borrador',
        motivo: `Pasada a confección desde ${origen}`, idUsuario, nombreUsuario: actor.nombreUsuario
    }, { transaction });

    if (datos.refs.length) {
        const [, meta] = await db.query(`UPDATE ORDENES_CORTE_REFERENCIAS SET idOrdenProduccionPase = :op
            WHERE idReferencia IN (:ids) AND idOrdenProduccionPase IS NULL`,
        { replacements: { op: orden.idOrdenProduccion, ids: datos.refs.map(r => r.idReferencia) }, transaction });
        if ((meta?.affectedRows ?? meta) !== datos.refs.length) throw errorPublico('Otra persona pasó estas piezas a confección al mismo tiempo: recarga la página.', 409);
    }
    const ahora = new Date();
    const movimiento = (idPiezaBanco, tipo, cantidad) => db.query(`INSERT INTO BANCO_PIEZAS_MOVIMIENTOS
        (idPiezaBanco, tipo, cantidad, idOrdenProduccion, idUsuario, nombreUsuario, createdAt) VALUES (:idPiezaBanco, :tipo, :cantidad, :op, :idUsuario, :nombre, :ahora)`,
    { replacements: { idPiezaBanco, tipo, cantidad, op: orden.idOrdenProduccion, idUsuario: idUsuario || null, nombre: actor.nombreUsuario || null, ahora }, transaction });
    for (const c of consumos) {
        const [, meta] = await db.query('UPDATE BANCO_PIEZAS SET cantidad = cantidad - :n, updatedAt = :ahora WHERE idPiezaBanco = :id AND cantidad >= :n',
            { replacements: { n: c.cantidad, id: c.idPiezaBanco, ahora }, transaction });
        if (!(meta?.affectedRows ?? meta)) throw errorPublico('Las piezas del banco cambiaron mientras tanto: recarga la página.', 409);
        await movimiento(c.idPiezaBanco, 'consumo', c.cantidad);
    }
    for (const s of sobrantes) {
        const id = randomUUID();
        await db.query(`INSERT INTO BANCO_PIEZAS (idPiezaBanco, idFicha, idMaterial, nombrePieza, talla, idAtributoColor, idRollo, idOrdenCorte, cantidad, cantidadInicial, createdAt, updatedAt)
            VALUES (:id, :idFicha, :idMaterial, :nombre, :talla, :idColor, :idRollo, :idOrdenCorte, :n, :n, :ahora, :ahora)`,
        { replacements: { id, idFicha, idMaterial: s.idMaterial, nombre: String(s.nombre).slice(0, 120), talla: String(s.talla).slice(0, 20), idColor: s.idColor ?? null, idRollo: s.idRollo, idOrdenCorte: s.idOrdenCorte, n: s.cantidad, ahora }, transaction });
        await movimiento(id, 'entrada', s.cantidad);
    }
    return {
        orden: { idOrdenProduccion: orden.idOrdenProduccion, numeroProduccion: orden.numeroProduccion },
        prendas: cantidades.reduce((s, c) => s + c.cantidad, 0),
        alBanco: sobrantes.reduce((s, x) => s + x.cantidad, 0)
    };
}

// ── El inventario ────────────────────────────────────────────────────────────────────────

/**
 * El Banco de piezas por prenda (la vista crece con muchas prendas: una tarjeta por prenda y
 * el detalle aparte). Consultas fijas.
 * @returns [{ idFicha, prenda, imagen, piezas, desde, telas: [{ tela, piezas }],
 *             colores: [{ color, hex, piezas }], filas: [{ id, pieza, talla, cantidad, tela, color, hex, rollo, lote, corte, desde }] }]
 */
export async function inventarioBancoPiezas() {
    const filas = await db.query(`
        SELECT b.idPiezaBanco, b.idFicha, b.nombrePieza, b.talla, b.cantidad, b.createdAt,
               m.nombre tela, f.referencia prenda, a.valor color, a.codigo1 hex,
               ir.codigoRollo rollo, COALESCE(ir.lote, ir.codigoRollo) lote, c.numeroCorte corte
        FROM BANCO_PIEZAS b
        JOIN MATERIAL m ON m.idMaterial = b.idMaterial
        JOIN FICHAS_CONFECCION f ON f.idFicha = b.idFicha
        LEFT JOIN ATRIBUTOS a ON a.idAtributo = b.idAtributoColor
        JOIN INSUMOS_ROLLOS ir ON ir.idRollo = b.idRollo
        JOIN ORDENES_CORTE c ON c.idOrdenCorte = b.idOrdenCorte
        WHERE b.cantidad > 0
        ORDER BY f.referencia, a.valor, m.nombre, b.nombrePieza, b.talla, b.createdAt`, { type: QueryTypes.SELECT });
    const prendas = new Map();
    const sumar = (mapa, clave, base, n) => {
        const x = mapa.get(clave) || mapa.set(clave, { ...base, piezas: 0 }).get(clave);
        x.piezas += n;
    };
    for (const x of filas) {
        const p = prendas.get(x.idFicha) || prendas.set(x.idFicha, {
            idFicha: x.idFicha, prenda: x.prenda, imagen: `/admin/procesos/fichas-confeccion/${x.idFicha}/imagen`,
            piezas: 0, desde: x.createdAt, telas: new Map(), colores: new Map(), filas: []
        }).get(x.idFicha);
        const n = Number(x.cantidad);
        p.piezas += n;
        if (new Date(x.createdAt) < new Date(p.desde)) p.desde = x.createdAt;
        sumar(p.telas, x.tela, { tela: x.tela }, n);
        sumar(p.colores, `${x.color}|${x.hex}`, { color: x.color || 'Sin color', hex: x.hex || null }, n);
        p.filas.push({
            id: x.idPiezaBanco, pieza: nombreBase(x.nombrePieza), talla: etiquetaTalla(x.talla), cantidad: n,
            tela: x.tela, color: x.color || 'Sin color', hex: x.hex || null, rollo: x.rollo, lote: x.lote, corte: x.corte, desde: x.createdAt
        });
    }
    const mayor = (a, b) => b.piezas - a.piezas;
    return [...prendas.values()]
        .map(p => ({ ...p, telas: [...p.telas.values()].sort(mayor), colores: [...p.colores.values()].sort(mayor) }))
        .sort((a, b) => b.piezas - a.piezas || a.prenda.localeCompare(b.prenda, 'es'));
}
