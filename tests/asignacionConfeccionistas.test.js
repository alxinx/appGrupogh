import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ordenarRecomendacionesConfeccionistas, celdasDisponibles, validarAsignacionConfeccionistas,
    PUNTOS_POR_TRABAJO_ACTIVO, BONO_POR_ADELANTO_PENDIENTE
} from '../helpers/asignacionConfeccionistas.js';
import { columnasCoordenadasFormulario, coordenadasParaProveedor, distanciaMetros, validarCoordenadas } from '../helpers/geolocalizacion.js';
import { motivoDudoso } from '../helpers/geocodificacion.js';
import { estadoUbicacion } from '../helpers/ubicacionTalleres.js';
import municipiosDane from '../seed/municipiosDaneData.js';
import centrosDane from '../seed/municipiosDaneCoordenadas.js';

const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('prioriza calificación ajustada por carga y adelanto pendiente, sin inventar calificación', () => {
    const lista = ordenarRecomendacionesConfeccionistas([
        { idProveedor: idA, nombre: 'Taller A', enCurso: 1, calificacion: { puntaje: 4.5 } },
        { idProveedor: idB, nombre: 'Taller B', enCurso: 0, calificacion: null }
    ], new Map([[idA, 100]]));

    assert.equal(PUNTOS_POR_TRABAJO_ACTIVO, 2);
    assert.equal(BONO_POR_ADELANTO_PENDIENTE, 1);
    assert.deepEqual(lista.map(c => c.idProveedor), [idA, idB]);
    assert.equal(lista[0].puntajeOrden, 3.5);
    assert.equal(lista[1].puntajeVisible, null);
});

test('valida coordenadas y calcula distancia sin geocodificar direcciones', () => {
    assert.deepEqual(validarCoordenadas('4.7110', '-74.0721'), { ok: true, latitud: 4.711, longitud: -74.0721 });
    assert.equal(validarCoordenadas('4.7', '').ok, false);
    assert.equal(validarCoordenadas('91', '0').ok, false);
    assert.ok(distanciaMetros({ latitud: 4.711, longitud: -74.0721 }, { latitud: 4.712, longitud: -74.0721 }) > 100);
    assert.equal(distanciaMetros({ latitud: null, longitud: null }, { latitud: 4.712, longitud: -74.0721 }), null);
});

test('prefiere coordenadas exactas y completa las faltantes con el centro municipal aproximado', () => {
    assert.deepEqual(
        coordenadasParaProveedor({ latitud: '4.71', longitud: '-74.07' }, { latitud: 6, longitud: -75 }),
        { latitud: 4.71, longitud: -74.07, aproximada: false }
    );
    assert.deepEqual(
        coordenadasParaProveedor({ latitud: null, longitud: null }, { latitud: '6.2', longitud: '-75.5' }),
        { latitud: 6.2, longitud: -75.5, aproximada: true }
    );
    assert.deepEqual(
        coordenadasParaProveedor({ latitud: null, longitud: null }, null),
        { latitud: null, longitud: null, aproximada: false }
    );
});

test('los centros municipales DANE cubren exactamente los códigos DIVIPOLA locales', () => {
    const codigosMunicipio = new Set(municipiosDane.map(m => m.id));
    const codigosCentro = centrosDane.map(m => m.id);
    assert.equal(centrosDane.length, municipiosDane.length);
    assert.equal(new Set(codigosCentro).size, codigosCentro.length);
    assert.deepEqual(new Set(codigosCentro), codigosMunicipio);
    assert.ok(centrosDane.every(m => Number.isFinite(m.latitud) && m.latitud >= -90 && m.latitud <= 90
        && Number.isFinite(m.longitud) && m.longitud >= -180 && m.longitud <= 180));
});

