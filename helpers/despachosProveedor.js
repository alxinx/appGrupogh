import db from '../config/bd.js';
import {
    OrdenesCompra, DetallesOrdenCompra, DespachoProveedor, DespachoProveedorRollo, DespachoProveedorEstado, OrdenesCompraHistorial
} from '../models/index.js';
import { errorPublico } from './helpers.js';
import { dec, a4 } from './unidadesInsumo.js';
import { esTelaPorRollo } from './rollosTela.js';

// Despacho que el proveedor declara en el portal (entrega 2, CLAUDE.md §6.3). Única copia de
// las reglas: el navegador recibe LIMITES_DESPACHO y valida con lo mismo mientras se escribe,
// pero lo que cuenta es esto, que corre en cada guardado y en el envío. Nada de lo declarado
// toca el inventario: es lo que el proveedor DICE que manda; GH pesa y mide al recibir.

export const LIMITES_DESPACHO = {
    maxRollos: 500,          // por despacho
    maxPesoKg: 150,          // un rollo de tela de más de 150 kg no se carga a mano
    decimalesPeso: 3,
    maxMetros: 2000,
    decimalesMetros: 2,
    maxCodigo: 40,
    minFirma: 3,
    maxFirma: 120
};

const RE_NUMERO = /^\d{1,6}(\.\d{1,6})?$/;
const RE_CODIGO = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]*$/;
const RE_FIRMA = /^[\p{L}][\p{L} '.-]*$/u;

const limpiar = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '');

/** Un número positivo con a lo sumo `decimales`, como string normalizado, o un mensaje de error. */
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

/** Las líneas de la orden en las que el proveedor puede declarar rollos: las telas. */
export const lineasDeclarables = (detalles) => detalles.filter(d => esTelaPorRollo(d.material));

/**
 * Valida los rollos que manda el navegador (o salen del Excel). `rollos` es
 * [{ idLinea, pesoKg, metros?, codigo? }]. Devuelve { errores, rollos }: `errores` es una
 * lista de { indice, campo, mensaje } para pintarla en la fila exacta; `rollos` sale
 * normalizado solo si no hubo ningún error.
 */
export function validarRollosDeclarados(rollos, declarables) {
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
        return { idDetalleOrdenCompra: idLinea, pesoKg: peso.valor, metrajeCm, codigoProveedor: codigo };
    });

    return errores.length ? { errores, rollos: [] } : { errores, rollos: limpios };
}

/** "Nombre de quien despacha": obligatorio para enviar. Devuelve { valor } o { error }. */
export function validarFirma(valor) {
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
export const ordenParaDespacho = (idOrdenCompra, transaction) => OrdenesCompra.findOne({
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

    const { errores, rollos: limpios } = validarRollosDeclarados(rollos, lineasDeclarables(orden.detalles));
    if (errores.length) throw Object.assign(errorPublico('Revisa los rollos marcados.', 422), { errores });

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

    const ahora = new Date();
    const [filas] = await DespachoProveedor.update(
        { estado: 'enviado', firmadoPor: firma.valor, enviadoEn: ahora },
        { where: { idDespacho: despacho.idDespacho, estado: 'borrador' }, transaction }
    );
    if (!filas) throw errorPublico('Este despacho ya se envió.', 409);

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
        resumen: cortar(`El proveedor envió el despacho ${despacho.numero} desde el portal: ${resumen}. Firmó ${firma.valor}.`, 500),
        idUsuario: null,
        usuarioNombre: cortar(`Proveedor · ${razonSocial} (portal)`, 150)
    }, { transaction });

    return { numero: despacho.numero, firmadoPor: firma.valor, enviadoEn: ahora, resumen, numeroOrden: orden.numeroOrden };
}

const numero = (d) => (d === null || d === undefined ? null : Number(d));

/**
 * Los despachos de una orden, para el portal y el panel, en dos consultas.
 * { borrador: { numero, rollos } | null, enviados: [{ numero, firmadoPor, enviadoEn, rollos }] }.
 * Cada rollo: { idLinea, consecutivo, pesoKg, metros, codigo }.
 */
export async function despachosDeOrden(idOrdenCompra) {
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
            idLinea: r.idDetalleOrdenCompra,
            consecutivo: r.consecutivo,
            pesoKg: numero(r.pesoKg),
            metros: r.metrajeCm === null ? null : Number(dec(r.metrajeCm).div(100).toFixed(2)),
            codigo: r.codigoProveedor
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
        const t = mapa.get(r.idLinea) || { rollos: 0, kg: dec(0), metros: dec(0), conMetros: 0 };
        t.rollos += 1;
        t.kg = t.kg.plus(r.pesoKg);
        if (r.metros !== null) { t.metros = t.metros.plus(r.metros); t.conMetros += 1; }
        mapa.set(r.idLinea, t);
    }
    for (const [k, t] of mapa) mapa.set(k, { rollos: t.rollos, kg: Number(t.kg.toFixed(3)), metros: Number(t.metros.toFixed(2)), conMetros: t.conMetros });
    return mapa;
}
