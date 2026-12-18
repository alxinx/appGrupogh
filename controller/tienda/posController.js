// Punto de venta: buscar productos y packs, reservas, cliente y crédito, y facturar.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Pack, Productos, Stock, Imagenes, Empleados, Clientes, ClientesTributario, ClientesUbicacion, Atributos, VariacionesProducto, Entidades, FacturaClientes, DetallesFactura, DetallesImpuestosFacturaCliente, DetallesPagosFactura, RegimenFacturacion, CajaTienda, PedidosWeb, DetallesPedidoWeb } from '../../models/index.js';
import { Op, fn, col, literal } from 'sequelize';
import { sincronizarReservas, liberarReservas, demandaDeOtrosJson, ajustarPorStock, reconciliarPorVenta } from '../../helpers/reservasCarrito.js';
import db from '../../config/bd.js';
import { broadcast } from '../../helpers/sseManager.js';
import { resolverPagoWebParaFactura } from '../../helpers/pagoWeb.js';
import { resolverPacksParaVenta, buscarPacksVendibles } from '../../helpers/packsVenta.js';
import { ventasYPagosPeriodo, pagosATransBucket, creditoClienteResumen } from '../../helpers/abonosCredito.js';
import { round2 as _round2, miles } from '../../helpers/formatMoney.js';
import { EMPLEADO_AUTORIZA } from '../../helpers/empleados.js';
import { buscarCajaAbierta, liberarCuadreSiVencio } from '../../helpers/cajaTienda.js';

// POST /store/json/pos/reservas
// El POS avisa qué tiene cargado en "Tu Orden" para que web y otras tiendas lo sepan.
// No bloquea stock: la unidad es del primero que confirme la venta.
const sincronizarReservasPos = async (req, res) => {
    try {
        // El titular es el usuario del panel: dos vendedores en la misma tienda compiten
        // entre sí igual que con un cliente web.
        const referencia = String(req.usuario?.idUsuario || '');
        if (!referencia) return res.status(401).json({ success: false, mensaje: 'Sesión no válida.' });

        const items = Array.isArray(req.body?.items) ? req.body.items : [];

        // Si otra venta se llevó las unidades mientras el operador armaba la orden, se le
        // devuelve la corrección para que no intente facturar algo que ya no existe.
        const { items: ajustados, ajustes } = await ajustarPorStock(items);

        await sincronizarReservas({
            origen: 'pos',
            referencia,
            idPuntoDeVenta: req.idPuntoDeVenta || null,
            items: ajustados
        });

        const demanda = await demandaDeOtrosJson(ajustados.map(i => i.idProducto), { origen: 'pos', referencia }, { incluirTiendas: true });
        return res.json({ success: true, demanda, ajustes });
    } catch (e) {
        console.error('[pos] sincronizarReservasPos:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al registrar la orden.' });
    }
};

// Se llama al facturar o vaciar la orden: lo que ya se vendió o se descartó deja de competir.
const liberarReservasPos = async (req, res) => {
    try {
        const referencia = String(req.usuario?.idUsuario || '');
        if (referencia) await liberarReservas({ origen: 'pos', referencia });
        return res.json({ success: true });
    } catch (e) {
        console.error('[pos] liberarReservasPos:', e);
        return res.status(500).json({ success: false });
    }
};

// GET /store/json/pos/pack?codigo=D3E17-P001
//
// El cajero escanea la etiqueta del bulto. Devuelve lo que se va a facturar —las prendas
// y su precio mayorista vigente— para que el POS lo muestre antes de cobrar. La misma
// resolución que usa `procesarFactura`, así lo que se ve es lo que se cobra.
const buscarPackPos = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    // Búsqueda por prefijo: el cajero escribe los primeros dígitos de la etiqueta y ve los
    // bultos disponibles como tarjetas, igual que al buscar una prenda. Devuelve una lista.
    const termino = String(req.query.q || '').trim();
    if (termino) {
        try {
            const packs = await buscarPacksVendibles({ termino, idPuntoDeVenta: idPdv });
            return res.json({ success: true, packs });
        } catch (e) {
            console.error('buscarPackPos(q):', e);
            return res.status(500).json({ success: false, packs: [] });
        }
    }

    const codigo = String(req.query.codigo || '').trim();
    if (!codigo) return res.status(400).json({ success: false, mensaje: 'Falta el código del paquete.' });

    try {
        const [pack] = await resolverPacksParaVenta({ claves: [codigo], idPuntoDeVenta: idPdv });
        return res.json({ success: true, pack });
    } catch (e) {
        // El motivo le sirve al cajero: le dice si el bulto ya se vendió, si se desempacó
        // o si está en otra tienda.
        if (e.publico) return res.status(404).json({ success: false, mensaje: e.message });
        console.error('buscarPackPos:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al buscar el paquete.' });
    }
};

