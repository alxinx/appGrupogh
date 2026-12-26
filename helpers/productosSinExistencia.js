import { Op, QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { PedidosWeb, DetallesPedidoWeb, Productos, ProductoSinExistencia, ProductoEstado } from '../models/index.js';
import { wherePorAtender } from './pedidosWeb.js';
import { revalidarTienda } from './revalidarTienda.js';

// Suspende los productos que llevan MESES_SIN_EXISTENCIA en cero y reactiva los que el sistema
// suspendió cuando les vuelve a entrar mercancía (decidido con el dueño el 2026-12-25).
//   · Uno que NUNCA tuvo existencia no se suspende: puede no haberse fabricado todavía.
//   · Lo que apagó una persona no lo prende el sistema.
//   · Si una persona reactiva uno suspendido, sus tres meses empiezan de nuevo.

export const MESES_SIN_EXISTENCIA = 3;

// Suspender hay que pedirlo: sin la variable, la revisión solo lleva la cuenta del tiempo.
export const suspensionActiva = () => process.env.SUSPENDER_SIN_EXISTENCIA === 'true';

// Un pack cuenta mientras el bulto exista: en una tienda (fila de STOCKS), empacado en
// dosificación sin despachar (ahí no tiene fila de STOCKS) o en camino.
const TRASLADO_VIVO = "('PENDIENTE', 'EN_TRANSITO', 'EN_CONTROVERSIA')";
// Las dos listas van dentro de una tabla derivada (`FROM (…) x`): MySQL la arma una sola vez.
// Como subconsulta directa repetía la unión por cada producto y tardaba más de 20 segundos.
const CON_EXISTENCIA = `SELECT idProducto FROM (
    SELECT idProducto FROM STOCKS WHERE cantidadExistente > 0 AND idProducto IS NOT NULL
    UNION
    SELECT dp.idProducto FROM DETALLES_PACK dp JOIN STOCKS s ON s.idPack = dp.idPack WHERE s.cantidadExistente > 0
    UNION
    SELECT dp.idProducto FROM DETALLES_PACK dp JOIN PACKS k ON k.idPack = dp.idPack WHERE k.estado IN ('EMPACADO', 'SEPARADO')
    UNION
    SELECT dt.idProducto FROM DETALLE_TRASLADOS dt JOIN TRASLADOS t ON t.idTraslado = dt.idTraslado
        WHERE t.estado IN ${TRASLADO_VIVO} AND dt.idProducto IS NOT NULL
    UNION
    SELECT dp.idProducto FROM DETALLE_TRASLADOS dt JOIN TRASLADOS t ON t.idTraslado = dt.idTraslado
        JOIN DETALLES_PACK dp ON dp.idPack = dt.idPack WHERE t.estado IN ${TRASLADO_VIVO}) con_existencia`;

const TUVO_EXISTENCIA = `SELECT idProducto FROM (
    SELECT idProducto FROM STOCKS WHERE idProducto IS NOT NULL
    UNION SELECT idProducto FROM DETALLES_PACK
    UNION SELECT idProducto FROM DETALLES_FACTURA) tuvo_existencia`;

/** Ids con un pedido web que alguien todavía tiene que atender o despachar. */
async function productosEnPedidosAbiertos(transaction) {
    const pedidos = await PedidosWeb.findAll({
        where: { [Op.or]: [wherePorAtender(), { estado: 'trasladado' }] },
        attributes: ['idPedido'], raw: true, transaction
    });
    if (!pedidos.length) return new Set();
    const lineas = await DetallesPedidoWeb.findAll({
        where: { idPedido: pedidos.map(p => p.idPedido) },
        attributes: ['idProducto'], raw: true, transaction
    });
    return new Set(lineas.map(l => l.idProducto));
}

/** Cambia `activo` y deja la constancia. `silent`: updatedAt no se toca, porque la web lo usa para "Novedades". */
async function cambiarEstado(productos, { accion, motivo, transaction }) {
    if (!productos.length) return;
    await Productos.update({ activo: accion === 'reactivado' },
        { where: { idProducto: productos.map(p => p.idProducto) }, silent: true, transaction });
    await ProductoEstado.bulkCreate(productos.map(p => ({
        idProducto: p.idProducto, nombreProducto: p.nombreProducto, sku: p.sku,
        accion, motivo, sinExistenciaDesde: p.desde
    })), { transaction });
}

/**
 * Una revisión completa, en una transacción. Con `simular` calcula todo y no guarda nada.
 * @returns {{ enCero: number, nuncaTuvieron: number, conPedido: Array, porSuspender: Array, suspendidos: Array, reactivados: Array }}
 */
export async function revisarProductosSinExistencia({ suspender = suspensionActiva(), simular = false, ahora = new Date() } = {}) {
    const t = await db.transaction();
    let resultado;
    try {
        const consultar = (sql, replacements = {}) => db.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
        const ejecutar = (sql, replacements = {}) => db.query(sql, { replacements, transaction: t });
        const COLUMNAS = 'p.idProducto, p.nombreProducto, p.sku, p.slug, p.web, c.desde';

        // 1. El reloj no corre para lo que una persona apagó o volvió a prender.
        await ejecutar(`DELETE c FROM PRODUCTOS_SIN_EXISTENCIA c JOIN PRODUCTOS p ON p.idProducto = c.idProducto
                        WHERE (p.activo = 1) = (c.suspendidoEn IS NOT NULL)`);

        // 2. Volvió a haber mercancía: se reactiva lo que suspendió el sistema.
        const reactivados = await consultar(`SELECT ${COLUMNAS} FROM PRODUCTOS_SIN_EXISTENCIA c JOIN PRODUCTOS p ON p.idProducto = c.idProducto
                        WHERE c.suspendidoEn IS NOT NULL AND c.idProducto IN (${CON_EXISTENCIA})`);
        await cambiarEstado(reactivados, { accion: 'reactivado', motivo: 'Volvió a tener existencia.', transaction: t });
        await ejecutar(`DELETE FROM PRODUCTOS_SIN_EXISTENCIA WHERE idProducto IN (${CON_EXISTENCIA})`);

        // 3. Empieza a contar para los que acaban de quedar en cero.
        await ejecutar(`INSERT IGNORE INTO PRODUCTOS_SIN_EXISTENCIA (idProducto, desde)
                        SELECT p.idProducto, :ahora FROM PRODUCTOS p
                        WHERE p.activo = 1 AND p.idProducto IN (${TUVO_EXISTENCIA}) AND p.idProducto NOT IN (${CON_EXISTENCIA})`, { ahora });

        // 4. Los que ya cumplieron el plazo.
        const vencidos = await consultar(`SELECT ${COLUMNAS} FROM PRODUCTOS_SIN_EXISTENCIA c JOIN PRODUCTOS p ON p.idProducto = c.idProducto
                        WHERE p.activo = 1 AND c.desde <= DATE_SUB(:ahora, INTERVAL :meses MONTH)
                        ORDER BY c.desde, p.nombreProducto, p.idProducto`, { ahora, meses: MESES_SIN_EXISTENCIA });
        const enPedido = vencidos.length ? await productosEnPedidosAbiertos(t) : new Set();
        const conPedido = vencidos.filter(p => enPedido.has(p.idProducto));
        const porSuspender = vencidos.filter(p => !enPedido.has(p.idProducto));

        if (suspender && porSuspender.length) {
            await cambiarEstado(porSuspender, {
                accion: 'suspendido', motivo: `${MESES_SIN_EXISTENCIA} meses sin existencia.`, transaction: t
            });
            await ProductoSinExistencia.update({ suspendidoEn: ahora },
                { where: { idProducto: porSuspender.map(p => p.idProducto) }, transaction: t });
        }

        const [{ enCero }] = await consultar('SELECT COUNT(*) enCero FROM PRODUCTOS_SIN_EXISTENCIA WHERE suspendidoEn IS NULL');
        const [{ nuncaTuvieron }] = await consultar(`SELECT COUNT(*) nuncaTuvieron FROM PRODUCTOS p
                        WHERE p.activo = 1 AND p.idProducto NOT IN (${TUVO_EXISTENCIA}) AND p.idProducto NOT IN (${CON_EXISTENCIA})`);

        resultado = { enCero, nuncaTuvieron, conPedido, porSuspender, suspendidos: suspender ? porSuspender : [], reactivados };
        if (simular) await t.rollback(); else await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        throw e;
    }

    // La tienda regenera las fichas que cambiaron. Después del commit; nunca lanza.
    if (!simular) {
        revalidarTienda('producto', ...[...resultado.suspendidos, ...resultado.reactivados].filter(p => p.web).map(p => p.slug));
    }
    return resultado;
}

/** La tarea periódica de index.js. Nunca lanza: un fallo se registra y se reintenta en la siguiente. */
export async function tareaProductosSinExistencia() {
    try {
        const { suspendidos, reactivados } = await revisarProductosSinExistencia();
        if (suspendidos.length || reactivados.length) {
            console.log(`[sin-existencia] ${suspendidos.length} producto(s) suspendido(s), ${reactivados.length} reactivado(s).`);
        }
    } catch (e) {
        console.error('[sin-existencia]', e.message);
    }
}
