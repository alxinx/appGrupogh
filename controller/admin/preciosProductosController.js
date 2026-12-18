// Precios de productos: edición masiva e historial de precios.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { randomUUID } from 'crypto';
import db from '../../config/bd.js';
import { Productos, Familia, ProductosCambiosPrecio } from '../../models/index.js';
import { montoNoNegativo } from '../../helpers/helpers.js';
import { Op, fn, col } from 'sequelize';
import { tituloLista } from '../../helpers/textoLista.js';
import { condicionesListadoProductos } from '../../helpers/listadoProductos.js';

// ── EDITAR PRECIOS MASIVAMENTE ───────────────────────────────────────────────
// Ventana del listado de inventario (src/js/preciosMasivos.js): los tres precios de venta
// para un bloque de familias o de productos. Un precio que llega vacío no se toca.

// Tope de productos por operación: una edición que abarca más es casi seguro un error de
// selección, y así la transacción nunca bloquea media tabla.
const MAX_PRODUCTOS_PRECIOS_MASIVOS = 3000;

// GET /admin/json/precios-masivos/familias — familias con cuántos productos tienen y el rango
// de su precio al público, para elegir sabiendo qué se va a tocar.
const familiasPreciosMasivos = async (req, res) => {
    try {
        const filas = await Productos.findAll({
            where: { idFamilia: { [Op.ne]: null } },
            attributes: [
                'idFamilia',
                [fn('COUNT', col('idProducto')), 'productos'],
                [fn('MIN', col('precioVentaPublicoFinal')), 'minPublico'],
                [fn('MAX', col('precioVentaPublicoFinal')), 'maxPublico']
            ],
            include: [{ model: Familia, as: 'familia', attributes: ['nombreFamilia'] }],
            group: ['idFamilia', 'familia.idFamilia', 'familia.nombreFamilia'],
            order: [[col('familia.nombreFamilia'), 'ASC'], ['idFamilia', 'ASC']],
            raw: true, nest: true
        });
        return res.json({
            success: true,
            familias: filas.map(f => ({
                idFamilia:  f.idFamilia,
                nombre:     tituloLista(f.familia?.nombreFamilia || ''),
                productos:  parseInt(f.productos) || 0,
                minPublico: parseFloat(f.minPublico) || 0,
                maxPublico: parseFloat(f.maxPublico) || 0
            }))
        });
    } catch (error) {
        console.error('familiasPreciosMasivos:', error);
        return res.status(500).json({ success: false, mensaje: 'No se pudieron cargar las familias.' });
    }
};

// GET /admin/json/precios-masivos/productos?busqueda=&campo=publico&desde=&hasta=&todos=1
// Buscador del modo "Por productos": el mismo texto del listado (nombre, SKU, EAN) más un
// rango sobre uno de los tres precios. Sin `todos` devuelve los primeros 50 para mostrar;
// con `todos`, todos los que coinciden (hasta el tope de una operación) para "Agregar los N".
const COLUMNA_PRECIO = {
    publico:   'precioVentaPublicoFinal',
    mayorista: 'precioVentaMayorista',
    surtido:   'precioVentaMayoristaSurtido'
};

const productosPreciosMasivos = async (req, res) => {
    const fallo = (mensaje) => res.status(400).json({ success: false, mensaje });
    const busqueda = String(req.query.busqueda || '').trim();
    const columna = COLUMNA_PRECIO[req.query.campo] || COLUMNA_PRECIO.publico;
    const leer = (v) => (v === undefined || String(v).trim() === '' ? undefined : montoNoNegativo(v));
    const desde = leer(req.query.desde), hasta = leer(req.query.hasta);
    if (desde === null || hasta === null) return fallo('El rango de precio no es válido.');
    if (desde !== undefined && hasta !== undefined && desde > hasta) return fallo('El “desde” no puede ser mayor que el “hasta”.');
    const conRango = desde !== undefined || hasta !== undefined;
    if (busqueda.length < 2 && !conRango) return fallo('Escribe al menos 2 letras o pon un rango de precio.');

    const where = condicionesListadoProductos({ busqueda });
    if (conRango) {
        where[columna] = {
            ...(desde !== undefined && { [Op.gte]: desde }),
            ...(hasta !== undefined && { [Op.lte]: hasta })
        };
    }
    const todos = req.query.todos === '1';
    try {
        const total = await Productos.count({ where });
        if (todos && total > MAX_PRODUCTOS_PRECIOS_MASIVOS) {
            return fallo(`Son ${total.toLocaleString('es-CO')} productos: el máximo por operación es ${MAX_PRODUCTOS_PRECIOS_MASIVOS.toLocaleString('es-CO')}. Acota el rango o la búsqueda.`);
        }
        const filas = await Productos.findAll({
            where,
            attributes: ['idProducto', 'nombreProducto', 'sku', 'precioVentaPublicoFinal', 'precioVentaMayorista', 'precioVentaMayoristaSurtido'],
            // Ordenados por el precio que se está filtrando: así se lee el rango de un vistazo.
            order: [[columna, 'ASC'], ['nombreProducto', 'ASC'], ['idProducto', 'ASC']],
            limit: todos ? MAX_PRODUCTOS_PRECIOS_MASIVOS : 50,
            raw: true
        });
        return res.json({
            success: true,
            total,
            productos: filas.map(p => ({
                idProducto: p.idProducto,
                nombre:     tituloLista(p.nombreProducto || ''),
                sku:        p.sku,
                publico:    parseFloat(p.precioVentaPublicoFinal) || 0,
                mayorista:  parseFloat(p.precioVentaMayorista) || 0,
                surtido:    parseFloat(p.precioVentaMayoristaSurtido) || 0
            }))
        });
    } catch (error) {
        console.error('productosPreciosMasivos:', error);
        return res.status(500).json({ success: false, mensaje: 'No se pudo hacer la búsqueda.' });
    }
};

