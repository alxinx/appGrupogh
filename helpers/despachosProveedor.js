import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import {
    OrdenesCompra, DetallesOrdenCompra, DespachoProveedor, DespachoProveedorRollo, DespachoProveedorEstado, OrdenesCompraHistorial
} from '../models/index.js';
import { errorPublico } from './helpers.js';
import { siguienteNumero } from './secuencias.js';
import { dec, a4 } from './unidadesInsumo.js';
import { seDeclaraEnPortal } from './insumos.js';
import { precioDesdeRollos, fijarPrecioLinea, actualizarTotalesOrden, registrarMovimientoOrden } from './ordenesCompra.js';
import { money, round2 } from './formatMoney.js';
import { PESO_ROLLO_MAX_KG, DECIMALES_PESO_ROLLO, nuevoLote, devolverRollosEnBodega } from './rollosTela.js';

// Despacho que el proveedor declara en el portal (entrega 2, CLAUDE.md §6.3). Única copia de
// las reglas: el navegador recibe LIMITES_DESPACHO y valida con lo mismo mientras se escribe,
// pero lo que cuenta es esto, que corre en cada guardado y en el envío. Nada de lo declarado
// toca el inventario: es lo que el proveedor DICE que manda; GH pesa y mide al recibir.

/**
 * El operador quitó o reemplazó líneas de una orden que el proveedor tiene abierta en el
 * portal. Los rollos que el proveedor ya guardó en su BORRADOR de esas líneas no se pierden
 * si la tela sigue en la orden (mismo insumo, color y presentación: editar una línea es
 * quitarla y agregarla de nuevo): pasan a la línea nueva. Si la tela ya no está, se
 * descartan y se devuelve cuáles, para el historial y el aviso al proveedor.
 * Un rollo de un despacho YA ENVIADO no se mueve ni se borra: esa línea no se puede quitar.
 * Corre dentro de la transacción del llamador, con las líneas nuevas ya creadas y ANTES de
 * borrar las viejas (la llave foránea de los rollos lo exige).
 */
export async function reubicarRollosBorrador({ idOrdenCompra, idsQuitadas, transaction }) {
    if (!idsQuitadas.length) return { movidos: 0, descartados: [] };
    const rollos = await DespachoProveedorRollo.findAll({
        where: { idDetalleOrdenCompra: idsQuitadas },
        include: [{ model: DespachoProveedor, as: 'despacho', attributes: ['estado', 'idOrdenCompra'], where: { idOrdenCompra } }],
        transaction
    });
    if (rollos.some(r => r.despacho.estado !== 'borrador')) {
        throw errorPublico('El proveedor ya envió rollos de un insumo que quitaste o cambiaste: ese insumo ya no se puede modificar.', 409);
    }
    if (!rollos.length) return { movidos: 0, descartados: [] };

    const lineas = await DetallesOrdenCompra.findAll({
        where: { idOrdenCompra },
        include: [{ association: 'material', attributes: ['tipo', 'unidadConsumo'] }, { association: 'color', attributes: ['valor'] }],
        transaction
    });
    const clave = (l) => `${l.idMaterial}|${l.idAtributoColor ?? ''}|${l.unidadCompra ?? ''}`;
    const destinos = new Map(lineas
        .filter(l => !idsQuitadas.includes(l.idDetalleOrdenCompra) && seDeclaraEnPortal(l.material))
        .map(l => [clave(l), l.idDetalleOrdenCompra]));

    let movidos = 0;
    const descartados = [];
    for (const vieja of lineas.filter(l => idsQuitadas.includes(l.idDetalleOrdenCompra))) {
        const ids = rollos.filter(r => r.idDetalleOrdenCompra === vieja.idDetalleOrdenCompra).map(r => r.idRolloDeclarado);
        if (!ids.length) continue;
        const destino = destinos.get(clave(vieja));
        if (destino) {
            await DespachoProveedorRollo.update({ idDetalleOrdenCompra: destino }, { where: { idRolloDeclarado: ids }, transaction });
            movidos += ids.length;
        } else {
            await DespachoProveedorRollo.destroy({ where: { idRolloDeclarado: ids }, transaction });
            descartados.push({ material: vieja.nombreMaterial, color: vieja.color?.valor || null, rollos: ids.length });
        }
    }
    return { movidos, descartados };
}

export const LIMITES_DESPACHO = {
    maxRollos: 500,          // por despacho
    maxPesoKg: PESO_ROLLO_MAX_KG,   // helpers/rollosTela.js: el mismo tope al recibir
    decimalesPeso: DECIMALES_PESO_ROLLO,
    maxMetros: 2000,
    decimalesMetros: 2,
    maxCodigo: 40,
    maxValorKg: 999999,      // $ por kilo; más que esto es un error de dedo
    decimalesValor: 2,
    minFirma: 3,
    maxFirma: 120
};

const RE_NUMERO = /^\d{1,6}(\.\d{1,6})?$/;
const RE_CODIGO = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]*$/;
const RE_FIRMA = /^[\p{L}][\p{L} '.-]*$/u;

const limpiar = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '');

/** Un número positivo con a lo sumo `decimales`, como string normalizado, o un mensaje de error. */
/**
 * Valor en pesos como lo escribe una persona en Colombia: "18.500", "$ 18.500", "18500",
 * "18.500,50". El punto con tres cifras detrás es de miles; la coma, de decimales.
 */
