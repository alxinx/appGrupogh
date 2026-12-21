import { getDistance } from 'geolib';

export function validarCoordenadas(latitud, longitud) {
    const latTexto = String(latitud ?? '').trim();
    const lonTexto = String(longitud ?? '').trim();
    if (!latTexto && !lonTexto) return { ok: true, latitud: null, longitud: null };
    if (!latTexto || !lonTexto) return { ok: false, mensaje: 'Registra latitud y longitud juntas.' };

    const lat = Number(latTexto);
    const lon = Number(lonTexto);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
        return { ok: false, mensaje: 'La latitud debe estar entre -90 y 90.' };
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
        return { ok: false, mensaje: 'La longitud debe estar entre -180 y 180.' };
    }
    return { ok: true, latitud: lat, longitud: lon };
}

export function coordenadasParaProveedor(proveedor, centroMunicipal) {
    const exactas = validarCoordenadas(proveedor?.latitud, proveedor?.longitud);
    if (exactas.ok && exactas.latitud !== null && exactas.longitud !== null) {
        return { latitud: exactas.latitud, longitud: exactas.longitud, aproximada: false };
    }

    const aproximadas = validarCoordenadas(centroMunicipal?.latitud, centroMunicipal?.longitud);
    if (aproximadas.ok && aproximadas.latitud !== null && aproximadas.longitud !== null) {
        return { latitud: aproximadas.latitud, longitud: aproximadas.longitud, aproximada: true };
    }

    return { latitud: null, longitud: null, aproximada: false };
}

export function distanciaMetros(origen, destino) {
    const crudos = [origen?.latitud, origen?.longitud, destino?.latitud, destino?.longitud];
    if (crudos.some(v => v == null || String(v).trim() === '')) return null;
    const valores = crudos.map(Number);
    if (valores.some((v, i) => (i % 2 === 0 ? v < -90 || v > 90 : v < -180 || v > 180) || !Number.isFinite(v))) {
        return null;
    }
    return getDistance(
        { latitude: valores[0], longitude: valores[1] },
        { latitude: valores[2], longitude: valores[3] }
    );
}

/**
 * Las columnas de ubicación a escribir cuando el formulario del proveedor guarda (puro). Unas
 * coordenadas escritas a mano cuentan como revisadas; si no cambiaron se deja todo como estaba,
 * salvo que cambie la dirección de unas geocodificadas: entonces quedan por revisar.
 * @param anterior     { latitud, longitud, direccionProvedor, coordenadasOrigen } o null (alta)
 * @param coordenadas  validarCoordenadas(...) del formulario, o null si no vinieron
 */
export function columnasCoordenadasFormulario(anterior, coordenadas, direccion, ahora = new Date()) {
    const igual = (a, b) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b));
    const cambiaron = coordenadas && (!anterior || !igual(coordenadas.latitud, anterior.latitud) || !igual(coordenadas.longitud, anterior.longitud));
    if (cambiaron) {
        const con = coordenadas.latitud != null;
        return {
            latitud: coordenadas.latitud, longitud: coordenadas.longitud,
            coordenadasOrigen: con ? 'formulario' : null, coordenadasPrecision: null, coordenadasRevisadas: con, coordenadasEn: con ? ahora : null, coordenadasDuda: null
        };
    }
    if (anterior && direccion && direccion !== anterior.direccionProvedor && anterior.coordenadasOrigen === 'geocodificada') {
        return { coordenadasRevisadas: false };
    }
    return {};
}