test('asignación por partes: nunca más de lo que queda, con valor por prenda', () => {
    const orden = [{ idAtributoColor: 12, talla: 'S', cantidad: 100 }, { idAtributoColor: 12, talla: 'M', cantidad: 20 }];
    // Ya había 30 S asignadas: quedan 70 S y 20 M.
    const celdas = celdasDisponibles(orden, [{ idAtributoColor: 12, talla: 'S', cantidad: 30 }]);
    assert.equal(celdas.get('12:S').disponible, 70);

    const bien = validarAsignacionConfeccionistas([
        { idProveedor: idA, valorPrenda: '3.500', cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 50 }] },
        { idProveedor: idB, valorPrenda: 4000, cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 20 }, { idAtributoColor: 12, talla: 'M', cantidad: 0 }] }
    ], celdas);
    assert.deepEqual(bien.talleres.map(t => [t.valorPrenda, t.cantidades.length]), [[3500, 1], [4000, 1]]);

    // 50 + 21 pasa de las 70 que quedan.
    assert.match(validarAsignacionConfeccionistas([
        { idProveedor: idA, valorPrenda: 3500, cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 50 }] },
        { idProveedor: idB, valorPrenda: 3500, cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 21 }] }
    ], celdas).error, /quedan 70/);
    // Sin valor, sin prendas, repetido o celda que no es de la orden.
    assert.match(validarAsignacionConfeccionistas([{ idProveedor: idA, valorPrenda: '', cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 1 }] }], celdas).error, /por prenda/);
    assert.match(validarAsignacionConfeccionistas([{ idProveedor: idA, valorPrenda: 3000, cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 0 }] }], celdas).error, /alguna prenda/);
    assert.match(validarAsignacionConfeccionistas([{ idProveedor: idA, valorPrenda: 3000, cantidades: [{ idAtributoColor: 99, talla: 'S', cantidad: 1 }] }], celdas).error, /no es válida/);
    // Un taller que ya está en la orden sigue con su valor.
    assert.match(validarAsignacionConfeccionistas([{ idProveedor: idA, valorPrenda: 3000, cantidades: [{ idAtributoColor: 12, talla: 'S', cantidad: 1 }] }], celdas, new Map([[idA, 3500]])).error, /mismo valor/);
});

test('ubicación de talleres: estado, resultado dudoso de Google y coordenadas del formulario', () => {
    // Estado de cada taller en la pantalla de ubicación.
    assert.equal(estadoUbicacion({ latitud: null, longitud: null, coordenadasOrigen: null }), 'sin_ubicar');
    assert.equal(estadoUbicacion({ latitud: 6.2, longitud: -75.5, coordenadasOrigen: 'geocodificada', coordenadasRevisadas: 0, coordenadasDuda: 'x' }), 'dudosa');
    assert.equal(estadoUbicacion({ latitud: 6.2, longitud: -75.5, coordenadasOrigen: 'geocodificada', coordenadasRevisadas: 0, coordenadasDuda: null }), 'por_revisar');
    assert.equal(estadoUbicacion({ latitud: 6.2, longitud: -75.5, coordenadasOrigen: 'mapa', coordenadasRevisadas: 1 }), 'revisada');

    // Google: la casa exacta en su municipio sirve; la zona, a medias u otro municipio, no.
    const casa = (tipo, municipio, extra = {}) => ({ geometry: { location_type: tipo }, address_components: [{ long_name: municipio, types: ['locality'] }], ...extra });
    assert.equal(motivoDudoso(casa('ROOFTOP', 'Medellín'), 'Medellin'), null);
    assert.equal(motivoDudoso(casa('RANGE_INTERPOLATED', 'Bello'), 'Bello'), null);
    assert.match(motivoDudoso(casa('GEOMETRIC_CENTER', 'Medellín'), 'Medellín'), /zona/);
    assert.match(motivoDudoso(casa('ROOFTOP', 'Medellín', { partial_match: true }), 'Medellín'), /a medias/);
    assert.match(motivoDudoso(casa('ROOFTOP', 'Itagüí'), 'Medellín'), /fuera de Medellín/);

    // Formulario del proveedor: escritas a mano quedan revisadas; sin cambio no se toca nada;
    // cambiar la dirección de unas geocodificadas las deja por revisar.
    const ahora = new Date('2026-12-20T12:00:00Z');
    assert.deepEqual(columnasCoordenadasFormulario(null, { latitud: 6.25, longitud: -75.56 }, 'Cra 1', ahora), {
        latitud: 6.25, longitud: -75.56, coordenadasOrigen: 'formulario', coordenadasPrecision: null, coordenadasRevisadas: true, coordenadasEn: ahora, coordenadasDuda: null
    });
    const geo = { latitud: '6.2500000', longitud: '-75.5600000', direccionProvedor: 'Cra 1', coordenadasOrigen: 'geocodificada' };
    assert.deepEqual(columnasCoordenadasFormulario(geo, { latitud: 6.25, longitud: -75.56 }, 'Cra 1'), {});
    assert.deepEqual(columnasCoordenadasFormulario(geo, { latitud: 6.25, longitud: -75.56 }, 'Cra 2'), { coordenadasRevisadas: false });
    assert.equal(columnasCoordenadasFormulario(geo, { latitud: null, longitud: null }, 'Cra 1').coordenadasOrigen, null);
});
