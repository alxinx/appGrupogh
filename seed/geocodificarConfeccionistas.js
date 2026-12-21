import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { geocodificarDireccion, GEOCODIFICACION_DISPONIBLE } from '../helpers/geocodificacion.js';
import { CATEGORIA_CONFECCIONISTA } from '../helpers/proveedores.js';

dotenv.config();

// Geocodifica con Google las direcciones de los talleres confeccionistas que no tienen
// coordenadas propias (decidido con el dueño el 2026-12-20). Cada una queda como
// 'geocodificada' y SIN revisar; las dudosas (Google no encontró la casa, la encontró a medias
// o fuera del municipio) guardan el motivo y salen primero en Confeccionistas → Ubicación de
// talleres, donde se corrigen moviendo el pin. Una dirección que Google no encuentra queda sin
// coordenadas (sigue usando el centro del municipio) y se ubica a mano en el mismo mapa.
//
// Envía a Google la dirección, el municipio y el departamento de cada taller, nada más.
//
//   npm run geo:confeccionistas               muestra lo que haría (consulta a Google, no guarda)
//   npm run geo:confeccionistas -- --aplicar  guarda
//   npm run geo:confeccionistas -- --aplicar --todos   también las ya geocodificadas sin revisar

const APLICAR = process.argv.includes('--aplicar');
const TODOS = process.argv.includes('--todos');
const PAUSA_MS = 120;   // debajo del tope de Google (50 por segundo), sin apuro
const pausa = (ms) => new Promise(r => setTimeout(r, ms));

async function correr() {
    if (!GEOCODIFICACION_DISPONIBLE) throw new Error('Falta GOOGLE_GEOCODING_KEY en el entorno.');
    const talleres = await db.query(`
        SELECT p.idProveedor, p.razonSocial, p.direccionProvedor, m.nombre municipio, d.nombre departamento
        FROM PROVEDORES p
        JOIN PROVEDOR_CATEGORIAS pc ON pc.idProveedor = p.idProveedor
        JOIN CATEGORIAS_DE_PROVEDORES c ON c.idCategoria = pc.idCategoria AND c.nombre = :categoria
        LEFT JOIN MUNICIPIOS m ON m.id = p.ciudad
        LEFT JOIN DEPARTAMENTOS d ON d.id = p.departamento
        WHERE ${TODOS ? "(p.coordenadasOrigen IS NULL OR (p.coordenadasOrigen = 'geocodificada' AND p.coordenadasRevisadas = 0))" : 'p.coordenadasOrigen IS NULL'}
        ORDER BY p.razonSocial`, { replacements: { categoria: CATEGORIA_CONFECCIONISTA }, type: QueryTypes.SELECT });
    console.log(`${talleres.length} taller(es) por geocodificar${APLICAR ? '' : ' (sin guardar: agrega --aplicar)'}\n`);
    const cuenta = { buenas: 0, dudosas: 0, sinResultado: 0, sinDireccion: 0, errores: 0 };
    for (const t of talleres) {
        if (!t.direccionProvedor?.trim()) { cuenta.sinDireccion++; console.log(`· ${t.razonSocial}: sin dirección`); continue; }
        try {
            const r = await geocodificarDireccion({ direccion: t.direccionProvedor, municipio: t.municipio, departamento: t.departamento });
            if (!r) { cuenta.sinResultado++; console.log(`✗ ${t.razonSocial}: Google no la encontró ("${t.direccionProvedor}")`); }
            else {
                cuenta[r.dudosa ? 'dudosas' : 'buenas']++;
                console.log(`${r.dudosa ? '?' : '✓'} ${t.razonSocial}: ${r.direccion} (${r.precision})${r.dudosa ? ` — ${r.dudosa}` : ''}`);
                if (APLICAR) {
                    await db.query(`UPDATE PROVEDORES SET latitud = :lat, longitud = :lng, coordenadasOrigen = 'geocodificada',
                        coordenadasPrecision = :precision, coordenadasRevisadas = 0, coordenadasEn = NOW(), coordenadasDuda = :duda
                        WHERE idProveedor = :id`, { replacements: { lat: r.latitud, lng: r.longitud, precision: r.precision, duda: r.dudosa, id: t.idProveedor } });
                }
            }
        } catch (e) {
            cuenta.errores++;
            console.log(`✗ ${t.razonSocial}: ${e.message}`);
            if (/REQUEST_DENIED|OVER_QUERY_LIMIT|OVER_DAILY_LIMIT/.test(e.message)) break;   // la clave o el cupo: no sigue
        }
        await pausa(PAUSA_MS);
    }
    console.log(`\nBuenas ${cuenta.buenas} · Dudosas ${cuenta.dudosas} · Google no las encontró ${cuenta.sinResultado} · Sin dirección ${cuenta.sinDireccion} · Errores ${cuenta.errores}`);
}

db.authenticate().then(correr).then(() => process.exit(0)).catch((e) => { console.error('✗', e.message); process.exit(1); });
