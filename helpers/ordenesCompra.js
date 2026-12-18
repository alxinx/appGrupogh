import { Op, fn, col } from 'sequelize';
import { usosDeColoresEnProductos, ordenarColoresPorUso } from './productos.js';
import { Atributos, Material, Provedores, OrdenesCompra, DetallesOrdenCompra, OrdenesCompraHistorial } from '../models/index.js';
import { round2 } from './formatMoney.js';
import { cantidadValida, resolverContenido, dec } from './unidadesInsumo.js';
import { esTelaPorRollo, ROLLOS_POR_LINEA_MAX, PESO_ROLLO_MAX_KG, pesoRolloDesdeTexto, leerMotivoRollo, MOTIVO_ROLLO_MIN, MOTIVO_ROLLO_MAX } from './rollosTela.js';
import { presentarMaterial, UNIDADES_COMPRA, seDeclaraEnPortal } from './insumos.js';
import { materialesConColor } from './inventarioInsumos.js';

// Orden de compra de insumos (admin/insumos/compra). Una sola fuente para la validación
// de cabecera y líneas, y para el cálculo de totales — el formulario del navegador valida
// lo mismo para avisar antes (CLAUDE.md §5.3), pero esto es la garantía real.

export const TIPOS_ORDEN = [
    { valor: 'orden_compra', etiqueta: 'Orden de compra' },
    { valor: 'cotizacion',   etiqueta: 'Cotización' }
];

export const IVA_PORCENTAJE_DEFECTO = 19.00;

// Mismo vocabulario que el ENUM de ORDENES_COMPRA.estado (models/OrdenesCompra.js) — una
// sola lista para el filtro del historial (admin/insumos/compra/historial), el selector
// visual de la ficha (admin/insumos/compra/:id, ordenCompraDetalle.pug) y cualquier otro
// lugar que necesite mostrar las opciones, en vez de repetir los seis valores sueltos.
//
// Los campos de color son los MISMOS seis que ya usan los badges del listado
// (src/js/historialCompras.js, ESTADO) — no se puede compartir un solo archivo entre el
// servidor y el navegador (este módulo importa Sequelize), así que el listado mantiene su
// propia copia, pero las clases de Tailwind tienen que seguir siendo las mismas tonalidades
// si se retoca una acá.
export const ESTADOS_ORDEN = [
    { valor: 'borrador',    etiqueta: 'Borrador',    dot: 'bg-slate-400',   borde: 'border-slate-400',   fondo: 'bg-slate-50',   texto: 'text-slate-700',   check: 'bg-slate-500' },
    { valor: 'enviada',     etiqueta: 'Enviada',     dot: 'bg-blue-500',    borde: 'border-blue-400',    fondo: 'bg-blue-50',    texto: 'text-blue-700',    check: 'bg-blue-500' },
    { valor: 'confirmada',  etiqueta: 'Confirmada',  dot: 'bg-indigo-500',  borde: 'border-indigo-400',  fondo: 'bg-indigo-50',  texto: 'text-indigo-700',  check: 'bg-indigo-500' },
    { valor: 'en_transito', etiqueta: 'En tránsito', dot: 'bg-amber-500',   borde: 'border-amber-400',   fondo: 'bg-amber-50',   texto: 'text-amber-700',   check: 'bg-amber-500' },
    { valor: 'recibida',    etiqueta: 'Recibida',    dot: 'bg-emerald-500', borde: 'border-emerald-400', fondo: 'bg-emerald-50', texto: 'text-emerald-700', check: 'bg-emerald-500' },
    { valor: 'cancelada',   etiqueta: 'Cancelada',   dot: 'bg-rose-500',    borde: 'border-rose-400',    fondo: 'bg-rose-50',    texto: 'text-rose-700',    check: 'bg-rose-500' }
];

// Los pasos de una orden de compra, en orden. Cancelada no es un paso: corta el camino.
export const CAMINO_ORDEN = ['borrador', 'enviada', 'confirmada', 'en_transito', 'recibida'];

// Cuándo llegó la orden a cada paso, para la cabecera del detalle. ORDENES_COMPRA_HISTORIAL
// no guarda el estado en una columna: se reconoce por la acción y por el texto que arma el
// propio sistema ("Cambió el estado de X a Y.", "Envió el enlace…"). Un paso sin rastro en la
// bitácora (órdenes viejas) queda sin fecha; nunca se inventa una.
export function fechasDelCamino(movimientos, creadaEn) {
    const etiqueta = (v) => ESTADOS_ORDEN.find(e => e.valor === v).etiqueta;
    const porAccion = {
        enviada:    (m) => (m.accion === 'creacion' && m.resumen.startsWith('Creó'))
                        || (m.accion === 'enlace_proveedor' && /^(Envió|Reenvió) el enlace/.test(m.resumen)),
        confirmada: (m) => m.accion === 'despacho_proveedor',
        recibida:   (m) => m.accion === 'recepcion'
    };
    const ascendente = [...movimientos].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const fechas = { borrador: creadaEn };
    for (const paso of CAMINO_ORDEN.slice(1)) {
        const m = ascendente.find(m => porAccion[paso]?.(m)
            || (m.accion === 'edicion' && m.resumen.includes(` a ${etiqueta(paso)}.`)));
        if (m) fechas[paso] = m.createdAt;
    }
    return fechas;
}

