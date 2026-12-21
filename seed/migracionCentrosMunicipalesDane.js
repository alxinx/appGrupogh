import dotenv from 'dotenv';
import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import municipiosDane from './municipiosDaneData.js';
import centrosDane from './municipiosDaneCoordenadas.js';

dotenv.config();

const existeColumna = async (columna) => Number((await db.query(`
    SELECT COUNT(*) AS n
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'MUNICIPIOS'
      AND COLUMN_NAME = :columna
`, { replacements: { columna }, type: QueryTypes.SELECT }))[0].n) > 0;

export async function migrarCentrosMunicipalesDane() {
    const codigosDane = new Set(municipiosDane.map(m => m.id));
    const coordenadasPorCodigo = new Map(centrosDane.map(m => [m.id, m]));
    if (centrosDane.length !== codigosDane.size || coordenadasPorCodigo.size !== codigosDane.size
        || [...codigosDane].some(id => !coordenadasPorCodigo.has(id))) {
        throw new Error('El catálogo de coordenadas no coincide con los códigos DIVIPOLA.');
    }

    if (!(await existeColumna('latitud'))) {
        await db.query('ALTER TABLE MUNICIPIOS ADD COLUMN latitud DECIMAL(10,7) NULL');
    }
    if (!(await existeColumna('longitud'))) {
        await db.query('ALTER TABLE MUNICIPIOS ADD COLUMN longitud DECIMAL(10,7) NULL');
    }

    const idsExistentes = new Set((await db.query('SELECT id FROM MUNICIPIOS', { type: QueryTypes.SELECT })).map(m => String(m.id)));
    const municipiosFaltantes = [...codigosDane].filter(id => !idsExistentes.has(id));
    if (municipiosFaltantes.length) {
        throw new Error(`Faltan ${municipiosFaltantes.length} municipios; ejecuta primero db:migrar-municipios-dane.`);
    }

    const parciales = Number((await db.query(`
        SELECT COUNT(*) AS n FROM MUNICIPIOS
        WHERE (latitud IS NULL) <> (longitud IS NULL)
    `, { type: QueryTypes.SELECT }))[0].n);
    if (parciales) throw new Error(`Hay ${parciales} municipio(s) con coordenadas incompletas; revísalos antes de continuar.`);

    const filas = [...coordenadasPorCodigo.values()];
    for (let inicio = 0; inicio < filas.length; inicio += 100) {
        const lote = filas.slice(inicio, inicio + 100);
        const reemplazos = { ids: lote.map(f => f.id) };
        const latitudes = lote.map((f, i) => {
            reemplazos[`id${i}`] = f.id;
            reemplazos[`latitud${i}`] = f.latitud;
            return `WHEN :id${i} THEN :latitud${i}`;
        }).join(' ');
        const longitudes = lote.map((f, i) => `WHEN :id${i} THEN :longitud${i}`).join(' ');
        lote.forEach((f, i) => { reemplazos[`longitud${i}`] = f.longitud; });
        await db.query(`
            UPDATE MUNICIPIOS
            SET latitud = CASE id ${latitudes} ELSE latitud END,
                longitud = CASE id ${longitudes} ELSE longitud END
            WHERE id IN (:ids) AND latitud IS NULL AND longitud IS NULL
        `, { replacements: reemplazos });
    }

    const pendientes = Number((await db.query(`
        SELECT COUNT(*) AS n FROM MUNICIPIOS WHERE latitud IS NULL OR longitud IS NULL
    `, { type: QueryTypes.SELECT }))[0].n);
    if (pendientes) throw new Error(`Quedaron ${pendientes} municipio(s) sin coordenadas DANE.`);

    console.log(`✓ Coordenadas municipales DANE disponibles para ${filas.length} municipios`);
}

if (process.argv[1]?.endsWith('migracionCentrosMunicipalesDane.js')) {
    try {
        await db.authenticate();
        await migrarCentrosMunicipalesDane();
    } catch (e) {
        console.error('✗ No se pudieron cargar los centros municipales DANE:', e.message);
        process.exitCode = 1;
    } finally {
        await db.close();
    }
}