function valorEnPesos(valor) {
    if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
    let t = limpiar(valor).replace(/\$/g, '').replace(/\s/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d+,\d+$/.test(t)) t = t.replace(',', '.');
    return t;
}

function numeroPositivo(valor, { maximo, decimales, nombre }) {
    let texto = typeof valor === 'number' && Number.isFinite(valor) ? String(valor) : limpiar(valor);
    if (/^\d+,\d+$/.test(texto)) texto = texto.replace(',', '.');   // "25,1": la coma decimal de Colombia
    if (!RE_NUMERO.test(texto)) return { error: `Escribe ${nombre} con números (usa punto o coma para los decimales).` };
    const d = dec(texto);
    if (d.lte(0)) return { error: `${nombre[0].toUpperCase()}${nombre.slice(1)} tiene que ser mayor que cero.` };
    if (d.gt(maximo)) return { error: `${nombre[0].toUpperCase()}${nombre.slice(1)} no puede pasar de ${maximo.toLocaleString('es-CO')}.` };
    if (d.decimalPlaces() > decimales) return { error: `Usa máximo ${decimales} decimales.` };
    return { valor: d.toFixed(decimales) };
}

// Qué se declara en el portal: vive en helpers/insumos.js (también decide qué línea de una
// orden puede ir sin precio); se reexporta acá, donde lo importan el portal y el controlador.
export { seDeclaraEnPortal };

export const lineasDeclarables = (detalles) => detalles.filter(d => seDeclaraEnPortal(d.material));

/**
 * Cuántos rollos se pidieron de una línea, si se pidió POR ROLLOS (decidido con el dueño el
 * 2026-11-26: el proveedor no agrega rollos, los pone el operador en la orden). Una línea
 * pedida por kilo o por metro no dice cuántos rollos son: null, sin tope.
 */
export const rollosPedidos = (detalle) => (detalle.unidadCompra === 'rollo' ? Math.floor(Number(detalle.cantidad)) : null);

/**
 * Rollos ya enviados por línea en despachos anteriores: Map idDetalleOrdenCompra → n. Un rollo
 * devuelto no cuenta (2026-12-02): el proveedor lo reemplaza con otro del mismo color.
 */
export async function rollosEnviadosPorLinea(idOrdenCompra, transaction) {
    const filas = await DespachoProveedorRollo.findAll({
        where: { devueltoEn: null },
        attributes: ['idDetalleOrdenCompra', [db.fn('COUNT', db.col('idRolloDeclarado')), 'n']],
        include: [{ model: DespachoProveedor, as: 'despacho', attributes: [], where: { idOrdenCompra, estado: 'enviado' } }],
        group: ['idDetalleOrdenCompra'], raw: true, transaction
    });
    return new Map(filas.map(f => [f.idDetalleOrdenCompra, Number(f.n)]));
}

/** Los rollos de una línea que pasan de lo pedido (menos lo ya enviado). [] si no sobra ninguno. */
function rollosQueSobran(rollos, declarables, enviados) {
    const errores = [];
    const contados = new Map();
    rollos.forEach((r, indice) => {
        const linea = declarables.find(d => d.idDetalleOrdenCompra === r.idDetalleOrdenCompra);
        const pedidos = linea && rollosPedidos(linea);
        if (pedidos === null || pedidos === undefined) return;
        const cupo = Math.max(0, pedidos - (enviados.get(r.idDetalleOrdenCompra) || 0));
        const n = (contados.get(r.idDetalleOrdenCompra) || 0) + 1;
        contados.set(r.idDetalleOrdenCompra, n);
        if (n > cupo) {
            const ya = enviados.get(r.idDetalleOrdenCompra) || 0;
            errores.push({ indice, campo: 'pesoKg', mensaje: `La orden pide ${pedidos} rollo${pedidos === 1 ? '' : 's'} de esta tela${ya ? ` y ya enviaste ${ya}` : ''}: este sobra.` });
        }
    });
    return errores;
}

/**
 * Valida los rollos que manda el navegador (o salen del Excel). `rollos` es
 * [{ idLinea, pesoKg, metros?, codigo? }]. Devuelve { errores, rollos }: `errores` es una
 * lista de { indice, campo, mensaje } para pintarla en la fila exacta; `rollos` sale
 * normalizado solo si no hubo ningún error.
 */