// Colores "simples": ATRIBUTOS de tipo COLOR sin un segundo código — un combinado
// (ej. "Blanco + Negro") siempre tiene codigo2 relleno (ver helpers/insumos.js para el
// mismo criterio de "qué es relleno vs. qué es real" en este módulo). Es el único filtro
// de colores simples que existe hoy en el proyecto: el selector de color de un producto
// (views/administrador/inventarios/forms/product.pug) muestra el catálogo completo, sin
// filtrar combinados — acá sí hace falta, porque una orden de compra pide un color de
// verdad, no una combinación que en la práctica compran dos insumos distintos.
// Los más usados primero, igual que el alta de productos (ordenarColoresPorUso): manda el
// uso en líneas de órdenes de compra; con eso empatado (o sin compras), el uso en productos.
// Dos consultas agregadas, ninguna por color (CLAUDE.md §7).
export const coloresSimplesDisponibles = async () => {
    const [colores, enCompras, enProductos] = await Promise.all([
        Atributos.findAll({
            where: { tipo: 'COLOR', codigo2: { [Op.is]: null } },
            attributes: ['idAtributo', 'valor', 'codigo1'],
            raw: true
        }),
        DetallesOrdenCompra.findAll({
            attributes: ['idAtributoColor', [fn('COUNT', col('idAtributoColor')), 'usos']],
            where: { idAtributoColor: { [Op.ne]: null } },
            group: ['idAtributoColor'],
            raw: true
        }),
        usosDeColoresEnProductos()
    ]);
    const usosCompras = new Map(enCompras.map(f => [String(f.idAtributoColor), Number(f.usos)]));
    return ordenarColoresPorUso(colores, usosCompras, enProductos);
};

// Catálogo de materiales activos para armar una línea de orden — igual criterio que el
// catálogo de Insumos (es chico, se trae completo y se filtra en el navegador; ver
// produccionController.js homeInsumos).
// Con la foto del material (o el ícono de su tipo si no tiene) para el buscador del modal
// "Agregar insumo": la URL la arma presentarMaterial, igual que en el catálogo.
export const materialesDisponibles = async () => {
    const materiales = await Material.findAll({
        where: { activo: true },
        attributes: ['idMaterial', 'codigoMaterial', 'nombre', 'tipo', 'unidadCompra', 'unidadConsumo', 'imagen'],
        order: [['nombre', 'ASC']],
        raw: true
    });
    const pidenColor = await materialesQuePidenColor(materiales);
    return materiales.map(m => {
        const { imagenUrl, icono, precioOpcional } = presentarMaterial(m);
        return {
            idMaterial: m.idMaterial, codigoMaterial: m.codigoMaterial, nombre: m.nombre, tipo: m.tipo,
            unidadCompra: m.unidadCompra, unidadConsumo: m.unidadConsumo, imagenUrl, icono, precioOpcional,
            requiereColor: pidenColor.has(m.idMaterial)
        };
    });
};

/**
 * Insumos que en una orden se piden por color: toda tela (esTelaPorRollo) y los que ya se
 * compraron o están en inventario con color (materialesConColor). `materiales` trae
 * idMaterial, tipo y unidadConsumo. Una sola consulta para todos.
 */
async function materialesQuePidenColor(materiales, { transaction } = {}) {
    const conColor = await materialesConColor(materiales.map(m => m.idMaterial), { transaction });
    return new Set(materiales.filter(m => esTelaPorRollo(m) || conColor.has(m.idMaterial)).map(m => m.idMaterial));
}

/**
 * Qué hace que dos líneas de una orden sean "lo mismo": insumo, color, presentación y
 * características. Dos líneas con la misma clave se suman en una sola (el proveedor no debe
 * ver "Polilicra negro" dos veces). La misma regla vive en src/js/modalLineaInsumo.js.
 */
export const claveLineaOrden = (l) => {
    const carac = typeof l.caracteristicas === 'string' ? JSON.parse(l.caracteristicas || 'null') : l.caracteristicas;
    return JSON.stringify([
        l.idMaterial,
        l.idAtributoColor || null,
        l.unidadCompra || null,
        Object.entries(carac || {}).sort(([a], [b]) => a.localeCompare(b))
    ]);
};

export const MENSAJE_LINEA_REPETIDA = 'Este insumo con este color ya está en la orden: suma la cantidad en esa línea.';
export const MENSAJE_FALTA_COLOR = 'Elige el color de este insumo.';

/** El primer error de línea, para mostrarlo tal cual en vez de "Revisa los campos marcados". */
export const mensajeErrorLineas = (errores) => {
    for (const l of errores?.lineas || errores?.lineasNuevas || []) {
        const mensaje = l.errores && Object.values(l.errores)[0];
        if (mensaje) return mensaje;
    }
    return null;
};