// POST /admin/inventario/precios-masivos
// Antes de llegar acá ya pasaron: pInv('EDIT') (la sesión puede editar productos),
// verificarCodigoEmpleadoAdmin (el código es de quien tiene la sesión, con bloqueo por
// intentos) y verificarPermisoEmpleado(… 'EDIT') (ESE empleado puede editar productos).
const editarPreciosMasivos = async (req, res) => {
    const b = req.body ?? {};
    const fallo = (mensaje) => res.status(400).json({ success: false, mensaje });

    const alcance = b.alcance === 'familias' ? 'familias' : b.alcance === 'productos' ? 'productos' : null;
    if (!alcance) return fallo('Elige si el cambio va por familias o por productos.');

    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(v => String(v).trim()).filter(Boolean))];
    if (!ids.length) return fallo(alcance === 'familias' ? 'Elige al menos una familia.' : 'Elige al menos un producto.');
    if (ids.length > 500) return fallo('Son demasiados elementos en una sola operación.');

    // Mismas reglas que saveProduct (CLAUDE.md §11): público y mayorista mayores a $0,
    // mayorista surtido no negativo. Vacío = no se cambia; montoNoNegativo rechaza negativos
    // y basura (nunca limpiarPrecio directo, §6).
    const leer = (v) => (v === undefined || v === null || String(v).trim() === '' ? undefined : montoNoNegativo(v));
    const publico = leer(b.precios?.publico), mayorista = leer(b.precios?.mayorista), surtido = leer(b.precios?.surtido);
    if (publico === null || (publico !== undefined && publico <= 0)) return fallo('El precio al público debe ser mayor a $0.');
    if (mayorista === null || (mayorista !== undefined && mayorista <= 0)) return fallo('El precio mayorista debe ser mayor a $0.');
    if (surtido === null) return fallo('El precio mayorista surtido no puede ser negativo.');
    if (publico === undefined && mayorista === undefined && surtido === undefined) return fallo('Escribe al menos un precio nuevo.');

    const nuevos = {
        ...(publico   !== undefined && { precioVentaPublicoFinal: publico }),
        ...(mayorista !== undefined && { precioVentaMayorista: mayorista }),
        ...(surtido   !== undefined && { precioVentaMayoristaSurtido: surtido })
    };
    const whereProductos = alcance === 'familias' ? { idFamilia: { [Op.in]: ids } } : { idProducto: { [Op.in]: ids } };
    const emp = req.empleadoVerificado;
    const lote = randomUUID();

    const t = await db.transaction();
    try {
        // FOR UPDATE: el "antes" de la bitácora es el precio que de verdad se reemplaza, aunque
        // otra persona esté guardando uno de estos productos en el mismo momento.
        const productos = await Productos.findAll({
            where: whereProductos,
            attributes: ['idProducto', 'precioVentaPublicoFinal', 'precioVentaMayorista', 'precioVentaMayoristaSurtido'],
            transaction: t,
            lock: t.LOCK.UPDATE
        });
        if (!productos.length) { await t.rollback(); return fallo('No hay productos en lo que elegiste.'); }
        if (productos.length > MAX_PRODUCTOS_PRECIOS_MASIVOS) {
            await t.rollback();
            return fallo(`El cambio abarca ${productos.length.toLocaleString('es-CO')} productos: el máximo por operación es ${MAX_PRODUCTOS_PRECIOS_MASIVOS.toLocaleString('es-CO')}. Hazlo en partes.`);
        }

        const n = (v) => (v === null || v === undefined ? null : parseFloat(v));
        await ProductosCambiosPrecio.bulkCreate(productos.map(p => ({
            lote, alcance, idProducto: p.idProducto,
            publicoAntes:   n(p.precioVentaPublicoFinal),     publicoDespues:   nuevos.precioVentaPublicoFinal     ?? n(p.precioVentaPublicoFinal),
            mayoristaAntes: n(p.precioVentaMayorista),        mayoristaDespues: nuevos.precioVentaMayorista        ?? n(p.precioVentaMayorista),
            surtidoAntes:   n(p.precioVentaMayoristaSurtido), surtidoDespues:   nuevos.precioVentaMayoristaSurtido ?? n(p.precioVentaMayoristaSurtido),
            idEmpleado: emp.idEmpleado, nombreEmpleado: emp.nombre, codigoEmpleado: emp.codigoEmpleado,
            idUsuario: req.usuario?.idUsuario ?? null
        })), { transaction: t });

        const [actualizados] = await Productos.update(nuevos, {
            where: { idProducto: { [Op.in]: productos.map(p => p.idProducto) } },
            transaction: t
        });
        await t.commit();

        return res.json({
            success: true,
            actualizados: productos.length,
            cambiaron: actualizados,
            lote,
            mensaje: `Precios actualizados en ${productos.length.toLocaleString('es-CO')} producto${productos.length === 1 ? '' : 's'}.`
        });
    } catch (error) {
        if (!t.finished) await t.rollback().catch(() => {});
        console.error('editarPreciosMasivos:', error);
        return res.status(500).json({ success: false, mensaje: 'No se pudieron actualizar los precios.' });
    }
};