const buscarPosProducto = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const q = (req.query.q || '').trim();
    if (!q) return res.json({ success: true, productos: [], hayMas: false });

    // El catálogo pagina de a 8 (lo que cabe en la grilla del POS sin scroll). El `offset`
    // lo manda la propia grilla al pedir más; se sanea acá porque llega por querystring.
    const PAGINA = 8;
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    try {
        const term = `%${q}%`;

        // El stock se calcula EN LA CONSULTA, no después en JS, porque de todos los
        // productos que coinciden solo se muestran 8: buscar "body" traía decenas de
        // referencias y el LIMIT las cortaba antes de mirar existencias, así que la grilla
        // se llenaba de agotados mientras los que sí había en la tienda quedaban afuera.
        // Ordenar en la base es lo único que garantiza que esos 8 sean los 8 correctos.
        // Las filas de pack (idProducto NULL) no cuentan: sus unidades no están sueltas.
        const sqlStockPdv = `(
            SELECT COALESCE(SUM(sl.cantidadExistente), 0)
            FROM STOCKS sl
            WHERE sl.idProducto = PRODUCTOS.idProducto
              AND sl.idPuntoVenta = :idPdv
              AND sl.cantidadExistente > 0
        )`;
        // Solo puntos de venta: bodega y tránsito no son mercancía que otra tienda pueda
        // vender, y ofrecerlas como "hay en otra tienda" mandaría a pedir un traslado
        // imposible.
        const sqlStockOtras = `(
            SELECT COALESCE(SUM(so.cantidadExistente), 0)
            FROM STOCKS so
            INNER JOIN PUNTO_DE_VENTA pv
                    ON pv.idPuntoDeVenta = so.idPuntoVenta
                   AND pv.tipo = 'Punto de venta'
            WHERE so.idProducto = PRODUCTOS.idProducto
              AND so.idPuntoVenta <> :idPdv
              AND so.cantidadExistente > 0
        )`;
        // Tres escalones: hay acá → hay en otra tienda → no hay en ninguna parte. Dentro de
        // cada uno manda la cantidad, y el nombre + el id cierran el orden para que la misma
        // búsqueda devuelva siempre los mismos ocho (§8).
        const sqlEscalon = `CASE WHEN ${sqlStockPdv} > 0 THEN 0
                                 WHEN ${sqlStockOtras} > 0 THEN 1
                                 ELSE 2 END`;

        const productos = await Productos.findAll({
            where: {
                activo: 1,
                [Op.or]: [
                    { nombreProducto: { [Op.like]: term } },
                    { sku:            { [Op.like]: term } },
                    { ean:            { [Op.like]: term } }
                ]
            },
            attributes: [
                'idProducto', 'nombreProducto', 'sku',
                'precioVentaMayorista', 'precioVentaPublicoFinal',
                [literal(sqlStockPdv),   'stockPdv'],
                [literal(sqlStockOtras), 'stockOtras']
            ],
            include: [{
                model: Imagenes,
                as: 'imagenes',
                attributes: ['nombreImagen'],
                limit: 1,
                required: false
            }],
            order: [
                [literal(sqlEscalon),     'ASC'],
                [literal(sqlStockPdv),    'DESC'],
                [literal(sqlStockOtras),  'DESC'],
                ['nombreProducto',        'ASC'],
                ['idProducto',            'ASC']
            ],
            replacements: { idPdv },
            offset,
            // Una fila de más: si vuelve, es que hay siguiente página. Sale más barato que
            // un COUNT sobre las 318 coincidencias de un término amplio como "body".
            limit: PAGINA + 1
        });

        const hayMas = productos.length > PAGINA;
        if (hayMas) productos.length = PAGINA;

        const r2 = `${process.env.R2_PUBLIC_URL}/productos/`;
        const resultado = productos.map(p => {
            const img = p.imagenes?.[0]?.nombreImagen;
            return {
                idProducto:              p.idProducto,
                nombreProducto:          p.nombreProducto,
                sku:                     p.sku,
                precioVentaMayorista:    parseFloat(p.precioVentaMayorista)    || 0,
                precioVentaPublicoFinal: parseFloat(p.precioVentaPublicoFinal) || 0,
                stock:                   parseInt(p.get('stockPdv'))   || 0,
                stockOtrasTiendas:       parseInt(p.get('stockOtras')) || 0,
                imagen:                  img ? `${r2}${img}` : '/img/image-default.webp'
            };
        });

        return res.json({ success: true, productos: resultado, hayMas });
    } catch (e) {
        console.error('buscarPosProducto:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── POS: DETALLE PRODUCTO (modal) ──────────────────────────────────────────

const getPosProductoJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { idProducto } = req.params;
    try {
        const [producto, variaciones, stockRows] = await Promise.all([
            Productos.findOne({
                where: { idProducto, activo: 1 },
                attributes: ['idProducto', 'nombreProducto', 'descripcion', 'precioVentaMayorista', 'precioVentaPublicoFinal'],
                include: [{ model: Imagenes, as: 'imagenes', attributes: ['nombreImagen'], required: false }]
            }),
            VariacionesProducto.findAll({ where: { idProducto } }),
            Stock.findAll({
                where: { idProducto, cantidadExistente: { [Op.gt]: 0 } },
                attributes: ['idPuntoVenta', [fn('SUM', col('cantidadExistente')), 'total']],
                group: ['idPuntoVenta'],
                raw: true
            })
        ]);
        if (!producto) return res.json({ success: false });

        const attrIds = [...new Set(
            variaciones.flatMap(v => (v.idAtributos || '').split('|').map(Number)).filter(Boolean)
        )];
        let tallas = [], colores = [];
        if (attrIds.length) {
            const attrs = await Atributos.findAll({ where: { idAtributo: { [Op.in]: attrIds } } });
            tallas  = attrs.filter(a => a.tipo === 'TALLA').map(a => a.valor);
            colores = attrs.filter(a => a.tipo === 'COLOR').map(a => ({ valor: a.valor, codigo: a.codigo1 || '#cccccc' }));
        }

        const pdvIds = stockRows.map(r => r.idPuntoVenta).filter(Boolean);
        let pdvMap = {};
        if (pdvIds.length) {
            const pdvs = await PuntosDeVenta.findAll({
                where: { idPuntoDeVenta: { [Op.in]: pdvIds } },
                attributes: ['idPuntoDeVenta', 'nombreComercial', 'tipo'],
                raw: true
            });
            pdvMap = Object.fromEntries(pdvs.map(p => [p.idPuntoDeVenta, p]));
        }

        const stockPorTienda = stockRows
            .map(r => ({
                nombre:  pdvMap[r.idPuntoVenta]?.nombreComercial || '—',
                tipo:    pdvMap[r.idPuntoVenta]?.tipo            || '—',
                stock:   parseInt(r.total) || 0,
                esLocal: r.idPuntoVenta === idPdv
            }))
            .sort((a, b) => b.esLocal - a.esLocal);

        const stockLocal = stockPorTienda.find(s => s.esLocal)?.stock || 0;

        const r2 = `${process.env.R2_PUBLIC_URL}/productos/`;
        return res.json({
            success: true,
            producto: {
                idProducto:   producto.idProducto,
                nombre:       producto.nombreProducto,
                descripcion:  producto.descripcion || '',
                precioMayor:  parseFloat(producto.precioVentaMayorista)    || 0,
                precioDetal:  parseFloat(producto.precioVentaPublicoFinal) || 0,
                imagenes:     producto.imagenes.map(i => `${r2}${i.nombreImagen}`),
                tallas,
                colores,
                stockLocal,
                stockPorTienda
            }
        });
    } catch (e) {
        console.error('getPosProductoJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── CLIENTES ────────────────────────────────────────────────────────────────

const buscarClientePorDoc = async (req, res) => {
    const { doc } = req.query;
    if (!doc || doc.trim().length < 3) return res.json({ success: false });
    try {
        const cliente = await Clientes.findOne({
            where: { numero_doc: doc.trim() },
            include: [
                { model: ClientesTributario, as: 'tributario', required: false },
                { model: ClientesUbicacion, as: 'ubicaciones', required: false }
            ]
        });
        if (!cliente) return res.json({ success: false });
        return res.json({ success: true, cliente });
    } catch (e) {
        console.error('buscarClientePorDoc:', e);
        return res.status(500).json({ success: false });
    }
};

// Si el cliente activo del POS tiene crédito propio habilitado, y cuánto le queda
// disponible — para mostrar (o no) la tarjeta "Crédito en Tienda" en Finalizar Venta y
// validar el monto que se escriba ahí. Se consulta fresco cada vez que se abre ese modal
// Y cada vez que se verifica un monto (ver validarCreditoTiendaJSON) — nunca desde un
// valor guardado en el navegador: el crédito se puede otorgar/suspender desde el admin, o
// consumirse en otra venta, en cualquier momento de la misma sesión de caja.
//
// creditoDisponible es la suma de esa columna en TODAS las filas del cliente en
// CREDITO_DISPONIBLE_CLIENTE (crédito y saldo a favor juntos — la tabla no separa el uno
// del otro para este propósito todavía).
// El disponible real es cupo asignado MENOS lo que el cliente ya debe en facturas de
// crédito abiertas (helpers/abonosCredito.js `creditoClienteResumen`) — antes esto sumaba
// directo la columna CREDITO_DISPONIBLE_CLIENTE.creditoDisponible, que nunca se decrementa
// al vender: un cliente con $180.900 ya debiendo pasaba igual el chequeo de un nuevo
// "Crédito en Tienda" por el cupo COMPLETO, como si no debiera nada.
const getClienteCreditoJSON = async (req, res) => {
    const { idCliente } = req.params;
    try {
        const resumen = await creditoClienteResumen(idCliente);
        return res.json({ credito: resumen.habilitado, creditoDisponible: resumen.disponible });
    } catch (e) {
        console.error('getClienteCreditoJSON:', e);
        return res.status(500).json({ credito: false, creditoDisponible: 0 });
    }
};

// POST /store/json/clientes/:idCliente/credito/validar — ¿este monto entra en lo que le
// queda disponible al cliente ahora mismo? Endpoint aparte (y no reusar el GET de arriba)
// porque el monto lo manda el navegador: si se comparara ahí, un valor manipulado en el
// body igual pasaría — acá el servidor es quien decide sí o no. Esto sigue siendo solo el
// aviso EN VIVO mientras el operador escribe (sin lock, lectura simple): el candado real
// que de verdad impide vender de más está en `procesarFactura`.
const validarCreditoTiendaJSON = async (req, res) => {
    const { idCliente } = req.params;
    const monto = Math.round(parseFloat(req.body?.monto) || 0);
    try {
        if (monto <= 0) return res.json({ success: false, mensaje: 'Monto inválido.' });
        const { disponible: creditoDisponible } = await creditoClienteResumen(idCliente);
        const valido = monto <= creditoDisponible;
        return res.json({
            success: true,
            valido,
            creditoDisponible,
            mensaje: valido ? null : `Supera el cupo disponible del cliente ($${Math.round(creditoDisponible).toLocaleString('es-CO')}).`
        });
    } catch (e) {
        console.error('validarCreditoTiendaJSON:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al validar el crédito.' });
    }
};

const getEntidadesJSON = async (req, res) => {
    try {
        const entidades = await Entidades.findAll({
            where: { recibirPagosPos: true },
            attributes: ['idEntidad', 'nombreEntidad', 'tipoEntidad'],
            raw: true
        });
        return res.json({ success: true, entidades });
    } catch (e) {
        console.error('getEntidadesJSON:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── PROCESAR FACTURA ─────────────────────────────────────────────────────────
const procesarFactura = async (req, res) => {
  try {
    const { idCliente, idEmpleado, items, pagos, idPedidoWeb, packs } = req.body;
    const idPuntoDeVenta = req.idPuntoDeVenta;

    // La marca OF viene del interruptor del formulario de cliente. Se normaliza a booleano
    // acá y no se toma del body tal cual: es una columna de la factura y `req.body` no se
    // pasa nunca directo a `create` (CLAUDE.md §12). Ausente significa "no aplica", que es
    // el caso de casi todas las ventas.
    const marcarOF = req.body?.OF === true || req.body?.OF === 'true' || req.body?.OF === 1;
    const WHOLESALE_MIN  = parseInt(process.env.WHOLESALE_PRICE_MIN_PRODUCT) || 6;

    // ── 1. Validar datos del frontend ─────────────────────────────────────────
    if (!idPuntoDeVenta)
        return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });

    const cajaAbierta = await buscarCajaAbierta(idPuntoDeVenta);
    if (!cajaAbierta)
        return res.status(403).json({ success: false, mensaje: 'No hay caja abierta. Debes abrir la caja antes de facturar.' });

    // El cristal sobre la orden en el POS es comodidad; esto es lo que de verdad impide
    // vender. Sin este freno, una venta que entra mientras el operador cuenta el cajón
    // aparece en los totales del cierre pero no en lo que él contó, y el descuadre se le
    // anota a él aunque la plata esté ahí.
    // El candado caduca: una caja trabada por una pestaña que se cerró de golpe no puede
    // dejar a la tienda sin facturar para siempre. Si venció, se libera y la venta sigue.
    if (cajaAbierta.estado === 'auditoria' && !(await liberarCuadreSiVencio(idPuntoDeVenta, cajaAbierta)))
        return res.status(409).json({
            success: false,
            cajaEnCuadre: true,
            mensaje: 'La caja está en proceso de cierre. No se pueden registrar ventas hasta que termine el cuadre.'
        });

    if (!idCliente || typeof idCliente !== 'string' || !idCliente.trim())
        return res.status(400).json({ success: false, mensaje: 'Cliente inválido.' });
    const _idEmpleado = String(idEmpleado || '').trim();
    if (!_idEmpleado)
        return res.status(400).json({ success: false, mensaje: 'Empleado inválido.' });
    // El vendedor queda en la factura (comisiones, informes por vendedor): tiene que ser un
    // empleado activo de ESTA tienda, no cualquier id que mande el navegador.
    if (!(await Empleados.count({ where: { idEmpleado: _idEmpleado, idPuntoDeVenta: idPuntoDeVenta, ...EMPLEADO_AUTORIZA } })))
        return res.status(400).json({ success: false, mensaje: 'El vendedor no es un empleado activo de esta tienda.' });
    // Una orden puede ser solo de packs, sin artículos sueltos.
    const clavesPacks = Array.isArray(packs) ? packs.filter(Boolean) : [];
    const itemsSueltos = Array.isArray(items) ? items : [];
    if (itemsSueltos.length === 0 && clavesPacks.length === 0)
        return res.status(400).json({ success: false, mensaje: 'Orden sin artículos.' });
    for (const it of itemsSueltos) {
        if (!it.idProducto || typeof it.idProducto !== 'string')
            return res.status(400).json({ success: false, mensaje: 'Producto inválido en la orden.' });
        // Number y no parseInt: parseInt("1.5") da 1 y parseInt("2abc") da 2, así que una
        // cantidad con decimales pasaba y se facturaba recortada.
        const qty = Number(it.cantidad);
        if (!Number.isInteger(qty) || qty <= 0)
            return res.status(400).json({ success: false, mensaje: `Cantidad inválida para producto ${it.idProducto}.` });
    }
    // Si la orden viene de un pedido web, el pago NO lo digita el cajero: ya lo cobró la pasarela.
    // Se reconstruye desde PAGOS_PEDIDO_WEB y se ignora por completo lo que haya mandado el
    // cliente, para que ni un bug del front ni una petición manipulada puedan cambiar el monto
    // o la entidad con la que queda registrada una venta ya cobrada.
    let pagosEfectivos = pagos;
    let itemsEfectivos = itemsSueltos;
    let idClienteEfectivo = idCliente;
    let detallesWeb = null;
    let pagoWebFactura = null;
    if (idPedidoWeb) {
        const pedidoWeb = await PedidosWeb.findOne({
            where: { idPedido: idPedidoWeb, idTiendaFacturacion: idPuntoDeVenta, estado: 'trasladado', idFacturaCliente: null }
        });
        if (!pedidoWeb)
            return res.status(400).json({ success: false, mensaje: 'El pedido web no está disponible para facturar en esta tienda.' });

        // Un pedido web es inmodificable desde el POS: el cliente ya pagó una lista concreta de
        // productos a un precio concreto. Ni los artículos ni el cliente se toman del body — se
        // reconstruyen desde el pedido, igual que ya se hacía con el pago. Así ni un bug del
        // front ni una petición manipulada pueden facturar algo distinto a lo que se compró.
        detallesWeb = await DetallesPedidoWeb.findAll({ where: { idPedido: pedidoWeb.idPedido }, raw: true });
        if (!detallesWeb.length)
            return res.status(400).json({ success: false, mensaje: 'El pedido web no tiene artículos.' });

        itemsEfectivos = detallesWeb.map(d => ({ idProducto: d.idProducto, cantidad: parseInt(d.cantidad) }));

        // El cliente sale del pedido (lo resolvió procesarPagoAprobado al confirmar el pago).
        // Si el pedido no alcanzó a vincular uno, se respeta el que mande el POS.
        if (pedidoWeb.idCliente) idClienteEfectivo = pedidoWeb.idCliente;

        pagoWebFactura = await resolverPagoWebParaFactura(pedidoWeb);
        if (pagoWebFactura) {
            pagosEfectivos = [{
                idEntidad: pagoWebFactura.idEntidad,
                valor: pagoWebFactura.valor,
                // Queda la transacción de la pasarela (o el voucher del QR) como referencia
                // del pago, para poder conciliar en el cuadre de caja.
                nroReferencia: pagoWebFactura.idTransaccion || pagoWebFactura.referencia || null
            }];
        }
    }

    if (!Array.isArray(pagosEfectivos) || pagosEfectivos.length === 0)
        return res.status(400).json({ success: false, mensaje: 'Sin métodos de pago.' });
    for (const p of pagosEfectivos) {
        const val = Number(p.valor);
        if (!Number.isFinite(val) || val <= 0)
            return res.status(400).json({ success: false, mensaje: 'Valor de pago inválido.' });
        if (p.idEntidad != null && !Number.isInteger(Number(p.idEntidad)))
            return res.status(400).json({ success: false, mensaje: 'idEntidad inválido.' });
        if (p.nroReferencia != null && typeof p.nroReferencia !== 'string')
            return res.status(400).json({ success: false, mensaje: 'Referencia inválida.' });
    }

    // ── 2. Verificar suma de pagos = total de la orden ────────────────────────
    // ── Packs completos ───────────────────────────────────────────────────────
    // El pack no es un artículo: es un atajo de captura. Se resuelve en el SERVIDOR a
    // partir de su código —nunca se confía en las líneas que mande el carrito, mismo
    // principio que el pedido web— y se explota en sus prendas, que se facturan como
    // líneas normales. El precio va forzado a mayorista por línea y no depende del umbral
    // global de la orden: un pack se vende a mayorista aunque traiga menos unidades que
    // WHOLESALE_PRICE_MIN_PRODUCT, que es el caso de los packs de residuo.
    let packsVendidos = [];
    if (clavesPacks.length) {
        try {
            packsVendidos = await resolverPacksParaVenta({
                claves: clavesPacks,
                idPuntoDeVenta
            });
        } catch (e) {
            if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
            throw e;
        }

        for (const pack of packsVendidos) {
            for (const linea of pack.lineas) {
                itemsEfectivos.push({
                    idProducto:     linea.idProducto,
                    cantidad:       linea.cantidad,
                    precioForzado:  linea.precioMayorista,
                    idPackOrigen:   pack.idPack
                });
            }
        }
    }

    const idProductos = [...new Set(itemsEfectivos.map(i => i.idProducto))];
    const productos   = await Productos.findAll({
        where: { idProducto: idProductos },
        attributes: ['idProducto', 'nombreProducto', 'precioVentaMayorista', 'precioVentaPublicoFinal'],
        raw: true
    });
    const prodMap = new Map(productos.map(p => [p.idProducto, p]));
    for (const it of itemsEfectivos)
        if (!prodMap.has(it.idProducto))
            return res.status(400).json({ success: false, mensaje: `Producto no encontrado: ${it.idProducto}.` });

    const totalCantidad   = itemsEfectivos.reduce((s, i) => s + parseInt(i.cantidad), 0);
    const esMayorista     = totalCantidad >= WHOLESALE_MIN;
    // En un pedido web el precio es el que el cliente ya pagó, no el vigente hoy en el POS:
    // la factura tiene que cuadrar contra el pago que entró. Para una venta de mostrador se
    // calcula normal, con la regla de mayorista.
    const precioWebPorProducto = new Map((detallesWeb || []).map(d => [d.idProducto, parseFloat(d.valorUnidad)]));

    // Los precios del catálogo (precioVentaPublicoFinal / precioVentaMayorista) ya incluyen
    // IVA — son el precio que paga el cliente. Cada línea se descompone en base + impuesto
    // a partir de ese valor CON IVA, nunca al revés: Base = ConIva / (1 + IVA%). Si la
    // variable de entorno no está declarada, IVA_PCT cae en 0 y todo se degrada al
    // comportamiento anterior (subtotal = total, impuestos = 0) en vez de inventar una tasa.
    const IVA_PCT  = parseFloat(process.env.IVA) || 0;
    const IVA_RATE = IVA_PCT / 100;

    let totalOrden          = 0;
    let subtotalOrden       = 0;
    let totalImpuestosOrden = 0;
    let descuentoMayorista  = 0;
    let itemsProcesados = itemsEfectivos.map(it => {
        const prod   = prodMap.get(it.idProducto);
        const qty    = parseInt(it.cantidad);
        const esWeb  = precioWebPorProducto.has(it.idProducto);
        // `precioForzado` lo pone una línea que viene de un pack: ese precio ya es el
        // mayorista vigente y no se recalcula con el umbral de la orden. Va antes que
        // `esWeb` porque una línea de pack nunca es de un pedido web.
        const precio = it.precioForzado != null
            ? parseFloat(it.precioForzado)
            : (esWeb
                ? precioWebPorProducto.get(it.idProducto)
                : (esMayorista ? parseFloat(prod.precioVentaMayorista) : parseFloat(prod.precioVentaPublicoFinal)));

        const totalLinea    = _round2(precio * qty);                       // con IVA incluido: lo que se cobra
        const baseGravable   = _round2(totalLinea / (1 + IVA_RATE));        // sin IVA, ya con el descuento adentro
        const impuestoLinea  = _round2(totalLinea - baseGravable);

        // Subtotal de la factura = valor bruto a precio de detal, sin descuento y sin IVA
        // (formato estándar de factura: bruto → descuento → base gravable → IVA → total).
        // No aplica a un pedido web (precio ya fijo, pagado de antes: no hay "precio de
        // detal" que comparar) ni cuando la orden no calificó como mayorista (ahí el precio
        // ya es el de detal, y precioDetalLinea === precio da descuento 0).
        const precioDetalLinea = (esWeb && it.precioForzado == null) ? precio : parseFloat(prod.precioVentaPublicoFinal);
        const totalDetalLinea  = _round2(precioDetalLinea * qty);
        const baseDetalLinea   = _round2(totalDetalLinea / (1 + IVA_RATE));
        // Descuento en términos de base gravable (sin IVA), no del valor cobrado con IVA
        // incluido: así Subtotal − Descuento = baseGravable (lo que realmente se cobró sin
        // IVA), y ese + Impuestos = Total. Con IVA incluido en el descuento esa resta no
        // cuadraba contra un Subtotal ya sin IVA.
        const descuentoLinea = _round2(baseDetalLinea - baseGravable);

        totalOrden          += totalLinea;
        subtotalOrden        += baseDetalLinea;
        totalImpuestosOrden += impuestoLinea;
        descuentoMayorista   += descuentoLinea;

        return {
            idProducto: it.idProducto, nombreProducto: prod.nombreProducto, cantidad: qty,
            valorUnidad: precio, subTotal: baseGravable, porcentajeIva: IVA_PCT,
            valorImpuesto: impuestoLinea, total: totalLinea,
            // De qué pack salió esta línea, si salió de uno. El descuento de stock la trata
            // distinto: sus unidades no están sueltas, están dentro del bulto sellado.
            idPackOrigen: it.idPackOrigen || null
        };
    });
    // ── Consolidar líneas repetidas ───────────────────────────────────────────
    // Cuatro packs iguales generaban dieciséis renglones, con la misma prenda repetida
    // cuatro veces en la tirilla. Se agrupan por producto para que salga una línea con la
    // cantidad total.
    //
    // La clave incluye el precio y el origen, no solo el producto:
    //   · precio  — una misma prenda puede ir a mayorista en una línea y a detal en otra;
    //               fusionarlas inventaría un precio que no se cobró.
    //   · origen  — una línea de pack y una suelta se tratan distinto en los pasos 4 y 9
    //               (la de pack no valida ni descuenta stock suelto). Fusionarlas haría
    //               que la mitad de la venta se descontara del inventario equivocado.
    //
    // Los importes se suman, no se recalculan: cada uno ya venía redondeado a dos
    // decimales, y sumarlos deja el total de la factura idéntico al de la suma de líneas.
    const consolidadas = new Map();
    for (const it of itemsProcesados) {
        const clave = `${it.idProducto}|${it.valorUnidad}|${it.idPackOrigen ? 'pack' : 'suelto'}`;
        const previa = consolidadas.get(clave);
        if (!previa) { consolidadas.set(clave, { ...it }); continue; }
        previa.cantidad      += it.cantidad;
        previa.subTotal       = _round2(previa.subTotal      + it.subTotal);
        previa.valorImpuesto  = _round2(previa.valorImpuesto + it.valorImpuesto);
        previa.total          = _round2(previa.total         + it.total);
    }
    itemsProcesados = [...consolidadas.values()];

    totalOrden          = _round2(totalOrden);
    subtotalOrden        = _round2(subtotalOrden);
    totalImpuestosOrden = _round2(totalImpuestosOrden);
    descuentoMayorista   = _round2(descuentoMayorista);
    const sumaPagos = parseFloat(pagosEfectivos.reduce((s, p) => s + Number(p.valor), 0).toFixed(2));
    // Match exacto: el frontend no redondea el efectivo a ninguna denominación, así que
    // sumaPagos y totalOrden deben coincidir peso a peso. El margen de 0.005 (medio
    // centavo) es solo para absorber el error binario de punto flotante al sumar varios
    // renglones — no es una tolerancia de negocio. Antes esto permitía hasta $1 de
    // diferencia; ahora que FACTURA_CLIENTES.total persiste totalOrden (y el cuadre de
    // caja sigue sumando DETALLES_PAGOS_FACTURA por su lado), dejar pasar un desfase acá
    // habría creado dos "totales" distintos para la misma factura.
    if (Math.abs(sumaPagos - totalOrden) > 0.005)
        return res.status(400).json({ success: false, mensaje: `Suma de pagos ($${sumaPagos}) ≠ total orden ($${totalOrden}).` });

    // ── 3. Verificar cliente ──────────────────────────────────────────────────
    const clienteExiste = await Clientes.count({ where: { idCliente: idClienteEfectivo.trim() } });
    if (!clienteExiste)
        return res.status(400).json({ success: false, mensaje: 'Cliente no encontrado.' });

    // ── 4. Verificar stock por producto ───────────────────────────────────────
    // Solo las líneas sueltas. Las de un pack NO se miden contra el inventario suelto:
    // sus prendas están dentro del bulto sellado, que es justamente lo que hace que no
    // aparezcan como stock individual. Su disponibilidad ya la garantiza la fila CERRADO
    // del pack —validada en `resolverPacksParaVenta` y bloqueada en el paso 9.5—, así que
    // exigirlas acá rechazaba la venta de un pack perfectamente disponible.
    for (const it of itemsProcesados.filter(i => !i.idPackOrigen)) {
        const [{ total: stockTotal }] = await Stock.findAll({
            where: { idPuntoVenta: idPuntoDeVenta, idProducto: it.idProducto, cantidadExistente: { [Op.gt]: 0 } },
            attributes: [[fn('SUM', col('cantidadExistente')), 'total']],
            raw: true
        });
        if ((stockTotal || 0) < it.cantidad)
            return res.status(400).json({
                success: false,
                mensaje: `Stock insuficiente para "${it.nombreProducto}". Disponible: ${stockTotal || 0}, requerido: ${it.cantidad}.`
            });
    }

    // ── 5. Verificar resolución de facturación ────────────────────────────────
    const regimen = await RegimenFacturacion.findOne({
        where: { idPuntoDeVenta, activa: true, fechaVencimiento: { [Op.gte]: new Date() } },
        raw: true
    });
    if (!regimen)
        return res.status(400).json({ success: false, mensaje: 'Sin resolución de facturación vigente.' });
    if (BigInt(regimen.nroActual) >= BigInt(regimen.nroFin))
        return res.status(400).json({ success: false, mensaje: 'Resolución de facturación agotada.' });

    // ── Transacción ───────────────────────────────────────────────────────────
    const t = await db.transaction();
    try {
        // ── 5.5 "Crédito en Tienda": el servidor es quien decide, no el navegador ──────
        // validarCreditoTiendaJSON (arriba) es solo el aviso en vivo mientras el operador
        // escribe — nada impedía mandar procesarFactura directo con esCreditoTienda:true y
        // cualquier monto, para cualquier cliente, sin pasar por ahí (comprobado: una venta
        // de $21.000 a "Crédito en Tienda" para un cliente con CLIENTES.credito=false pasó
        // sin ningún rechazo). El candado real va acá, dentro de la transacción: bloquea
        // (FOR UPDATE) la fila de cupo del cliente para que dos ventas a crédito casi
        // simultáneas no calculen el mismo disponible viejo y las dos pasen aunque juntas
        // superen el cupo — mismo patrón que ya usan los abonos
        // (helpers/abonosCredito.js `creditoClienteResumen`/`bloquearFacturasCreditoCliente`).
        const totalCreditoTienda = pagosEfectivos
            .filter(p => p.esCreditoTienda)
            .reduce((s, p) => s + Number(p.valor), 0);
        if (totalCreditoTienda > 0) {
            const resumenCredito = await creditoClienteResumen(idClienteEfectivo.trim(), t);
            if (!resumenCredito.habilitado || !resumenCredito.tieneCupo) {
                await t.rollback();
                return res.status(403).json({ success: false, mensaje: 'Este cliente no tiene crédito habilitado.' });
            }
            if (totalCreditoTienda > resumenCredito.disponible) {
                await t.rollback();
                return res.status(400).json({
                    success: false,
                    mensaje: `El monto a crédito ($${miles(totalCreditoTienda)}) supera el cupo disponible del cliente ($${miles(resumenCredito.disponible)}).`
                });
            }
        }

        // El número de factura se calcula y se bloquea DENTRO de la transacción — antes se
        // leía `regimen.nroActual` de la consulta de más arriba (fuera de cualquier lock) y
        // dos ventas casi simultáneas calculaban el mismo "siguiente número", creando dos
        // facturas con el mismo numeroFactura (comprobado en la misma simulación que probó
        // la concurrencia del cupo de crédito: dos ventas en paralelo terminaron las dos con
        // numeroFactura 64). El lock serializa la asignación del número: la segunda espera
        // a que la primera confirme y recién ahí lee el nroActual ya actualizado.
        const regimenLock = await RegimenFacturacion.findOne({
            where: { idRegimenFacturacion: regimen.idRegimenFacturacion },
            lock: t.LOCK.UPDATE, transaction: t
        });
        if (BigInt(regimenLock.nroActual) >= BigInt(regimenLock.nroFin)) {
            await t.rollback();
            return res.status(400).json({ success: false, mensaje: 'Resolución de facturación agotada.' });
        }

        const ahora       = new Date();
        const nroFactura  = Number(regimenLock.nroActual) + 1;

        // ── 6. Crear factura ──────────────────────────────────────────────────
        // subtotalOrden, totalImpuestosOrden y descuentoMayorista ya se calcularon en el
        // paso 2, línea por línea. totalOrden (con IVA incluido) es lo que realmente se
        // cobró — no se le suma nada acá, porque el IVA ya está adentro de cada precio
        // unitario, no encima.
        const factura = await FacturaClientes.create({
            idCliente:            idClienteEfectivo.trim(),
            idRegimenFacturacion: regimen.idRegimenFacturacion,
            idPuntoDeVenta,
            idEmpleado:           _idEmpleado,
            tipoDocumento:        regimen.tipoFactura || '03',
            prefijo:              regimen.prefijo     || '',
            numeroFactura:        String(nroFactura),
            fechaEmision:         `${ahora.getFullYear()}-${String(ahora.getMonth()+1).padStart(2,'0')}-${String(ahora.getDate()).padStart(2,'0')}`,
            horaEmision:          ahora.toTimeString().slice(0, 8),
            // Marcada OF: sale en la hoja aparte del informe de facturación de la tienda,
            // con los datos tributarios del cliente abiertos en columnas.
            OF:                   marcarOF,
            // Marca la factura como de crédito cuando parte (o todo) del pago vino de
            // "Crédito en Tienda" — es lo que el panel de estado de crédito del cliente usa
            // para saber qué facturas debe listar como pendientes de abono.
            credito:              pagosEfectivos.some(p => p.esCreditoTienda),
            subtotal:             subtotalOrden,
            totalImpuestos:       totalImpuestosOrden,
            total:                totalOrden,
            descuentoMayorista
        }, { transaction: t });

        await RegimenFacturacion.update(
            { nroActual: nroFactura },
            { where: { idRegimenFacturacion: regimen.idRegimenFacturacion }, transaction: t }
        );

        // ── 6.5 Si esta venta viene de un pedido web asignado a esta tienda, se cierra el ciclo ──
        // (condicionado a estado/tienda para no pisar un pedido ya facturado por otro proceso en paralelo).
        if (idPedidoWeb && typeof idPedidoWeb === 'string') {
            await PedidosWeb.update(
                { estado: 'facturado', idFacturaCliente: factura.idFacturaCliente, fechaCambioEstado: new Date() },
                { where: { idPedido: idPedidoWeb, idTiendaFacturacion: idPuntoDeVenta, estado: 'trasladado', idFacturaCliente: null }, transaction: t }
            );
        }

        // ── 7. Detalles de factura ────────────────────────────────────────────
        const detallesCreados = [];
        for (const it of itemsProcesados) {
            const det = await DetallesFactura.create({
                idFacturaCliente: factura.idFacturaCliente,
                idProducto:       it.idProducto,
                cantidad:         it.cantidad,
                valorUnidad:      it.valorUnidad,
                subTotal:         it.subTotal,
                porcentajeIva:    it.porcentajeIva,
                valorImpuesto:    it.valorImpuesto,
                total:            it.total
            }, { transaction: t });
            detallesCreados.push({ ...it, idDetallesFactura: det.idDetallesFactura });
        }

        // ── 8. Detalles de pagos ──────────────────────────────────────────────
        const idEntidades  = pagosEfectivos.filter(p => p.idEntidad != null).map(p => Number(p.idEntidad));
        const entidadesMap = new Map();
        if (idEntidades.length) {
            const ents = await Entidades.findAll({
                where: { idEntidad: idEntidades },
                attributes: ['idEntidad', 'tipoEntidad'],
                raw: true, transaction: t
            });
            ents.forEach(e => entidadesMap.set(e.idEntidad, e.tipoEntidad));
        }
        for (const p of pagosEfectivos) {
            const metodoPago = p.esCreditoTienda
                ? 'Credito En Tienda'
                : p.idEntidad != null
                    ? (entidadesMap.get(Number(p.idEntidad)) || 'Efectivo')
                    : 'Efectivo';
            await DetallesPagosFactura.create({
                idFacturaCliente: factura.idFacturaCliente,
                idEntidad:        p.idEntidad != null ? Number(p.idEntidad) : null,
                metodoPago,
                valor:            Number(p.valor),
                nroReferencia:    p.nroReferencia?.trim() || null
            }, { transaction: t });
        }

        // ── 9. Actualizar stock FIFO ──────────────────────────────────────────
        // Solo las líneas sueltas. Las que vienen de un pack se saltan este bloque: sus
        // unidades no están en stock suelto, están dentro del bulto sellado, y descontarlas
        // acá se comería el inventario suelto de esos mismos productos. El bulto se
        // descuenta entero en el paso 9.5.
        for (const it of itemsProcesados.filter(i => !i.idPackOrigen)) {
            let pendiente   = it.cantidad;
            const stockRows = await Stock.findAll({
                where:    { idPuntoVenta: idPuntoDeVenta, idProducto: it.idProducto, cantidadExistente: { [Op.gt]: 0 } },
                order:    [['createdAt', 'ASC']],
                transaction: t,
                lock:     t.LOCK.UPDATE
            });
            for (const row of stockRows) {
                if (pendiente <= 0) break;
                if (row.cantidadExistente <= pendiente) {
                    pendiente -= row.cantidadExistente;
                    await Stock.update({ cantidadExistente: 0 }, { where: { idStock: row.idStock }, transaction: t });
                } else {
                    await Stock.update({ cantidadExistente: row.cantidadExistente - pendiente }, { where: { idStock: row.idStock }, transaction: t });
                    pendiente = 0;
                }
            }
            if (pendiente > 0) {
                await t.rollback();
                return res.status(400).json({ success: false, mensaje: `Stock insuficiente para "${it.nombreProducto}" al facturar.` });
            }
        }

        // ── 9.5 Packs vendidos enteros ────────────────────────────────────────
        // Se revalida DENTRO de la transacción y con bloqueo: entre la resolución de
        // arriba y este punto, otra caja pudo haber vendido el mismo bulto. El SELECT
        // ... FOR UPDATE serializa a las dos, y el update condicional confirma que
        // seguía disponible antes de darlo por vendido (CLAUDE.md §9).
        for (const pack of packsVendidos) {
            const [filasStock] = await Stock.update(
                { cantidadExistente: 0 },
                {
                    where: {
                        idStock: pack.idStock,
                        idPuntoVenta: idPuntoDeVenta,
                        estadoInterno: 'CERRADO',
                        cantidadExistente: { [Op.gt]: 0 }
                    },
                    transaction: t
                }
            );
            if (filasStock === 0) {
                await t.rollback();
                return res.status(409).json({
                    success: false,
                    mensaje: `El paquete ${pack.codigoEtiqueta} dejó de estar disponible. Actualizá la venta e intentá de nuevo.`
                });
            }

            // Mismo criterio: solo pasa a VENDIDO si no lo marcó nadie más en el camino.
            const [filasPack] = await Pack.update(
                { estado: 'VENDIDO' },
                {
                    where: { idPack: pack.idPack, estado: { [Op.notIn]: ['VENDIDO', 'DESEMPACADO', 'ANULADO'] } },
                    transaction: t
                }
            );
            if (filasPack === 0) {
                await t.rollback();
                return res.status(409).json({
                    success: false,
                    mensaje: `El paquete ${pack.codigoEtiqueta} cambió de estado mientras se facturaba.`
                });
            }
        }

        // ── 10. Impuestos por línea (IVA) ─────────────────────────────────────
        // det.subTotal ya es la base gravable (paso 2) y det.valorImpuesto su IVA — mismo
        // desglose que queda en DETALLES_FACTURA, solo que acá aparte por línea, tipado
        // por tipoImpuesto, para dejar espacio a otros impuestos (INC, retenciones) el
        // día que existan sin tocar DETALLES_FACTURA.
        for (const det of detallesCreados) {
            await DetallesImpuestosFacturaCliente.create({
                idFacturaCliente:  factura.idFacturaCliente,
                idDetallesFactura: det.idDetallesFactura,
                tipoImpuesto:      'IVA',
                nombreImpuesto:    'IVA',
                porcentaje:        det.porcentajeIva,
                baseGravable:      det.subTotal,
                valorImpuesto:     det.valorImpuesto,
                retencion:         false
            }, { transaction: t });
        }

        await t.commit();

        // El stock bajó con esta venta: se podan los carritos web y las órdenes de otros
        // vendedores que ya no alcanzan. Cada uno se entera en su próxima sincronización.
        // Va después del commit y en su propio try: la factura ya está hecha y nada de esto
        // puede tumbarla.
        try {
            await reconciliarPorVenta(idProductos);
        } catch (e) {
            console.error('[procesarFactura] reconciliación de carritos:', e.message);
        }

        // Notificar admin con ventas y desglose de pagos del día para este PDV — mismo
        // helper que usan los tableros de admin (helpers/abonosCredito.js
        // `ventasYPagosPeriodo`), así que ya incluye los abonos a crédito recibidos hoy.
        // Antes este broadcast tenía su propia copia sin abonos: cada venta nueva volvía a
        // pisar el dashboard en vivo del admin con un número que no los contaba, deshaciendo
        // el fix del lado de lectura.
        try {
            const hoyStart = new Date(); hoyStart.setHours(0, 0, 0, 0);

            const { ventas: ventasHoy, pagos: pagosHoy } = await ventasYPagosPeriodo({ idPuntoDeVenta, desde: hoyStart });
            broadcast('__ADMIN__', 'store_stats', { idPuntoDeVenta, ventasHoy });
            broadcast('__ADMIN__', 'store_stats_detail', { idPuntoDeVenta, ventasHoy, pagos: pagosHoy });

            // Global: ventas + métodos de pago de todas las tiendas hoy
            const { ventas: ventasGlobalesHoy, pagos: pagosGlobalesCompletos } = await ventasYPagosPeriodo({ desde: hoyStart });
            broadcast('__ADMIN__', 'global_stats', {
                ventasGlobalesHoy: Math.round(ventasGlobalesHoy),
                pagosGlobales: pagosATransBucket(pagosGlobalesCompletos)
            });
        } catch (_) {}

        // Descuento atómico de cupo extemporáneo
        let redirigirCierre = false;
        if (cajaAbierta.permite_factura_extemporanea) {
            await CajaTienda.update(
                {
                    cupo_facturas_extemporaneas: literal('GREATEST(cupo_facturas_extemporaneas - 1, 0)'),
                    permite_factura_extemporanea: literal('IF(cupo_facturas_extemporaneas <= 0, FALSE, TRUE)')
                },
                { where: { idCajaTienda: cajaAbierta.idCajaTienda } }
            );
            const cajaCheck = await CajaTienda.findOne({
                where: { idCajaTienda: cajaAbierta.idCajaTienda },
                attributes: ['permite_factura_extemporanea'],
                raw: true
            });
            redirigirCierre = !cajaCheck.permite_factura_extemporanea;
        }

        return res.json({ success: true, idFacturaCliente: factura.idFacturaCliente, ...(redirigirCierre ? { redirigirCierre: true } : {}) });

    } catch (error) {
        // El try tiene trabajo después del commit (descuento de cupo extemporáneo): si algo
        // falla ahí, la transacción ya está cerrada y un rollback lanzaría otro error,
        // dejando la petición sin respuesta.
        if (!t.finished) await t.rollback().catch(() => {});
        console.error('procesarFactura [transacción]:', error);
        return res.status(500).json({ success: false, mensaje: 'Error interno al procesar la factura.' });
    }

  } catch (error) {
      console.error('procesarFactura [validación]:', error);
      return res.status(500).json({ success: false, mensaje: 'Error al procesar la solicitud.' });
  }
};

export {
    sincronizarReservasPos,
    liberarReservasPos,
    buscarPackPos,
    buscarPosProducto,
    getPosProductoJSON,
    buscarClientePorDoc,
    getClienteCreditoJSON,
    validarCreditoTiendaJSON,
    getEntidadesJSON,
    procesarFactura
};
