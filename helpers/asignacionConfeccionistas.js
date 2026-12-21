import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { listarConfeccionistas } from './confeccionistas.js';
import { errorPublico, montoPositivo } from './helpers.js';
import { CATEGORIA_CONFECCIONISTA } from './proveedores.js';
import { OrdenProduccionTaller, OrdenProduccionTallerCantidad } from '../models/index.js';

export const PUNTOS_POR_TRABAJO_ACTIVO = 2;
export const BONO_POR_ADELANTO_PENDIENTE = 1;
const MAX_TALLERES_POR_ORDEN = 20;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const claveCelda = (idColor, talla) => `${Number(idColor)}:${String(talla)}`;

// Punto de conexión para el módulo de adelantos: los valores positivos representan dinero
// que el taller debe devolver a GH. El módulo financiero aún no existe.
export async function adelantosPendientesConfeccionistas(ids) { // eslint-disable-line no-unused-vars
    return new Map();
}

export function ordenarRecomendacionesConfeccionistas(confeccionistas, adelantos = new Map(), trabajosDeOrden = new Map()) {
    return confeccionistas.map((c) => {
        const trabajosActivos = Number(c.enCurso || 0) + Number(trabajosDeOrden.get(c.idProveedor) || 0);
        const saldoPendiente = Number(adelantos.get(c.idProveedor) || 0);
        const puntajeBase = c.calificacion?.puntaje == null ? 0 : Number(c.calificacion.puntaje);
        const puntajeOrden = puntajeBase - (PUNTOS_POR_TRABAJO_ACTIVO * trabajosActivos)
            + (saldoPendiente > 0 ? BONO_POR_ADELANTO_PENDIENTE : 0);
        return {
            ...c,
            trabajosActivos,
            saldoPendiente,
            puntajeOrden,
            puntajeVisible: c.calificacion ? puntajeOrden : null
        };
    }).sort((a, b) =>
        Number(Boolean(b.calificacion)) - Number(Boolean(a.calificacion))
        || b.puntajeOrden - a.puntajeOrden
        || a.nombre.localeCompare(b.nombre, 'es')
    );
}

export async function recomendacionesConfeccionistas() {
    const confeccionistas = await listarConfeccionistas();
    if (!confeccionistas.length) return [];
    const ids = confeccionistas.map(c => c.idProveedor);
    const [filasTrabajos, adelantos] = await Promise.all([
        db.query(`
            SELECT t.idProveedor, COUNT(DISTINCT t.idOrdenProduccion) AS trabajos
            FROM ORDENES_PRODUCCION_TALLERES t
            JOIN ORDENES_PRODUCCION o ON o.idOrdenProduccion = t.idOrdenProduccion
            WHERE t.idProveedor IN (:ids) AND o.estado IN ('borrador', 'en_curso')
            GROUP BY t.idProveedor`,
        { replacements: { ids }, type: QueryTypes.SELECT }),
        adelantosPendientesConfeccionistas(ids)
    ]);
    const trabajos = new Map(filasTrabajos.map(f => [f.idProveedor, Number(f.trabajos) || 0]));
    return ordenarRecomendacionesConfeccionistas(confeccionistas, adelantos, trabajos);
}

/**
 * Lo que queda por asignar de cada color y talla de la orden (puro): lo de la orden menos lo que
 * ya tienen los talleres. La asignación es por partes (decidido con el dueño el 2026-12-20):
 * hoy unos talleres, mañana otros, nunca más de lo que hay.
 */
export function celdasDisponibles(cantidadesOrden, asignadas = []) {
    const celdas = new Map((cantidadesOrden || []).map(c => [claveCelda(c.idAtributoColor, c.talla), {
        idAtributoColor: Number(c.idAtributoColor), talla: String(c.talla), cantidad: Number(c.cantidad), asignada: 0, disponible: Number(c.cantidad)
    }]));
    for (const a of asignadas) {
        const celda = celdas.get(claveCelda(a.idAtributoColor, a.talla));
        if (!celda) continue;
        celda.asignada += Number(a.cantidad);
        celda.disponible = Math.max(0, celda.cantidad - celda.asignada);
    }
    return celdas;
}

/**
 * Valida una asignación (puro). Cada taller: un valor por prenda mayor a $0 y alguna prenda;
 * la suma de todos los talleres de cada color y talla no pasa de lo disponible. Un taller que
 * ya está en la orden suma prendas con el valor que ya tenía (`valoresPrevios`: id → valor).
 * Devuelve { talleres: [{ idProveedor, valorPrenda, cantidades }] } o { error }.
 */