// GET /admin/api/inventario/:idProducto/historial-precios?cursor=<ISO>_<idCambio>
// Tarjeta "Historial de precios" de la ficha del producto: la bitácora de
// PRODUCTOS_CAMBIOS_PRECIO, de la más nueva a la más vieja, de a 15 y con cursor (crece sin
// límite con el tiempo: CLAUDE.md §8). No devuelve el código del empleado: es una
// credencial y esta tarjeta la ve cualquiera con lectura de inventario.
const TANDA_HISTORIAL_PRECIOS = 15;

const historialPreciosProducto = async (req, res) => {
    const { idProducto } = req.params;
    try {
        const where = { idProducto };
        const [fechaCursor, idCursor] = String(req.query.cursor || '').split('_');
        if (fechaCursor && idCursor && !Number.isNaN(Date.parse(fechaCursor))) {
            const f = new Date(fechaCursor);
            where[Op.or] = [
                { createdAt: { [Op.lt]: f } },
                { createdAt: f, idCambio: { [Op.lt]: idCursor } }
            ];
        }
        const [filas, total] = await Promise.all([
            ProductosCambiosPrecio.findAll({
                where,
                attributes: { exclude: ['codigoEmpleado', 'idUsuario', 'idEmpleado'] },
                order: [['createdAt', 'DESC'], ['idCambio', 'DESC']],   // orden total para el cursor
                limit: TANDA_HISTORIAL_PRECIOS + 1,
                raw: true
            }),
            req.query.cursor ? null : ProductosCambiosPrecio.count({ where: { idProducto } })
        ]);
        const hayMas = filas.length > TANDA_HISTORIAL_PRECIOS;
        const pagina = filas.slice(0, TANDA_HISTORIAL_PRECIOS);
        const ultimo = pagina[pagina.length - 1];
        const n = (v) => (v === null ? null : parseFloat(v));
        return res.json({
            success: true,
            ...(total !== null && { total }),
            cambios: pagina.map(c => ({
                fecha:     c.createdAt,
                alcance:   c.alcance,
                empleado:  tituloLista(c.nombreEmpleado),
                publico:   { antes: n(c.publicoAntes),   despues: n(c.publicoDespues) },
                mayorista: { antes: n(c.mayoristaAntes), despues: n(c.mayoristaDespues) },
                surtido:   { antes: n(c.surtidoAntes),   despues: n(c.surtidoDespues) }
            })),
            cursor: hayMas ? `${new Date(ultimo.createdAt).toISOString()}_${ultimo.idCambio}` : null
        });
    } catch (error) {
        console.error('historialPreciosProducto:', error);
        return res.status(500).json({ success: false, mensaje: 'No se pudo cargar el historial de precios.' });
    }
};

export {
    familiasPreciosMasivos,
    productosPreciosMasivos,
    editarPreciosMasivos,
    historialPreciosProducto
};
