import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { errorPublico } from './helpers.js';
import { validarCoordenadas } from './geolocalizacion.js';
import { geocodificarDireccion, GEOCODIFICACION_DISPONIBLE } from './geocodificacion.js';
import { CATEGORIA_CONFECCIONISTA } from './proveedores.js';

// Ubicación de los talleres confeccionistas (decidido con el dueño el 2026-12-20): sus
// coordenadas ordenan los talleres por cercanía al asignar una orden de confección. Se
// geocodifican con Google (seed/geocodificarConfeccionistas.js, helpers/geocodificacion.js) y
// se revisan o corrigen a mano en Confeccionistas → Ubicación de talleres.
//
// Estado de cada taller, en el orden en que se atiende:
//   dudosa      Google la ubicó, pero no la casa, a medias o fuera del municipio
//   sin_ubicar  sin coordenadas propias: cuenta el centro de su municipio
//   por_revisar Google la ubicó bien, falta que alguien la confirme
//   revisada    confirmada o puesta a mano

export const ESTADOS_UBICACION = ['dudosa', 'sin_ubicar', 'por_revisar', 'revisada'];

export function estadoUbicacion(t) {
    if (t.latitud == null || t.longitud == null || !t.coordenadasOrigen) return 'sin_ubicar';
    if (t.coordenadasRevisadas) return 'revisada';
    return t.coordenadasDuda ? 'dudosa' : 'por_revisar';
}

const CONSULTA = `
    SELECT p.idProveedor, p.razonSocial, p.direccionProvedor, p.estado activo,
           p.latitud, p.longitud, p.coordenadasOrigen, p.coordenadasPrecision, p.coordenadasRevisadas, p.coordenadasDuda, p.coordenadasEn,
           m.nombre municipio, d.nombre departamento, m.latitud centroLat, m.longitud centroLng
    FROM PROVEDORES p
    JOIN PROVEDOR_CATEGORIAS pc ON pc.idProveedor = p.idProveedor
    JOIN CATEGORIAS_DE_PROVEDORES c ON c.idCategoria = pc.idCategoria AND c.nombre = :categoria
    LEFT JOIN MUNICIPIOS m ON m.id = p.ciudad
    LEFT JOIN DEPARTAMENTOS d ON d.id = p.departamento`;

const numeroONull = (v) => (v == null ? null : Number(v));
function presentar(t) {
    return {
        idProveedor: t.idProveedor,
        nombre: t.razonSocial,
        direccion: t.direccionProvedor || '',
        municipio: t.municipio || '',
        departamento: t.departamento || '',
        activo: !!t.activo,
        latitud: numeroONull(t.latitud),
        longitud: numeroONull(t.longitud),
        centro: t.centroLat == null ? null : { latitud: Number(t.centroLat), longitud: Number(t.centroLng) },
        origen: t.coordenadasOrigen,
        duda: t.coordenadasDuda,
        estado: estadoUbicacion(t),
        actualizada: t.coordenadasEn
    };
}

/** La ubicación de un taller, o null si el proveedor no es confeccionista. */
export async function ubicacionDeTaller(idProveedor) {
    const [t] = await db.query(`${CONSULTA} WHERE p.idProveedor = :id`, { replacements: { categoria: CATEGORIA_CONFECCIONISTA, id: idProveedor }, type: QueryTypes.SELECT });
    return t ? presentar(t) : null;
}

/** Todos los talleres con su ubicación, una sola consulta (CLAUDE.md §7). */
export async function talleresParaUbicar() {
    const filas = await db.query(`${CONSULTA} ORDER BY p.razonSocial`, { replacements: { categoria: CATEGORIA_CONFECCIONISTA }, type: QueryTypes.SELECT });
    return { talleres: filas.map(presentar), geocodificacion: GEOCODIFICACION_DISPONIBLE };
}

async function tallerBloqueado(idProveedor, transaction) {
    const [t] = await db.query(`${CONSULTA} WHERE p.idProveedor = :id FOR UPDATE`,
        { replacements: { categoria: CATEGORIA_CONFECCIONISTA, id: idProveedor }, type: QueryTypes.SELECT, transaction });
    if (!t) throw errorPublico('Ese taller no existe o no es confeccionista.', 404);
    return t;
}