/**
 * Revisa las líneas ya validadas una por una (validarLineaOrden) como conjunto: que el insumo
 * que se pide por color lo traiga y que ninguna repita a otra. `nuevas` = [{ indice, linea }]
 * (indice = posición en el body, para devolver el error ahí); `existentes` = las líneas que
 * la orden conserva. Solo se revisan las nuevas: una orden vieja con líneas repetidas se
 * puede seguir editando. Devuelve [] o [{ indice, errores }].
 */
export async function revisarLineasOrden({ nuevas, existentes = [] }) {
    if (!nuevas.length) return [];
    const ids = [...new Set(nuevas.map(n => n.linea.idMaterial))];
    const materiales = await Material.findAll({ where: { idMaterial: ids }, attributes: ['idMaterial', 'tipo', 'unidadConsumo'], raw: true });
    const pidenColor = await materialesQuePidenColor(materiales);

    const vistas = new Set(existentes.map(claveLineaOrden));
    const errores = [];
    for (const { indice, linea } of nuevas) {
        const clave = claveLineaOrden(linea);
        if (pidenColor.has(linea.idMaterial) && !linea.idAtributoColor) {
            errores.push({ indice, errores: { idAtributoColor: MENSAJE_FALTA_COLOR } });
        } else if (vistas.has(clave)) {
            errores.push({ indice, errores: { idAtributoColor: MENSAJE_LINEA_REPETIDA } });
        }
        vistas.add(clave);
    }
    return errores;
}

// Cantidad y valor unitario llegan del navegador con el mismo formato de miles que un
// precio ("1.500" → 1500; ver window.initMoneyInput en src/js/helpers.js, que es el que
// los formatea mientras se escribe) — los dos se parsean igual, de ahí un solo helper. No
// es montoPositivo/montoNoNegativo de helpers/helpers.js porque ésos viven en el dominio de
// pesos colombianos; acá cantidad también pasa por el mismo parseo aunque no sea dinero.
const enteroPositivo = (valorCrudo) => {
    const texto = String(valorCrudo ?? '').trim();
    if (texto.startsWith('-')) return null;
    const limpio = texto.replace(/[^0-9]/g, '');
    const valor = parseInt(limpio, 10);
    return Number.isFinite(valor) && valor > 0 ? valor : null;
};

// Forma corta de la presentación para un texto en línea ("950 kg"). Vive en helpers/insumos.js
// junto a UNIDADES_COMPRA; se reexporta con el nombre que ya usaba este módulo.
export { UNIDAD_COMPRA_CORTA as UNIDAD_ETIQUETA_CORTA } from './insumos.js';

// Valida una línea de la orden contra el catálogo real — nunca confía en nombre/código que
// mande el navegador (whitelist, CLAUDE.md §12): nombreMaterial/codigoMaterialDxf se
// recalculan acá a partir del material real, no se toman del body.
export const validarLineaOrden = async (linea = {}) => {
    const errores = {};

    const idMaterial = String(linea.idMaterial ?? '').trim();
    let material = null;
    if (!idMaterial) {
        errores.idMaterial = 'Elige un insumo.';
    } else {
        material = await Material.findOne({ where: { idMaterial, activo: true } });
        if (!material) errores.idMaterial = 'Ese insumo no existe o está suspendido.';
    }

    const cantidad = enteroPositivo(linea.cantidad);
    if (cantidad === null) errores.cantidad = 'La cantidad debe ser un número mayor a 0.';

    // Presentación de esta compra (kg, bolsa, rollo…): la de la línea si es una válida, si no
    // la que el material trae por defecto. Un mismo insumo puede comprarse distinto cada vez.
    const presentacionTxt = String(linea.unidadCompra ?? '').trim();
    if (presentacionTxt && !UNIDADES_COMPRA.some(u => u.valor === presentacionTxt)) {
        errores.unidadCompra = 'Elige una presentación de la lista.';
    }

    // La materia prima puede ir SIN precio (seDeclaraEnPortal, helpers/insumos.js): lo pone el
    // proveedor con su valor por kilo al despachar, o se escribe al recibir. Si se escribe,
    // tiene que ser mayor a 0 igual que en cualquier otra línea.
    const valorVacio = String(linea.valorUnitario ?? '').trim() === '';
    const valorUnitario = valorVacio ? null : enteroPositivo(linea.valorUnitario);
    if (valorUnitario === null && !(valorVacio && seDeclaraEnPortal(material))) {
        errores.valorUnitario = 'El valor unitario debe ser mayor a 0.';
    }

    let idAtributoColor = null;
    const colorTxt = String(linea.idAtributoColor ?? '').trim();
    if (colorTxt) {
        const color = await Atributos.findOne({ where: { idAtributo: colorTxt, tipo: 'COLOR', codigo2: { [Op.is]: null } } });
        if (!color) errores.idAtributoColor = 'Elige un color simple del catálogo (no uno combinado).';
        else idAtributoColor = color.idAtributo;
    }

    // Lo demás ("Composición", "Ancho"...) es texto libre del usuario: se acepta como un
    // objeto plano de string→string, sin validar su contenido (no hay catálogo detrás).
    let caracteristicas = null;
    if (linea.caracteristicas && typeof linea.caracteristicas === 'object' && !Array.isArray(linea.caracteristicas)) {
        const limpio = Object.entries(linea.caracteristicas)
            .map(([k, v]) => [String(k).trim().slice(0, 40), String(v ?? '').trim().slice(0, 200)])
            .filter(([k, v]) => k && v);
        if (limpio.length) caracteristicas = Object.fromEntries(limpio);
    }

    if (Object.keys(errores).length) return { errores };

    const valorTotal = valorUnitario === null ? null : round2(cantidad * valorUnitario);
    return {
        datos: {
            idMaterial: material.idMaterial,
            nombreMaterial: material.nombre,
            codigoMaterialDxf: material.codigoMaterial,
            cantidad,
            unidadCompra: presentacionTxt || material.unidadCompra,
            valorUnitario,
            valorTotal,
            idAtributoColor,
            caracteristicas
        }
    };
};