export function validarRollosDeclarados(rollos, declarables, { enviados = new Map() } = {}) {
    const errores = [];
    if (!Array.isArray(rollos)) return { errores: [{ indice: null, campo: null, mensaje: 'No llegaron los rollos.' }], rollos: [] };
    if (rollos.length > LIMITES_DESPACHO.maxRollos) {
        return { errores: [{ indice: null, campo: null, mensaje: `Un despacho puede tener hasta ${LIMITES_DESPACHO.maxRollos} rollos.` }], rollos: [] };
    }

    const idsValidos = new Set(declarables.map(d => d.idDetalleOrdenCompra));
    const codigos = new Map();
    const limpios = rollos.map((r, indice) => {
        const fila = r && typeof r === 'object' ? r : {};
        const idLinea = Number(fila.idLinea);
        if (!Number.isInteger(idLinea) || !idsValidos.has(idLinea)) {
            errores.push({ indice, campo: 'idLinea', mensaje: 'Esa tela no está en esta orden.' });
        }

        const peso = numeroPositivo(fila.pesoKg, { maximo: LIMITES_DESPACHO.maxPesoKg, decimales: LIMITES_DESPACHO.decimalesPeso, nombre: 'el peso' });
        if (peso.error) errores.push({ indice, campo: 'pesoKg', mensaje: peso.error });

        let metrajeCm = null;
        if (fila.metros !== undefined && fila.metros !== null && limpiar(String(fila.metros)) !== '') {
            const metros = numeroPositivo(fila.metros, { maximo: LIMITES_DESPACHO.maxMetros, decimales: LIMITES_DESPACHO.decimalesMetros, nombre: 'los metros' });
            if (metros.error) errores.push({ indice, campo: 'metros', mensaje: metros.error });
            else metrajeCm = a4(dec(metros.valor).times(100));
        }

        // Valor por kilo: opcional. Es lo que el proveedor dice que cobra; no toca la orden.
        let valorKg = null;
        if (fila.valorKg !== undefined && fila.valorKg !== null && limpiar(String(fila.valorKg)) !== '') {
            const v = numeroPositivo(valorEnPesos(fila.valorKg), { maximo: LIMITES_DESPACHO.maxValorKg, decimales: LIMITES_DESPACHO.decimalesValor, nombre: 'el valor por kilo' });
            if (v.error) errores.push({ indice, campo: 'valorKg', mensaje: v.error });
            else valorKg = v.valor;
        }

        let codigo = null;
        const codigoTexto = limpiar(fila.codigo == null ? '' : String(fila.codigo));
        if (codigoTexto) {
            if (codigoTexto.length > LIMITES_DESPACHO.maxCodigo) errores.push({ indice, campo: 'codigo', mensaje: `El código puede tener hasta ${LIMITES_DESPACHO.maxCodigo} caracteres.` });
            else if (!RE_CODIGO.test(codigoTexto)) errores.push({ indice, campo: 'codigo', mensaje: 'Usa letras, números, guiones o puntos.' });
            else {
                const clave = codigoTexto.toUpperCase();
                if (codigos.has(clave)) errores.push({ indice, campo: 'codigo', mensaje: `Este código ya está en el rollo ${codigos.get(clave) + 1}.` });
                else { codigos.set(clave, indice); codigo = codigoTexto; }
            }
        }
        return { idDetalleOrdenCompra: idLinea, pesoKg: peso.valor, valorKg, metrajeCm, codigoProveedor: codigo };
    });

    // Una línea pedida por rollos no recibe más de los que pidió el operador.
    if (!errores.length) errores.push(...rollosQueSobran(limpios, declarables, enviados));
    return errores.length ? { errores, rollos: [] } : { errores, rollos: limpios };
}

/** "Nombre de quien despacha": obligatorio para enviar. Devuelve { valor } o { error }. */
function validarFirma(valor) {
    const texto = limpiar(valor).replace(/\s+/g, ' ');
    if (texto.length < LIMITES_DESPACHO.minFirma) return { error: 'Escribe tu nombre completo.' };
    if (texto.length > LIMITES_DESPACHO.maxFirma) return { error: `El nombre puede tener hasta ${LIMITES_DESPACHO.maxFirma} caracteres.` };
    if (!RE_FIRMA.test(texto)) return { error: 'El nombre solo lleva letras.' };
    return { valor: texto };
}

/** "12 rollos · 287,5 kg · 610 m" — para constancias, historial y correo. */
export function resumenRollos(rollos) {
    const kg = rollos.reduce((s, r) => s.plus(r.pesoKg), dec(0));
    const conMetros = rollos.filter(r => r.metrajeCm !== null && r.metrajeCm !== undefined);
    const m = conMetros.reduce((s, r) => s.plus(r.metrajeCm), dec(0)).div(100);
    const partes = [`${rollos.length} rollo${rollos.length === 1 ? '' : 's'}`, `${Number(kg.toFixed(3)).toLocaleString('es-CO')} kg`];
    if (conMetros.length) partes.push(`${Number(m.toFixed(2)).toLocaleString('es-CO')} m`);
    return partes.join(' · ');
}

const cortar = (texto, max) => String(texto || '').slice(0, max);

/** La orden con sus líneas y materiales, bloqueada para escribir. */
const ordenParaDespacho = (idOrdenCompra, transaction) => OrdenesCompra.findOne({
    where: { idOrdenCompra },
    include: [{ model: DetallesOrdenCompra, as: 'detalles', include: ['material'] }],
    transaction,
    lock: transaction.LOCK.UPDATE
});

/**
 * Guarda el borrador del despacho: reemplaza todos sus rollos por los que llegan. Si no hay
 * borrador, lo crea con el número siguiente. `origen` 'excel' deja esa constancia aparte.
 * La orden ya viene validada por el portal (motivoSinPortal); acá se revalida bajo bloqueo.
 */