async function escribir(idProveedor, columnas, transaction) {
    await db.query(`UPDATE PROVEDORES SET latitud = :latitud, longitud = :longitud, coordenadasOrigen = :origen,
        coordenadasPrecision = :precision, coordenadasRevisadas = :revisadas, coordenadasDuda = :duda, coordenadasEn = NOW()
        WHERE idProveedor = :id`, { replacements: { id: idProveedor, ...columnas }, transaction });
}

/**
 * Guarda la ubicación de un taller. `confirmar` sin coordenadas da por buena la que ya tiene;
 * con coordenadas, son las que puso alguien en el mapa (origen 'mapa'). Siempre queda revisada.
 */
export async function guardarUbicacionTaller({ idProveedor, latitud, longitud, confirmar }) {
    return db.transaction(async (transaction) => {
        const t = await tallerBloqueado(idProveedor, transaction);
        if (confirmar) {
            if (t.latitud == null || t.longitud == null) throw errorPublico('Este taller todavía no tiene una ubicación para confirmar.', 409);
            await escribir(idProveedor, { latitud: t.latitud, longitud: t.longitud, origen: t.coordenadasOrigen,
                precision: t.coordenadasPrecision, revisadas: 1, duda: null }, transaction);
        } else {
            const c = validarCoordenadas(latitud, longitud);
            if (!c.ok || c.latitud == null) throw errorPublico(c.mensaje || 'Marca la ubicación del taller en el mapa.');
            await escribir(idProveedor, { latitud: c.latitud, longitud: c.longitud, origen: 'mapa', precision: null, revisadas: 1, duda: null }, transaction);
        }
        return presentar(await tallerBloqueado(idProveedor, transaction));
    });
}

/** Vuelve a pedirle a Google la ubicación de un taller (queda sin revisar). */
export async function geocodificarTaller(idProveedor) {
    if (!GEOCODIFICACION_DISPONIBLE) throw errorPublico('La búsqueda con Google no está disponible.', 503);
    const [t] = await db.query(`${CONSULTA} WHERE p.idProveedor = :id`, { replacements: { categoria: CATEGORIA_CONFECCIONISTA, id: idProveedor }, type: QueryTypes.SELECT });
    if (!t) throw errorPublico('Ese taller no existe o no es confeccionista.', 404);
    if (!t.direccionProvedor?.trim()) throw errorPublico('El taller no tiene dirección para buscar.', 409);
    const r = await geocodificarDireccion({ direccion: t.direccionProvedor, municipio: t.municipio, departamento: t.departamento });
    if (!r) throw errorPublico('Google no encontró esa dirección. Ubícala a mano en el mapa.', 404);
    return db.transaction(async (transaction) => {
        await tallerBloqueado(idProveedor, transaction);
        await escribir(idProveedor, { latitud: r.latitud, longitud: r.longitud, origen: 'geocodificada', precision: r.precision, revisadas: 0, duda: r.dudosa }, transaction);
        return presentar(await tallerBloqueado(idProveedor, transaction));
    });
}

/**
 * Después de cambiar la dirección o el municipio de un proveedor (decidido con el dueño el
 * 2026-12-20): si es un taller, se vuelve a ubicar con Google, porque las coordenadas eran de
 * la casa anterior, aunque las hubiera puesto alguien a mano. Si Google no la encuentra, las
 * coordenadas quedan y el taller pasa a dudoso para ubicarlo en el mapa. Sin clave de Google
 * solo queda por revisar. Devuelve la ubicación nueva, o null si no es un taller.
 * Va DESPUÉS del commit de la edición y nunca la tumba (CLAUDE.md §9): el llamador atrapa.
 */
export async function reubicarTallerPorDireccion(idProveedor) {
    const actual = await ubicacionDeTaller(idProveedor);
    if (!actual) return null;
    if (GEOCODIFICACION_DISPONIBLE && actual.direccion.trim()) {
        try { return await geocodificarTaller(idProveedor); }
        catch (e) { if (!e.publico) throw e; }   // Google no la encontró: sigue abajo
    }
    if (actual.latitud == null) return actual;
    return db.transaction(async (transaction) => {
        const t = await tallerBloqueado(idProveedor, transaction);
        await escribir(idProveedor, { latitud: t.latitud, longitud: t.longitud, origen: t.coordenadasOrigen, precision: t.coordenadasPrecision, revisadas: 0,
            duda: 'Cambió la dirección y el pin sigue en la anterior' }, transaction);
        return presentar(await tallerBloqueado(idProveedor, transaction));
    });
}