// Suma las líneas ya validadas (ver validarLineaOrden) en los totales de la cabecera.
// round2 en cada paso, nunca al final sobre una suma ya arrastrando error de punto
// flotante — mismo patrón que `procesarFactura` (round2 por línea, controller/tienda/posController.js).
// Una línea con precio POR DEFINIR (valorTotal null) no suma: el total de la orden es el de
// lo que ya tiene precio, y la pantalla avisa cuántas líneas faltan (lineasSinPrecio).
export const calcularTotalesOrden = (lineasValidas, porcentajeIva = IVA_PORCENTAJE_DEFECTO) => {
    const subtotal = round2(lineasValidas.reduce((acc, l) => acc + (Number(l.valorTotal) || 0), 0));
    const valorIva = round2(subtotal * (Number(porcentajeIva) / 100));
    const total = round2(subtotal + valorIva);
    return { subtotal, valorIva, total };
};

/** Cuántas líneas tienen el precio por definir (materia prima sin valor todavía). */
export const lineasSinPrecio = (lineas) => lineas.filter(l => l.valorUnitario === null || l.valorUnitario === undefined).length;

/** Totales de la orden recalculados sobre lo que de verdad está en la base, nunca sobre el navegador. */
export const totalesDesdeBase = async (idOrdenCompra, porcentajeIva, transaction) => {
    const lineas = await DetallesOrdenCompra.findAll({ where: { idOrdenCompra }, attributes: ['valorTotal'], transaction, raw: true });
    return calcularTotalesOrden(lineas, porcentajeIva);
};

/** Recalcula y guarda los totales de la cabecera (dentro de la transacción del llamador). */
export const actualizarTotalesOrden = async (orden, transaction) => {
    const totales = await totalesDesdeBase(orden.idOrdenCompra, orden.porcentajeIva, transaction);
    await OrdenesCompra.update(totales, { where: { idOrdenCompra: orden.idOrdenCompra }, transaction });
    return totales;
};

/**
 * Fija el precio de una línea que lo tenía POR DEFINIR. Update condicionado a que siga en
 * NULL (CLAUDE.md §9): si alguien ya lo puso, no se pisa. Devuelve si lo fijó.
 */
export const fijarPrecioLinea = async (detalle, valorUnitario, transaction) => {
    const [filas] = await DetallesOrdenCompra.update(
        { valorUnitario, valorTotal: round2(Number(detalle.cantidad) * valorUnitario) },
        { where: { idDetalleOrdenCompra: detalle.idDetalleOrdenCompra, valorUnitario: { [Op.is]: null } }, transaction }
    );
    return filas > 0;
};

/**
 * Precio de la línea según el valor por kilo que el proveedor declaró en sus rollos
 * (decidido con el dueño el 2026-12-01). Solo se puede traducir cuando la línea se pidió:
 *  - por kilo: el promedio del valor por kilo, ponderado por el peso de cada rollo;
 *  - por rollo: lo que cobra por los rollos declarados (Σ peso × valor) entre cuántos son.
 * Por metro (u otra presentación) el kilo no se traduce —el portal no pide metros—: null, y el
 * precio se escribe al recibir. Solo cuentan los rollos que traen valor. En pesos enteros.
 */
export const precioDesdeRollos = (unidadCompra, rollos) => {
    const conValor = rollos.filter(r => Number(r.valorKg) > 0 && Number(r.pesoKg) > 0);
    if (!conValor.length) return null;
    const cobrado = conValor.reduce((acc, r) => acc.plus(dec(r.pesoKg).times(dec(r.valorKg))), dec(0));
    let precio = null;
    if (unidadCompra === 'kg') precio = cobrado.div(conValor.reduce((acc, r) => acc.plus(dec(r.pesoKg)), dec(0)));
    else if (unidadCompra === 'rollo') precio = cobrado.div(conValor.length);
    if (!precio) return null;
    const entero = precio.toDecimalPlaces(0).toNumber();
    return entero > 0 ? entero : null;
};

