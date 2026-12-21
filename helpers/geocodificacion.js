// Geocodificación de direcciones con Google (decidido con el dueño el 2026-12-20): convierte la
// dirección de un taller en coordenadas para ordenar los talleres por cercanía al asignar una
// orden de confección. Una sola copia de la llamada y de la regla de "dudosa".
//
// La clave es GOOGLE_GEOCODING_KEY (Parameter Store en producción): es de servidor, nunca
// llega al navegador; en Google Cloud se restringe a la API de Geocoding y a la IP de la EC2.
// El mapa del panel usa OTRA clave, de navegador (GOOGLE_MAPS_BROWSER_KEY), restringida al
// dominio del panel.
//
// Las direcciones colombianas llegan escritas de mil formas ("Cra52a#77-128", "Cl 90 93 80 Int
// 148"); se manda la dirección junto con el municipio y el departamento, y Google se acota a
// Colombia. Nada se da por bueno solo: un resultado que no es la casa exacta, que Google
// encontró a medias o que cae en otro municipio queda "dudoso" y se corrige en el mapa.

const URL_GEOCODING = 'https://maps.googleapis.com/maps/api/geocode/json';

export const GEOCODIFICACION_DISPONIBLE = Boolean(process.env.GOOGLE_GEOCODING_KEY);

const sinTildes = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * ¿Es dudoso un resultado de Google? Puro.
 * @param resultado  un elemento de `results` de la API de Geocoding
 * @param municipio  nombre del municipio registrado del proveedor
 * @returns null si se puede usar tal cual, o el motivo para revisarlo
 */
export function motivoDudoso(resultado, municipio) {
    const tipo = resultado?.geometry?.location_type;
    if (resultado?.partial_match) return 'Google encontró la dirección a medias';
    if (tipo !== 'ROOFTOP' && tipo !== 'RANGE_INTERPOLATED') return 'Google solo ubicó la zona, no la casa';
    const localidades = (resultado.address_components || [])
        .filter(c => c.types?.some(t => t === 'locality' || t === 'administrative_area_level_2'))
        .map(c => sinTildes(c.long_name));
    if (municipio && localidades.length && !localidades.some(l => l.includes(sinTildes(municipio)) || sinTildes(municipio).includes(l))) {
        return `Google la ubicó fuera de ${municipio}`;
    }
    return null;
}

/**
 * Geocodifica una dirección.
 * @returns { latitud, longitud, precision, direccion, dudosa: motivo | null } o null si Google
 *          no la encontró. Lanza si falta la clave o Google rechaza la consulta.
 */
export async function geocodificarDireccion({ direccion, municipio, departamento }) {
    if (!GEOCODIFICACION_DISPONIBLE) throw new Error('Falta GOOGLE_GEOCODING_KEY: la geocodificación no está disponible.');
    const consulta = [direccion, municipio, departamento, 'Colombia'].filter(Boolean).join(', ');
    const url = `${URL_GEOCODING}?${new URLSearchParams({
        address: consulta, region: 'co', language: 'es', components: 'country:CO', key: process.env.GOOGLE_GEOCODING_KEY
    })}`;
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const datos = await respuesta.json();
    if (datos.status === 'ZERO_RESULTS') return null;
    if (datos.status !== 'OK') throw new Error(`Google respondió ${datos.status}${datos.error_message ? `: ${datos.error_message}` : ''}`);
    const [r] = datos.results;
    return {
        latitud: Number(r.geometry.location.lat.toFixed(7)),
        longitud: Number(r.geometry.location.lng.toFixed(7)),
        precision: r.geometry.location_type,
        direccion: r.formatted_address,
        dudosa: motivoDudoso(r, municipio)
    };
}