export async function guardarBorradorDespacho({ idOrdenCompra, rollos, origen = 'guardado', ip, navegador, transaction, validarOrden }) {
    const orden = await ordenParaDespacho(idOrdenCompra, transaction);
    if (!orden || (validarOrden && validarOrden(orden))) throw errorPublico('Este pedido ya no admite cambios.', 409);

    const enviados = await rollosEnviadosPorLinea(idOrdenCompra, transaction);
    const { errores, rollos: limpios } = validarRollosDeclarados(rollos, lineasDeclarables(orden.detalles), { enviados });
    if (errores.length) throw Object.assign(errorPublico(errores.find(e => e.indice === null)?.mensaje || errores.find(e => /sobra/.test(e.mensaje))?.mensaje || 'Revisa los rollos marcados.', 422), { errores });

    let despacho = await DespachoProveedor.findOne({ where: { idOrdenCompra, estado: 'borrador' }, transaction, lock: transaction.LOCK.UPDATE });
    if (!despacho) {
        const anteriores = await DespachoProveedor.count({ where: { idOrdenCompra }, transaction });
        despacho = await DespachoProveedor.create({ idOrdenCompra, numero: anteriores + 1 }, { transaction });
    }

    await DespachoProveedorRollo.destroy({ where: { idDespacho: despacho.idDespacho }, transaction });
    const consecutivos = new Map();
    await DespachoProveedorRollo.bulkCreate(limpios.map(r => {
        const n = (consecutivos.get(r.idDetalleOrdenCompra) || 0) + 1;
        consecutivos.set(r.idDetalleOrdenCompra, n);
        return { ...r, idDespacho: despacho.idDespacho, consecutivo: n };
    }), { transaction });

    await DespachoProveedorEstado.create({
        idDespacho: despacho.idDespacho,
        accion: origen === 'excel' ? 'excel' : 'guardado',
        resumen: cortar(`${origen === 'excel' ? 'Cargó un Excel. ' : ''}Borrador: ${resumenRollos(limpios)}.`, 300),
        ip: cortar(ip, 64),
        navegador: cortar(navegador, 300)
    }, { transaction });

    return despacho;
}

/**
 * Envía el borrador: queda firmado y ya no se cambia. La orden pasa de 'enviada' a
 * 'confirmada' (el proveedor confirmó qué manda) y queda en su historial a nombre del
 * proveedor. Devuelve lo necesario para el correo y el aviso al panel.
 */
/**
 * Reserva el código definitivo (R-N, secuencia 'rollo_tela', la de INSUMOS_ROLLOS) de cada
 * rollo declarado que todavía no lo tiene, en el orden de `ids`. Con ese código el operador
 * imprime la etiqueta antes de recibir, y al recibir el rollo nace con él.
 */
export async function reservarCodigosRollos(ids, transaction) {
    if (!transaction) throw new Error('reservarCodigosRollos: va dentro de una transacción');
    for (const id of ids) {
        const n = await siguienteNumero('rollo_tela', transaction);
        await DespachoProveedorRollo.update({ codigoRollo: `R-${n}` }, { where: { idRolloDeclarado: id, codigoRollo: null }, transaction });
    }
}

/**
 * Reserva el lote de los rollos de un despacho que se envía (decidido con el dueño el
 * 2026-12-02): uno por línea (tela + color) del despacho, para que el lote salga en la
 * conciliación, la recepción y la etiqueta antes de que la tela llegue. Al recibir, los rollos
 * nacen con ese lote (es la tela + color de esa entrega).
 */
async function reservarLotesDespacho(rollos, transaction) {
    if (!transaction) throw new Error('reservarLotesDespacho: va dentro de una transacción');
    const porLinea = new Map();
    for (const r of rollos) porLinea.set(r.idDetalleOrdenCompra, [...(porLinea.get(r.idDetalleOrdenCompra) || []), r.idRolloDeclarado]);
    for (const ids of porLinea.values()) {
        await DespachoProveedorRollo.update({ lote: await nuevoLote(transaction) }, { where: { idRolloDeclarado: ids, lote: null }, transaction });
    }
}