// Cabecera de la orden: proveedor(es), tipo, fechas, notas. El estado y los totales los
// decide el controlador (dependen de si es "guardar borrador" o "crear orden", y de las
// líneas). Async porque valida los proveedores contra la base — nunca confía en qué dice
// el navegador que existe (CLAUDE.md §12).
export const validarCabeceraOrden = async (body = {}) => {
    const errores = {};

    const tipo = String(body.tipo ?? 'orden_compra');
    if (!TIPOS_ORDEN.some(t => t.valor === tipo)) errores.tipo = 'Elige cotización u orden de compra.';

    // Una orden de compra es siempre de UN proveedor; una cotización puede pedirse a
    // varios a la vez (cada uno termina en su propia fila, ver insertarOrden en
    // ordenesCompraController.js) — pero también puede ser a uno solo, eso es válido.
    const idsProveedor = [...new Set(
        (Array.isArray(body.idProveedores) ? body.idProveedores : [])
            .map(id => String(id ?? '').trim())
            .filter(Boolean)
    )];
    if (!idsProveedor.length) {
        errores.idProveedores = 'Selecciona al menos un proveedor registrado.';
    } else if (tipo === 'orden_compra' && idsProveedor.length > 1) {
        errores.idProveedores = 'Una orden de compra es para un solo proveedor — usa "Cotización" para pedir a varios a la vez.';
    } else {
        // Una sola consulta con Op.in para los N proveedores, no un findOne por cada uno
        // dentro de un map (CLAUDE.md §7).
        const encontrados = await Provedores.findAll({ where: { idProveedor: { [Op.in]: idsProveedor } }, attributes: ['razonSocial', 'estado'], raw: true });
        const suspendidos = encontrados.filter(p => !p.estado);
        if (encontrados.length !== idsProveedor.length) errores.idProveedores = 'Uno o más proveedores elegidos ya no existen.';
        else if (suspendidos.length) errores.idProveedores = `${suspendidos.map(p => p.razonSocial).join(', ')}: suspendido, no recibe órdenes nuevas.`;
    }

    const fechaOrdenTxt = String(body.fechaOrden ?? '').trim();
    const fechaOrden = fechaOrdenTxt && !Number.isNaN(Date.parse(fechaOrdenTxt)) ? fechaOrdenTxt : null;
    if (!fechaOrden) errores.fechaOrden = 'Escribe la fecha de la orden.';

    let fechaEntregaEstimada = null;
    const fechaEntregaTxt = String(body.fechaEntregaEstimada ?? '').trim();
    if (fechaEntregaTxt) {
        if (Number.isNaN(Date.parse(fechaEntregaTxt))) {
            errores.fechaEntregaEstimada = 'La fecha estimada de entrega no es válida.';
        } else if (fechaOrden && fechaEntregaTxt < fechaOrden) {
            errores.fechaEntregaEstimada = 'La entrega no puede ser antes de la fecha de la orden.';
        } else {
            fechaEntregaEstimada = fechaEntregaTxt;
        }
    }

    const notas = String(body.notas ?? '').trim().slice(0, 1000) || null;

    // Solo un booleano, nunca un porcentaje que mande el navegador (whitelist, CLAUDE.md
    // §12): si el proveedor ya cotizó los valores con IVA incluido, el controlador decide
    // el porcentaje real (0) — acá no se confía en ningún número que llegue del cliente.
    const ivaIncluido = Boolean(body.ivaIncluido);

    if (Object.keys(errores).length) return { errores };
    return { datos: { idProveedores: idsProveedor, tipo, fechaOrden, fechaEntregaEstimada, notas, ivaIncluido } };
};

// Edición de una orden YA creada (admin/insumos/compra/:idOrdenCompra). Estado, notas y
// fecha de entrega estimada se pueden cambiar sin importar el tipo ni el estado actual —
// cualquier transición es válida, el operador decide. Los insumos (agregar, quitar, o
// "editar" una línea — que por dentro es quitar la vieja y agregar la corregida, ver
// src/js/ordenCompraDetalle.js) SOLO se tocan en una cotización que no llegó todavía a un
// estado terminal: una orden de compra formal que hay que corregir se anula
// (estado='cancelada') y se hace otra, no se reescribe — regla del operador, igual
// principio que "un pedido web es inmodificable desde el POS" (CLAUDE.md §5.11): lo que ya
// se comprometió con un proveedor no se edita por detrás.
// Agregar, quitar o editar insumos (decidido con el dueño el 2026-11-26): una cotización que
// no llegó a un estado final, y una orden de compra en borrador o enviada (todavía no avanzó:
// el proveedor no envió su despacho ni llegó nada). Lo que ya entró al inventario no se toca.
// Una orden enviada está en el portal del proveedor: el cambio le llega en vivo.
export const permiteEditarLineasOrden = (orden) => {
    if (orden.entroAlInventario) return false;
    if (orden.tipo === 'cotizacion') return !['recibida', 'cancelada'].includes(orden.estado);
    return ['borrador', 'enviada'].includes(orden.estado);
};