export function validarAsignacionConfeccionistas(talleresEntrada, celdas, valoresPrevios = new Map()) {
    if (!Array.isArray(talleresEntrada) || !talleresEntrada.length || talleresEntrada.length > MAX_TALLERES_POR_ORDEN) {
        return { error: `Selecciona entre 1 y ${MAX_TALLERES_POR_ORDEN} confeccionistas.` };
    }
    const vistos = new Set();
    const usado = new Map();
    const talleres = [];
    for (const entrada of talleresEntrada) {
        const idProveedor = String(entrada?.idProveedor ?? '');
        if (!UUID.test(idProveedor) || vistos.has(idProveedor)) return { error: 'La selección de confeccionistas no es válida o está repetida.' };
        vistos.add(idProveedor);
        const valorPrenda = montoPositivo(entrada.valorPrenda);
        if (valorPrenda == null) return { error: 'Escribe cuánto se le paga por prenda a cada confeccionista.' };
        const previo = valoresPrevios.get(idProveedor);
        if (previo != null && Number(previo) !== valorPrenda) {
            return { error: 'Un confeccionista que ya tiene prendas de esta orden sigue con el mismo valor por prenda.' };
        }
        if (!Array.isArray(entrada.cantidades)) return { error: 'Falta cuántas prendas lleva un confeccionista.' };
        const filas = new Set();
        const cantidades = [];
        for (const fila of entrada.cantidades) {
            const clave = claveCelda(fila?.idAtributoColor, fila?.talla);
            const cantidad = Number(fila?.cantidad);
            if (!celdas.has(clave) || filas.has(clave) || !Number.isSafeInteger(cantidad) || cantidad < 0) {
                return { error: 'La asignación trae un color, una talla o una cantidad que no es válida.' };
            }
            filas.add(clave);
            if (!cantidad) continue;
            usado.set(clave, (usado.get(clave) || 0) + cantidad);
            cantidades.push({ idAtributoColor: Number(fila.idAtributoColor), talla: String(fila.talla), cantidad });
        }
        if (!cantidades.length) return { error: 'Cada confeccionista elegido tiene que llevarse alguna prenda.' };
        talleres.push({ idProveedor, valorPrenda, cantidades });
    }
    for (const [clave, n] of usado) {
        const celda = celdas.get(clave);
        if (n > celda.disponible) {
            return { error: `Te pasaste en talla ${celda.talla}: quedan ${celda.disponible} por asignar y repartiste ${n}.` };
        }
    }
    return { talleres };
}

// ── Datos y guardado de la asignación (tarjeta "Confeccionistas" de la orden) ──────────────
// Consultas fijas: ninguna crece con la cantidad de talleres (CLAUDE.md §7).

const ESTADOS_ABIERTOS = ['borrador', 'en_curso'];

async function leerOrden(idOrdenProduccion, { transaction, lock = false } = {}) {
    const [orden] = await db.query(`
        SELECT o.idOrdenProduccion, o.numeroProduccion, o.estado, o.referencia, f.precioConfeccion
        FROM ORDENES_PRODUCCION o LEFT JOIN FICHAS_CONFECCION f ON f.idFicha = o.idFicha
        WHERE o.idOrdenProduccion = :id AND o.deletedAt IS NULL ${lock ? 'FOR UPDATE' : ''}`,
    { replacements: { id: idOrdenProduccion }, type: QueryTypes.SELECT, transaction });
    if (!orden) return null;
    const [cantidades, asignadas] = await Promise.all([
        db.query(`SELECT c.idAtributoColor, c.talla, c.cantidad, a.valor color, a.codigo1 hex
            FROM ORDENES_PRODUCCION_CANTIDADES c LEFT JOIN ATRIBUTOS a ON a.idAtributo = c.idAtributoColor
            WHERE c.idOrdenProduccion = :id ORDER BY c.idDetalle`, { replacements: { id: idOrdenProduccion }, type: QueryTypes.SELECT, transaction }),
        db.query(`SELECT t.idDetalle idTaller, t.idProveedor, t.valorPrenda, t.orden, p.razonSocial, tc.idAtributoColor, tc.talla, tc.cantidad
            FROM ORDENES_PRODUCCION_TALLERES t
            JOIN PROVEDORES p ON p.idProveedor = t.idProveedor
            LEFT JOIN ORDENES_PRODUCCION_TALLERES_CANTIDADES tc ON tc.idTaller = t.idDetalle
            WHERE t.idOrdenProduccion = :id ORDER BY t.orden, tc.idDetalle`, { replacements: { id: idOrdenProduccion }, type: QueryTypes.SELECT, transaction })
    ]);
    return { orden, cantidades, asignadas };
}

