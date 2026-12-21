// Coordenadas pegadas por el operador (puro): "6.2442, -75.5812", "6.2442 -75.5812" o un enlace
// de Google Maps ("…/@6.2442,-75.5812,17z", "…?q=6.2442,-75.5812", "…!3d6.2442!4d-75.5812").
// Es la forma de ubicar un taller sin mapa: en Google Maps, clic derecho sobre la casa copia
// sus coordenadas. El servidor revalida los rangos (helpers/geolocalizacion.js).

export type Punto = { latitud: number; longitud: number };

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const PATRONES = [
    new RegExp(`!3d${NUM}!4d${NUM}`),
    new RegExp(`@${NUM},${NUM}`),
    new RegExp(`[?&](?:q|ll|query|destination)=${NUM}(?:,|%2C)\\s*${NUM}`, 'i'),
    new RegExp(`^\\s*${NUM}\\s*[,;\\s]\\s*${NUM}\\s*$`)
];

export function leerCoordenadas(texto: string): Punto | null {
    for (const patron of PATRONES) {
        const m = texto.match(patron);
        if (!m) continue;
        const latitud = Number(m[1]), longitud = Number(m[2]);
        if (Math.abs(latitud) <= 90 && Math.abs(longitud) <= 180) return { latitud, longitud };
    }
    return null;
}

export const textoPunto = (p: Punto) => `${p.latitud.toFixed(6)}, ${p.longitud.toFixed(6)}`;