export const validarEdicionOrden = async (body = {}, ordenActual) => {
    const errores = {};

    const estado = String(body.estado ?? '');
    if (!ESTADOS_ORDEN.some(e => e.valor === estado)) errores.estado = 'Elige un estado válido.';
    // "Recibida" se gana recibiendo, no eligiéndola: el que mete la mercancía al inventario es
    // "Recibir orden" (recibirOrden). Antes el estado se podía cambiar a mano y la orden
    // quedaba "Recibida" sin que nada entrara al inventario.
    else if (estado === 'recibida' && ordenActual.estado !== 'recibida') {
        errores.estado = 'Para dejarla en Recibida usa "Recibir orden": así lo que llegó entra al inventario.';
    }
    // Y al revés: lo que ya entró al inventario no se deshace cambiando el estado (se corrige
    // con un ajuste en el perfil del insumo).
    else if (ordenActual.entroAlInventario && estado !== 'recibida') {
        errores.estado = 'Esta orden ya entró al inventario: no se le cambia el estado. Si algo llegó mal, corrígelo con un ajuste en el perfil del insumo.';
    }

    const notas = String(body.notas ?? '').trim().slice(0, 1000) || null;

    let fechaEntregaEstimada = null;
    const fechaEntregaTxt = String(body.fechaEntregaEstimada ?? '').trim();
    if (fechaEntregaTxt) {
        if (Number.isNaN(Date.parse(fechaEntregaTxt))) {
            errores.fechaEntregaEstimada = 'La fecha estimada de entrega no es válida.';
        } else if (fechaEntregaTxt < ordenActual.fechaOrden) {
            errores.fechaEntregaEstimada = 'La entrega no puede ser antes de la fecha de la orden.';
        } else {
            fechaEntregaEstimada = fechaEntregaTxt;
        }
    }

    const permiteLineas = permiteEditarLineasOrden(ordenActual);

    const lineasNuevas = [];
    let idsLineasEliminar = [];
    if (permiteLineas) {
        // Whitelist contra las líneas reales de ESTA orden (CLAUDE.md §12) — un id que no
        // está entre las que ya tiene la orden se ignora en silencio, nunca borra la línea
        // de otra orden.
        idsLineasEliminar = (Array.isArray(body.idsLineasEliminar) ? body.idsLineasEliminar : [])
            .map(id => parseInt(id, 10))
            .filter(id => Number.isInteger(id) && ordenActual.idsLineasActuales.includes(id));

        const nuevasBody = Array.isArray(body.lineasNuevas) ? body.lineasNuevas : [];
        const erroresLineas = [];
        const revisar = [];
        for (let i = 0; i < nuevasBody.length; i++) {
            const { errores: errLinea, datos } = await validarLineaOrden(nuevasBody[i]);
            if (errLinea) erroresLineas.push({ indice: i, errores: errLinea });
            else { lineasNuevas.push(datos); revisar.push({ indice: i, linea: datos }); }
        }
        if (!erroresLineas.length) {
            const conservadas = (ordenActual.lineasActuales || []).filter(l => !idsLineasEliminar.includes(l.idDetalleOrdenCompra));
            erroresLineas.push(...await revisarLineasOrden({ nuevas: revisar, existentes: conservadas }));
        }
        if (erroresLineas.length) errores.lineasNuevas = erroresLineas;
    }

    if (Object.keys(errores).length) return { errores };
    return { datos: { estado, notas, fechaEntregaEstimada, lineasNuevas, idsLineasEliminar, permiteLineas } };
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// Alta de un color SIMPLE nuevo en ATRIBUTOS, desde la caja de colores de "Agregar insumo"
// (admin/insumos/compra) — si el que se necesita no está en el catálogo. Siempre
// codigo2=null: esta caja solo maneja colores simples (ver coloresSimplesDisponibles), un
// combinado no se da de alta acá.
export const validarColorNuevo = async (body = {}) => {
    const errores = {};

    const valor = String(body.valor ?? '').trim();
    if (!valor) errores.valor = 'Escribe el nombre del color.';
    else if (valor.length > 100) errores.valor = 'El nombre no puede pasar de 100 caracteres.';

    const codigo1 = String(body.codigo1 ?? '').trim();
    if (!HEX_COLOR.test(codigo1)) errores.codigo1 = 'Elige un color válido.';

    if (Object.keys(errores).length) return { errores };

    // Nombre repetido entre los colores (simples o combinados, da igual): uno nuevo con el
    // mismo nombre que ya existe confundiría el catálogo, aunque el combinado no se use acá.
    const existente = await Atributos.findOne({
        where: { tipo: 'COLOR', valor: { [Op.like]: valor } },
        attributes: ['idAtributo']
    });
    if (existente) return { errores: { valor: `Ya existe un color "${valor}" en el catálogo.` } };

    return { datos: { tipo: 'COLOR', valor, codigo1, codigo2: null } };
};

// ── Recibir una orden (admin/insumos/compra/:idOrdenCompra, "Recibir orden") ────────────
// Lo que de verdad llegó puede diferir de lo pedido (entrega parcial, completa o con
// excedente) — por eso cada línea trae su propia cantidadRecibida editable, nunca se asume
// que llegó exactamente lo pedido. Disponible para cualquier tipo/estado salvo 'cancelada'
// (no tiene sentido recibir algo que se anuló) — y también para una orden que YA está
// 'recibida', para poder corregir una cantidad mal anotada sin tener que anular y rehacer
// toda la orden.
// Solo una ORDEN DE COMPRA se recibe: recibir es lo que mete la mercancía al inventario de
// insumos, y una cotización todavía no es una compra (se convierte primero, convertirACompra).
export const permiteRecibirOrden = (orden) => orden.tipo === 'orden_compra' && orden.estado !== 'cancelada';

// Los rollos que llegan de una línea por rollo: los declarados que se confirmaron (por código,
// con los kilos del despacho) y los que no venían en él (con los kilos escritos).
const rollosQueLlegan = (cuerpo, declarados) => {
    if (!Array.isArray(cuerpo) || !cuerpo.length) return { error: 'confirma los rollos que llegaron.' };
    if (cuerpo.length > ROLLOS_POR_LINEA_MAX) return { error: `máximo ${ROLLOS_POR_LINEA_MAX} rollos por recepción.` };
    const porCodigo = new Map(declarados.map(d => [d.codigo, d]));
    const vistos = new Set();
    const rollos = [];
    for (const r of cuerpo) {
        if (r?.codigo !== undefined && r?.codigo !== null) {
            const d = porCodigo.get(String(r.codigo));
            if (!d) return { error: `el rollo ${String(r.codigo).slice(0, 20)} no está en lo que declaró el proveedor o ya entró: recarga la página.` };
            if (vistos.has(d.codigo)) return { error: `${d.codigo} está dos veces.` };
            vistos.add(d.codigo);
            rollos.push({ codigo: d.codigo, pesoKg: d.pesoKg, lote: d.lote ?? null });
            continue;
        }
        const kg = pesoRolloDesdeTexto(r?.pesoKg);
        if (!kg) return { error: `escribe los kilos de cada rollo que no venía en el despacho (mayor a 0, hasta ${PESO_ROLLO_MAX_KG} kg).` };
        rollos.push({ codigo: null, pesoKg: kg.toString() });
    }
    return { rollos };
};

/**
 * Devolver rollos al recibir (2026-12-02, helpers/despachosProveedor.js devolverRollosDeclarados).
 * Valida las devoluciones de una línea: [{ codigo, motivo }] contra los rollos declarados que
 * todavía no entraron (`declarados`: [{ codigo }]). Devuelve { devueltos } o { error }.
 */
function validarDevoluciones(cuerpo, declarados) {
    if (cuerpo === undefined || cuerpo === null) return { devueltos: [] };
    if (!Array.isArray(cuerpo)) return { error: 'las devoluciones no son válidas: recarga la página.' };
    const validos = new Set(declarados.map(d => d.codigo));
    const vistos = new Set();
    const devueltos = [];
    for (const d of cuerpo) {
        const codigo = String(d?.codigo ?? '').trim().slice(0, 20);
        if (!validos.has(codigo)) return { error: `el rollo ${codigo || '?'} no está en lo que declaró el proveedor o ya entró: recarga la página.` };
        if (vistos.has(codigo)) return { error: `${codigo} se devuelve dos veces.` };
        vistos.add(codigo);
        const motivo = leerMotivoRollo(d?.motivo);
        if (!motivo) return { error: `escribe por qué se devuelve ${codigo} (entre ${MOTIVO_ROLLO_MIN} y ${MOTIVO_ROLLO_MAX} caracteres).` };
        devueltos.push({ codigo, motivo });
    }
    return { devueltos };
}

// Recepción de una orden = entrada al inventario de insumos (PLAN_COSTEO_PRODUCCION.md §2).
// Es ACUMULATIVA: cada recepción dice cuánto llega AHORA de cada línea, se suma a lo ya
// recibido y entra como su propia capa de inventario (con su costo). Corregir hacia abajo
// algo ya recibido no se hace acá sino con un ajuste en el perfil del insumo: lo recibido ya
// es inventario y puede estar gastado.
//
// Por línea llega `cantidadLlega` (en la presentación de la línea: kg, bolsas…) y, si la
// presentación no tiene conversión fija a la unidad de consumo, `contenido` (cuánto trae
// cada una). Whitelist contra las líneas reales (CLAUDE.md §12): un id ajeno se ignora.
// `detalles` trae cada línea con su `material` (unidadConsumo).
//
// Tela pedida POR ROLLO (decidido con el dueño el 2026-12-01): no se miden al recibir. Llega
// `rollos`: [{ codigo }] por cada rollo declarado por el proveedor que se confirmó con el
// interruptor (sus kilos los pone el despacho, nunca el navegador) y [{ pesoKg }] por cada
// uno que no venía en el despacho. `declarados`: Map idDetalle → [{ codigo, pesoKg }], los
// rollos declarados de esa línea que todavía no entraron (codigosReservados).
// En esas líneas puede llegar además `devueltos`: [{ codigo, motivo }], rollos declarados que
// se devuelven al proveedor (no entran). Una línea puede traer solo devoluciones.
export const validarRecepcionOrden = (body = {}, detalles = [], declarados = new Map()) => {
    const porId = new Map(detalles.map(d => [d.idDetalleOrdenCompra, d]));
    const vistas = new Set();
    const cuerpoLineas = Array.isArray(body.lineas) ? body.lineas : [];

    const lineas = [];
    const errores = [];
    const devueltos = [];
    for (const l of cuerpoLineas) {
        const id = parseInt(l?.idDetalleOrdenCompra, 10);
        const detalle = porId.get(id);
        if (!detalle || vistas.has(id)) continue;
        vistas.add(id);

        // Rollos que se devuelven al proveedor (solo de una tela pedida por rollo).
        const porRollo = detalle.unidadCompra === 'rollo' && esTelaPorRollo(detalle.material);
        const dev = porRollo ? validarDevoluciones(l?.devueltos, declarados.get(id) || []) : { devueltos: [] };
        if (dev.error) {
            errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: ${dev.error}` });
            continue;
        }
        const devueltosLinea = new Set(dev.devueltos.map(d => d.codigo));
        devueltos.push(...dev.devueltos.map(d => ({ ...d, idDetalleOrdenCompra: id })));

        const llega = cantidadValida(l?.cantidadLlega, { permitirCero: true });
        if (!llega) {
            errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: la cantidad que llega debe ser un número mayor o igual a 0.` });
            continue;
        }
        if (llega.eq(0)) continue;   // de esta línea no llegó nada ahora

        // Línea con precio por definir (materia prima sin valor y sin el del proveedor): se
        // escribe ahora, porque de él sale el costo del inventario y nunca entra a $0
        // (decidido con el dueño el 2026-12-01).
        let valorUnitario = null;
        if (detalle.valorUnitario === null) {
            valorUnitario = enteroPositivo(l?.valorUnitario);
            if (valorUnitario === null) {
                errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: escribe su valor unitario (mayor a 0); la línea no tiene precio y de él sale el costo del inventario.` });
                continue;
            }
        }

        // Tela comprada por rollo: entra cada rollo confirmado, SIN MEDIR (helpers/rollosTela.js).
        if (detalle.unidadCompra === 'rollo' && esTelaPorRollo(detalle.material)) {
            const r = rollosQueLlegan(l?.rollos, declarados.get(id) || []);
            if (r.error) {
                errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: ${r.error}` });
                continue;
            }
            const ambos = r.rollos.find(x => x.codigo && devueltosLinea.has(x.codigo));
            if (ambos) {
                errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: ${ambos.codigo} no puede llegar y devolverse a la vez.` });
                continue;
            }
            if (!llega.eq(r.rollos.length)) {
                errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: llegan ${r.rollos.length} rollo(s) confirmados, no ${llega.toString()}.` });
                continue;
            }
            lineas.push({ detalle, llega, contenido: null, fijo: false, rollosSinMedir: r.rollos, valorUnitario });
            continue;
        }

        const r = resolverContenido({
            presentacion: detalle.unidadCompra || 'unidad',
            unidadConsumo: detalle.material?.unidadConsumo || 'unidad',
            contenidoCrudo: l?.contenido
        });
        if (r.error) errores.push({ idDetalleOrdenCompra: id, mensaje: `${detalle.nombreMaterial}: ${r.error}` });
        else lineas.push({ detalle, llega, contenido: r.contenido, fijo: r.fijo, valorUnitario });
    }

    if (!errores.length && !lineas.length && !devueltos.length) errores.push({ mensaje: 'Escribe cuánto llegó de al menos un insumo.' });
    if (errores.length) return { errores };
    return { datos: { lineas, devueltos } };
};

// ── Bitácora de movimientos (ORDENES_COMPRA_HISTORIAL) ──────────────────────────────────
// Una sola función para escribir la fila, llamada desde las cuatro acciones que mutan una
// orden (crear, guardar cambios, convertir, recibir) — así el "quién/cuándo" se arma una
// sola vez, igual criterio que PRODUCTOS_CAMBIOS_PRECIO o PEDIDOS_WEB_HISTORIAL_ESTADO
// (CLAUDE.md §6/§5.11): nombre del usuario y del empleado CONGELADOS al momento del
// movimiento, no se vuelven a leer de USUARIOS/EMPLEADOS cada vez que se muestra la fila.
export const registrarMovimientoOrden = ({ idOrdenCompra, accion, resumen, usuario, empleado, transaction }) =>
    OrdenesCompraHistorial.create({
        idOrdenCompra,
        accion,
        resumen,
        idUsuario: usuario.idUsuario,
        usuarioNombre: `${usuario.nombreUsuario} ${usuario.apellidoUsuario || ''}`.trim(),
        idEmpleado: empleado?.idEmpleado ?? null,
        empleadoNombre: empleado?.nombre ?? null,
        empleadoCodigo: empleado?.codigoEmpleado ?? null
    }, { transaction });