/** Todo lo que necesita la tarjeta y su ventana. null si la orden no existe. */
export async function datosAsignacionOrden(idOrdenProduccion) {
    const leido = await leerOrden(idOrdenProduccion);
    if (!leido) return null;
    const { orden, cantidades, asignadas } = leido;
    const abierta = ESTADOS_ABIERTOS.includes(orden.estado);
    const celdas = celdasDisponibles(cantidades, asignadas.filter(a => a.cantidad != null));
    const nombres = new Map(cantidades.map(c => [claveCelda(c.idAtributoColor, c.talla), { color: c.color || '—', hex: c.hex || null }]));

    const asignados = [];
    for (const a of asignadas) {
        let t = asignados.find(x => x.idProveedor === a.idProveedor);
        if (!t) asignados.push(t = { idProveedor: a.idProveedor, nombre: a.razonSocial, valorPrenda: a.valorPrenda == null ? null : Number(a.valorPrenda), prendas: 0, cantidades: [] });
        if (a.cantidad == null) continue;
        t.prendas += Number(a.cantidad);
        t.cantidades.push({ ...nombres.get(claveCelda(a.idAtributoColor, a.talla)), talla: a.talla, cantidad: Number(a.cantidad) });
    }

    const candidatos = abierta ? (await recomendacionesConfeccionistas()).map(c => ({
        idProveedor: c.idProveedor, nombre: c.nombre, ciudad: c.ciudad || '', departamento: c.departamento || '', direccion: c.direccion || '',
        calificacion: c.calificacion ? { puntaje: Number(c.calificacion.puntaje), texto: c.calificacion.texto } : null,
        trabajosActivos: c.trabajosActivos, latitud: c.latitud ?? null, longitud: c.longitud ?? null, aproximada: !!c.coordenadasAproximadas
    })) : [];

    return {
        orden: { numero: orden.numeroProduccion, referencia: orden.referencia, estado: orden.estado, abierta, valorFicha: orden.precioConfeccion == null ? null : Number(orden.precioConfeccion) },
        celdas: [...celdas.entries()].map(([clave, c]) => ({ ...c, ...nombres.get(clave) })),
        asignados,
        candidatos
    };
}

/**
 * Guarda una asignación: en una transacción con la orden bloqueada, revalida contra lo que
 * queda disponible en ese momento (otro operador pudo asignar mientras tanto) y que cada
 * proveedor siga activo y confeccionista. Un taller que ya estaba suma prendas a sus filas.
 */
export async function asignarConfeccionistasOrden(idOrdenProduccion, entrada) {
    return db.transaction(async (transaction) => {
        const leido = await leerOrden(idOrdenProduccion, { transaction, lock: true });
        if (!leido) throw errorPublico('Esa orden no existe.', 404);
        if (!ESTADOS_ABIERTOS.includes(leido.orden.estado)) throw errorPublico('Solo se asignan confeccionistas a una orden abierta.', 409);

        const celdas = celdasDisponibles(leido.cantidades, leido.asignadas.filter(a => a.cantidad != null));
        const previos = new Map();
        for (const a of leido.asignadas) if (!previos.has(a.idProveedor)) previos.set(a.idProveedor, a);
        const valoresPrevios = new Map([...previos].filter(([, a]) => a.valorPrenda != null).map(([id, a]) => [id, Number(a.valorPrenda)]));
        const asignacion = validarAsignacionConfeccionistas(entrada, celdas, valoresPrevios);
        if (asignacion.error) throw errorPublico(asignacion.error, 422);

        const ids = asignacion.talleres.map(t => t.idProveedor);
        const [{ n }] = await db.query(`SELECT COUNT(DISTINCT p.idProveedor) n FROM PROVEDORES p
            JOIN PROVEDOR_CATEGORIAS pc ON pc.idProveedor = p.idProveedor
            JOIN CATEGORIAS_DE_PROVEDORES c ON c.idCategoria = pc.idCategoria AND c.nombre = :categoria
            WHERE p.idProveedor IN (:ids) AND p.estado = 1`, { replacements: { ids, categoria: CATEGORIA_CONFECCIONISTA }, type: QueryTypes.SELECT, transaction });
        if (Number(n) !== ids.length) throw errorPublico('Algún confeccionista ya no está activo. Recarga la ventana.', 409);

        let siguiente = Math.max(0, ...leido.asignadas.map(a => Number(a.orden))) + 1;
        for (const t of asignacion.talleres) {
            const previo = previos.get(t.idProveedor);
            const idTaller = previo
                ? previo.idTaller
                : (await OrdenProduccionTaller.create({ idOrdenProduccion, idProveedor: t.idProveedor, orden: siguiente++, valorPrenda: t.valorPrenda }, { transaction })).idDetalle;
            if (previo && previo.valorPrenda == null) {
                await OrdenProduccionTaller.update({ valorPrenda: t.valorPrenda }, { where: { idDetalle: idTaller }, transaction });
            }
            for (const c of t.cantidades) {
                const [hecho] = await db.query(`UPDATE ORDENES_PRODUCCION_TALLERES_CANTIDADES SET cantidad = cantidad + :cantidad, updatedAt = NOW()
                    WHERE idTaller = :idTaller AND idAtributoColor = :color AND talla = :talla`,
                { replacements: { cantidad: c.cantidad, idTaller, color: c.idAtributoColor, talla: c.talla }, transaction });
                if (!hecho?.affectedRows) await OrdenProduccionTallerCantidad.create({ idTaller, ...c }, { transaction });
            }
        }
        return { talleres: asignacion.talleres.length, prendas: asignacion.talleres.reduce((s, t) => s + t.cantidades.reduce((x, c) => x + c.cantidad, 0), 0) };
    });
}