export async function enviarDespacho({ idOrdenCompra, firmadoPor, confirmo, razonSocial, ip, navegador, transaction, validarOrden }) {
    if (confirmo !== true) throw Object.assign(errorPublico('Marca la casilla para confirmar los datos.', 422), { errores: [{ campo: 'confirmo', mensaje: 'Confirma que los datos son correctos.' }] });
    const firma = validarFirma(firmadoPor);
    if (firma.error) throw Object.assign(errorPublico(firma.error, 422), { errores: [{ campo: 'firmadoPor', mensaje: firma.error }] });

    const orden = await ordenParaDespacho(idOrdenCompra, transaction);
    if (!orden || (validarOrden && validarOrden(orden))) throw errorPublico('Este pedido ya no admite cambios.', 409);

    const despacho = await DespachoProveedor.findOne({
        where: { idOrdenCompra, estado: 'borrador' },
        include: [{ model: DespachoProveedorRollo, as: 'rollos' }],
        transaction, lock: transaction.LOCK.UPDATE
    });
    if (!despacho?.rollos?.length) throw errorPublico('Todavía no has registrado ningún rollo.', 409);
    // El operador pudo bajar la cantidad después de que el proveedor guardó: se revisa otra vez.
    const sobran = rollosQueSobran(despacho.rollos, lineasDeclarables(orden.detalles), await rollosEnviadosPorLinea(idOrdenCompra, transaction));
    if (sobran.length) throw errorPublico(`${sobran[0].mensaje.replace(': este sobra.', '')}. Revisa tus rollos antes de enviar.`, 409);

    const ahora = new Date();
    const [filas] = await DespachoProveedor.update(
        { estado: 'enviado', firmadoPor: firma.valor, enviadoEn: ahora },
        { where: { idDespacho: despacho.idDespacho, estado: 'borrador' }, transaction }
    );
    if (!filas) throw errorPublico('Este despacho ya se envió.', 409);

    // Cada rollo enviado toma su código de bodega (la etiqueta se imprime antes de que llegue).
    const enOrden = [...despacho.rollos].sort((a, b) => a.idDetalleOrdenCompra - b.idDetalleOrdenCompra || a.consecutivo - b.consecutivo);
    await reservarCodigosRollos(enOrden.map(r => r.idRolloDeclarado), transaction);
    await reservarLotesDespacho(enOrden, transaction);

    // Una línea de materia prima que GH pidió SIN precio toma el valor por kilo que el
    // proveedor declaró en sus rollos (decidido con el dueño el 2026-12-01). Si GH sí puso
    // precio, se respeta el de GH: el del proveedor solo se compara.
    const preciosFijados = [];
    for (const linea of lineasDeclarables(orden.detalles)) {
        if (linea.valorUnitario !== null) continue;
        const precio = precioDesdeRollos(linea.unidadCompra, despacho.rollos.filter(r => r.idDetalleOrdenCompra === linea.idDetalleOrdenCompra));
        if (precio && await fijarPrecioLinea(linea, precio, transaction)) {
            preciosFijados.push(`${linea.nombreMaterial} a $${money(precio)} por ${linea.unidadCompra === 'kg' ? 'kilo' : 'rollo'}`);
        }
    }
    if (preciosFijados.length) await actualizarTotalesOrden(orden, transaction);

    const resumen = resumenRollos(despacho.rollos);
    await DespachoProveedorEstado.create({
        idDespacho: despacho.idDespacho, accion: 'enviado',
        resumen: cortar(`Envió el despacho ${despacho.numero}: ${resumen}.`, 300),
        firmadoPor: firma.valor, ip: cortar(ip, 64), navegador: cortar(navegador, 300)
    }, { transaction });

    if (orden.estado === 'enviada') {
        await OrdenesCompra.update({ estado: 'confirmada' }, { where: { idOrdenCompra, estado: 'enviada' }, transaction });
    }
    await OrdenesCompraHistorial.create({
        idOrdenCompra,
        accion: 'despacho_proveedor',
        resumen: cortar(`El proveedor envió el despacho ${despacho.numero} desde el portal: ${resumen}. Firmó ${firma.valor}.`
            + (preciosFijados.length ? ` Precio tomado de su valor por kilo: ${preciosFijados.join('; ')}.` : ''), 500),
        idUsuario: null,
        usuarioNombre: cortar(`Proveedor · ${razonSocial} (portal)`, 150)
    }, { transaction });

    return { numero: despacho.numero, firmadoPor: firma.valor, enviadoEn: ahora, resumen, numeroOrden: orden.numeroOrden };
}

// ── Etiquetas de los rollos declarados ───────────────────────────────────────────────────

const ETIQUETAS_DESPACHO_MAX = 300;

/**
 * Los rollos declarados de una orden que ya tienen código (despachos enviados), para su
 * etiqueta: todos, o solo `ids` en ese orden. Una sola consulta (CLAUDE.md §7).
 */
// Desde que el proveedor envía su despacho (decidido con el dueño el 2026-12-17, para adelantar
// trabajo): el rollo ya tiene su código R-N y su lote reservados, así que la etiqueta se
// imprime antes de que llegue. Un rollo devuelto no tiene etiqueta. La fecha de la etiqueta es
// la de entrada a bodega si ya llegó y, si no, la del envío del despacho.
export async function datosEtiquetasDespacho(idOrdenCompra, ids = []) {
    const filtro = [...new Set(ids.map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, ETIQUETAS_DESPACHO_MAX);
    const filas = await db.query(`
        SELECT r.idRolloDeclarado, r.codigoRollo, r.consecutivo, r.pesoKg, d.numero numeroDespacho, COALESCE(i.createdAt, d.enviadoEn) createdAt, COALESCE(i.lote, r.lote) lote,
               l.nombreMaterial material, a.valor color, o.numeroOrden
        FROM DESPACHOS_PROVEEDOR_ROLLOS r
        JOIN DESPACHOS_PROVEEDOR d ON d.idDespacho = r.idDespacho
        JOIN DETALLES_ORDEN_COMPRA l ON l.idDetalleOrdenCompra = r.idDetalleOrdenCompra
        JOIN ORDENES_COMPRA o ON o.idOrdenCompra = d.idOrdenCompra
        LEFT JOIN INSUMOS_ROLLOS i ON i.codigoRollo = r.codigoRollo
        LEFT JOIN ATRIBUTOS a ON a.idAtributo = l.idAtributoColor
        WHERE d.idOrdenCompra = :idOrdenCompra AND d.estado = 'enviado' AND r.codigoRollo IS NOT NULL AND r.devueltoEn IS NULL
              ${filtro.length ? 'AND r.idRolloDeclarado IN (:ids)' : ''}
        ORDER BY d.numero, r.idDetalleOrdenCompra, r.consecutivo
        LIMIT ${ETIQUETAS_DESPACHO_MAX}`,
        { replacements: { idOrdenCompra, ids: filtro }, type: QueryTypes.SELECT });
    if (!filtro.length) return filas;
    const porId = new Map(filas.map(f => [f.idRolloDeclarado, f]));
    return filtro.map(id => porId.get(id)).filter(Boolean);
}

/** Texto de la etiqueta de un rollo declarado: código y color, tela y peso declarado, orden. */
export const lineasEtiquetaDeclarado = (f) => {
    return [
        { texto: f.color ? `${f.codigoRollo} - ${f.color}` : f.codigoRollo, tamano: 8.5, negrita: true, alto: 10, recortar: true },
        { texto: `${f.material} · ${Number(f.pesoKg).toLocaleString('es-CO', { maximumFractionDigits: 3 })} kg`, tamano: 7, alto: 9, recortar: true },
        // El lote a la vista (2026-12-02): es lo que el cortador busca en el panel de corte.
        { texto: `${f.lote ? `${f.lote} · ` : `Despacho ${f.numeroDespacho} · `}Rollo ${f.consecutivo}`, tamano: f.lote ? 7 : 6.5, negrita: Boolean(f.lote), alto: 8, recortar: true }
    ];
};

const numero = (d) => (d === null || d === undefined ? null : Number(d));

/**
 * Los despachos de una orden, para el portal y el panel, en dos consultas.
 * { borrador: { numero, rollos } | null, enviados: [{ numero, firmadoPor, enviadoEn, rollos }] }.
 * Cada rollo: { idLinea, consecutivo, pesoKg, metros, codigo, valorKg }; con `paraPanel`, además
 * idRolloDeclarado, codigoRollo (el código de bodega reservado) y lote.
 */
export async function despachosDeOrden(idOrdenCompra, { paraPanel = false } = {}) {
    const despachos = await DespachoProveedor.findAll({
        where: { idOrdenCompra },
        include: [{ model: DespachoProveedorRollo, as: 'rollos' }],
        order: [['numero', 'ASC'], [{ model: DespachoProveedorRollo, as: 'rollos' }, 'idRolloDeclarado', 'ASC']]
    });
    const presentar = (d) => ({
        numero: d.numero,
        firmadoPor: d.firmadoPor,
        enviadoEn: d.enviadoEn,
        rollos: d.rollos.map(r => ({
            // El id y el código de bodega son del panel (etiquetas): el portal no los recibe.
            ...(paraPanel ? { idRolloDeclarado: r.idRolloDeclarado, codigoRollo: r.codigoRollo, lote: r.lote } : {}),
            idLinea: r.idDetalleOrdenCompra,
            consecutivo: r.consecutivo,
            pesoKg: numero(r.pesoKg),
            metros: r.metrajeCm === null ? null : Number(dec(r.metrajeCm).div(100).toFixed(2)),
            codigo: r.codigoProveedor,
            valorKg: r.valorKg === null ? null : Number(r.valorKg),
            // Devuelto al recibir: el proveedor ve cuándo y por qué; quién, solo el panel.
            devuelto: r.devueltoEn ? {
                en: r.devueltoEn, motivo: r.motivoDevolucion, decision: r.decisionProveedor, decididoEn: r.decididoEn,
                ...(paraPanel ? { por: r.devueltoPor } : {})
            } : null
        }))
    });
    const borrador = despachos.find(d => d.estado === 'borrador');
    return {
        borrador: borrador ? presentar(borrador) : null,
        enviados: despachos.filter(d => d.estado === 'enviado').map(presentar)
    };
}

/**
 * Totales por línea de unos rollos presentados (despachosDeOrden): Map idLinea →
 * { rollos, kg, metros, conMetros }. Lo usan el correo y el panel: una sola cuenta.
 */
export function totalesPorLinea(rollos) {
    const mapa = new Map();
    for (const r of rollos) {
        if (r.devuelto) continue;   // devuelto: no es mercancía que llega
        const t = mapa.get(r.idLinea) || { rollos: 0, kg: dec(0), metros: dec(0), conMetros: 0 };
        t.rollos += 1;
        t.kg = t.kg.plus(r.pesoKg);
        if (r.metros !== null) { t.metros = t.metros.plus(r.metros); t.conMetros += 1; }
        mapa.set(r.idLinea, t);
    }
    for (const [k, t] of mapa) mapa.set(k, { rollos: t.rollos, kg: Number(t.kg.toFixed(3)), metros: Number(t.metros.toFixed(2)), conMetros: t.conMetros });
    return mapa;
}

// ── Devoluciones (2026-12-02) ───────────────────────────────────────────────────────────
// Al recibir la orden, un rollo declarado puede devolverse con un motivo: no entra a bodega,
// el proveedor lo ve en su portal y en un correo, y le vuelve el cupo para mandar otro del
// mismo color (rollosEnviadosPorLinea no lo cuenta). Si no lo reemplaza, se descuenta de la
// factura (devolucionesSinReemplazo). La validación de lo que llega del navegador es
// validarDevoluciones (helpers/ordenesCompra.js, con la de la recepción).

/**
 * Marca como devueltos rollos declarados de una orden, dentro de la transacción del llamador.
 * Update condicionado (no devuelto y de esta orden); si alguno cambió mientras tanto, 409.
 */
export async function devolverRollosDeclarados({ idOrdenCompra, devueltos, empleado, transaction, ahora = new Date(), enBodega = false }) {
    if (!transaction) throw new Error('devolverRollosDeclarados: va dentro de una transacción');
    let marcados = 0;
    for (const { codigo, motivo } of devueltos) {
        const [filas] = await db.query(`
            UPDATE DESPACHOS_PROVEEDOR_ROLLOS r
            JOIN DESPACHOS_PROVEEDOR d ON d.idDespacho = r.idDespacho AND d.idOrdenCompra = :idOrdenCompra AND d.estado = 'enviado'
            SET r.devueltoEn = :ahora, r.motivoDevolucion = :motivo, r.devueltoPor = :por
            WHERE r.codigoRollo = :codigo AND r.devueltoEn IS NULL
              ${enBodega ? '' : 'AND NOT EXISTS (SELECT 1 FROM INSUMOS_ROLLOS i WHERE i.codigoRollo = r.codigoRollo)'}`,
            { replacements: { idOrdenCompra, ahora, motivo, codigo, por: empleado?.nombre ?? null }, transaction });
        // Un rollo de bodega que no venía en un despacho (se agregó al recibir) no tiene fila acá.
        if (!filas?.affectedRows && !enBodega) throw errorPublico(`${codigo} cambió mientras tanto (ya se recibió o se devolvió): recarga la página.`, 409);
        marcados += filas?.affectedRows ? 1 : 0;
    }
    return marcados;
}

/**
 * El cortador devuelve rollos de un lote que ya están en bodega (panel de corte, 2026-12-02):
 * salen del inventario (devolverRollosEnBodega), el proveedor los ve devueltos con su motivo y
 * recupera el cupo para reemplazarlos; si la orden estaba recibida, vuelve a "confirmada" para
 * que el portal le deje declarar el reemplazo. Dentro de la transacción del llamador.
 * Devuelve [{ idOrdenCompra, devueltos: [{ codigo, idDetalleOrdenCompra, pesoKg, motivo }] }].
 */
export async function devolverRollosDeBodega({ lote, codigos, motivo, actor, usuario, empleado, transaction }) {
    const rollos = await devolverRollosEnBodega({ lote, codigos, motivo, actor, transaction });
    const ids = [...new Set(rollos.map(r => r.idDetalleOrdenCompra).filter(Boolean))];
    const detalles = ids.length ? await DetallesOrdenCompra.findAll({ where: { idDetalleOrdenCompra: ids }, transaction }) : [];
    const porOrden = new Map();
    for (const r of rollos) {
        const d = detalles.find(x => x.idDetalleOrdenCompra === r.idDetalleOrdenCompra);
        if (!d) continue;   // un rollo sin compra (ajuste de entrada) no tiene proveedor a quién avisar
        porOrden.set(d.idOrdenCompra, [...(porOrden.get(d.idOrdenCompra) || []), { ...r, motivo }]);
    }
    const salida = [];
    for (const [idOrdenCompra, devueltos] of porOrden) {
        await devolverRollosDeclarados({ idOrdenCompra, devueltos, empleado, transaction, enBodega: true });
        const orden = await OrdenesCompra.findByPk(idOrdenCompra, { lock: transaction.LOCK.UPDATE, transaction });
        const esperando = await devolucionesSinReemplazo(detalles.filter(d => d.idOrdenCompra === idOrdenCompra), transaction);
        if (orden.estado === 'recibida' && esperando.size) await orden.update({ estado: 'confirmada' }, { transaction });
        await registrarMovimientoOrden({
            idOrdenCompra, accion: 'devolucion', usuario, empleado, transaction,
            resumen: `Devolvió al proveedor desde el panel de corte — ${devueltos.map(d => d.codigo).join(', ')}: ${motivo}. Salió${devueltos.length === 1 ? '' : 'n'} de bodega; queda esperando el reemplazo del mismo color.`.slice(0, 1000)
        });
        salida.push({ idOrdenCompra, devueltos });
    }
    return salida;
}

/**
 * Por línea pedida por rollos: cuántos rollos devueltos todavía no se reemplazan (los rollos
 * válidos enviados no alcanzan lo pedido). Map idDetalleOrdenCompra → n. Una sola consulta.
 */
export async function devolucionesSinReemplazo(detalles, transaction) {
    const porRollo = detalles.filter(d => rollosPedidos(d) !== null);
    if (!porRollo.length) return new Map();
    const filas = await db.query(`
        SELECT r.idDetalleOrdenCompra id, SUM(r.devueltoEn IS NULL) validos,
               SUM(r.devueltoEn IS NOT NULL AND (r.decisionProveedor IS NULL OR r.decisionProveedor = 'reponer')) devueltos
        FROM DESPACHOS_PROVEEDOR_ROLLOS r JOIN DESPACHOS_PROVEEDOR d ON d.idDespacho = r.idDespacho AND d.estado = 'enviado'
        WHERE r.idDetalleOrdenCompra IN (:ids) GROUP BY r.idDetalleOrdenCompra`,
        { replacements: { ids: porRollo.map(d => d.idDetalleOrdenCompra) }, type: QueryTypes.SELECT, transaction });
    const mapa = new Map();
    for (const f of filas) {
        const d = porRollo.find(x => x.idDetalleOrdenCompra === f.id);
        const faltan = Math.min(Number(f.devueltos), Math.max(0, rollosPedidos(d) - Number(f.validos)));
        if (faltan > 0) mapa.set(f.id, faltan);
    }
    return mapa;
}

// ── Lo que decide el proveedor con un rollo devuelto (2026-12-02) ─────────────────────────
// En su portal, por cada rollo devuelto: "reponer" (lo reemplaza con otro del mismo color: ya
// tiene el cupo) o "descontar" (no lo repone: la línea baja su cantidad y la orden su total).
// "Reponer" se puede cambiar a "descontar" mientras no lo haya reemplazado; "descontar" es final.

const DECISIONES_DEVOLUCION = ['reponer', 'descontar'];

/** Cuánto baja la línea si se descuenta el rollo, en su unidad (null si no se puede descontar). */
const cantidadADescontar = (detalle, pesoKg) =>
    detalle.unidadCompra === 'rollo' ? dec(1) : detalle.unidadCompra === 'kg' && pesoKg !== null ? dec(pesoKg) : null;

const numeroTexto = (d) => Number(d).toLocaleString('es-CO', { maximumFractionDigits: 3 });

/**
 * Registra la decisión del proveedor sobre un rollo devuelto, dentro de la transacción del
 * llamador (la orden ya viene validada por el portal). El rollo se identifica como lo ve el
 * portal: despacho + línea + consecutivo (el portal no conoce el código de bodega).
 * Devuelve { decision, material, descuento (pesos o null), codigo }.
 */
export async function decidirDevolucion({ orden, despacho, idLinea, consecutivo, decision, razonSocial, transaction }) {
    if (!transaction) throw new Error('decidirDevolucion: va dentro de una transacción');
    if (!DECISIONES_DEVOLUCION.includes(decision)) throw errorPublico('Elige si repones el rollo o lo descontamos de la factura.', 422);
    const rollo = await DespachoProveedorRollo.findOne({
        where: { idDetalleOrdenCompra: Number(idLinea) || 0, consecutivo: Number(consecutivo) || 0 },
        include: [{ model: DespachoProveedor, as: 'despacho', attributes: [], where: { idOrdenCompra: orden.idOrdenCompra, numero: Number(despacho) || 0, estado: 'enviado' } }],
        lock: transaction.LOCK.UPDATE, transaction
    });
    if (!rollo || !rollo.devueltoEn) throw errorPublico('Ese rollo no está devuelto: recarga la página.', 409);
    if (rollo.decisionProveedor === 'descontar') throw errorPublico('Ese rollo ya se descontó de la factura.', 409);
    if (rollo.decisionProveedor === decision) return { decision, material: null, descuento: null, codigo: rollo.codigoRollo };

    const detalle = await DetallesOrdenCompra.findByPk(rollo.idDetalleOrdenCompra, { lock: transaction.LOCK.UPDATE, transaction });
    const antes = dec(detalle.cantidad);
    let descuento = null;
    if (decision === 'descontar') {
        // Si ya mandó el reemplazo, no hay nada que descontar.
        if (!(await devolucionesSinReemplazo([detalle], transaction)).get(detalle.idDetalleOrdenCompra)) {
            throw errorPublico('Ya enviaste el reemplazo de este rollo: no hay nada que descontar.', 409);
        }
        const menos = cantidadADescontar(detalle, rollo.pesoKg);
        if (!menos) throw errorPublico('Esta tela se pidió por metros: ese rollo solo se puede reponer. Escríbenos si necesitas otra cosa.', 422);
        const resta = antes.minus(menos);
        const nueva = resta.lt(0) ? dec(0) : resta;
        const vu = detalle.valorUnitario === null ? null : Number(detalle.valorUnitario);
        descuento = vu === null ? null : round2(antes.minus(nueva).times(vu).toNumber());
        await detalle.update({ cantidad: a4(nueva), valorTotal: vu === null ? null : round2(nueva.times(vu).toNumber()) }, { transaction });
        await actualizarTotalesOrden(orden, transaction);

        // Sin nada más por llegar, una orden que ya se recibió vuelve a "recibida".
        if (['enviada', 'confirmada', 'en_transito'].includes(orden.estado)) {
            const detalles = await DetallesOrdenCompra.findAll({ where: { idOrdenCompra: orden.idOrdenCompra }, transaction });
            const completa = detalles.some(d => dec(d.cantidadRecibida || 0).gt(0))
                && detalles.every(d => dec(d.cantidadRecibida || 0).gte(dec(d.cantidad)))
                && !(await devolucionesSinReemplazo(detalles, transaction)).size;
            if (completa) await OrdenesCompra.update({ estado: 'recibida' }, { where: { idOrdenCompra: orden.idOrdenCompra }, transaction });
        }
    }
    await rollo.update({ decisionProveedor: decision, decididoEn: new Date() }, { transaction });

    const material = detalle.nombreMaterial;
    await OrdenesCompraHistorial.create({
        idOrdenCompra: orden.idOrdenCompra,
        accion: 'devolucion',
        resumen: cortar(decision === 'reponer'
            ? `El proveedor va a reponer el rollo devuelto ${rollo.codigoRollo} (${material}) con otro del mismo color.`
            : `El proveedor pidió descontar de la factura el rollo devuelto ${rollo.codigoRollo} (${material}): la línea pasa de ${numeroTexto(antes)} a ${numeroTexto(detalle.cantidad)}`
                + (descuento !== null ? ` (menos $${money(descuento)}).` : '.'), 500),
        idUsuario: null,
        usuarioNombre: cortar(`Proveedor · ${razonSocial} (portal)`, 150)
    }, { transaction });
    return { decision, material, descuento, codigo: rollo.codigoRollo };
}
