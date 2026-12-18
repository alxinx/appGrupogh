// El negocio opera en Colombia: "hoy" siempre significa el día calendario en America/Bogota,
// sin importar en qué zona horaria corra el servidor.
//
// El patrón `new Date(); setHours(0,0,0,0)` que se usa en otras partes del código da el
// resultado correcto solo mientras el proceso corra en America/Bogota. Si algún día se
// despliega en un servidor en UTC, ese cálculo se corre 5 horas y los contadores de "hoy"
// empiezan a incluir o excluir pedidos que no corresponden.
//
// Colombia no aplica horario de verano, así que el desfase es fijo en -05:00 y no hace falta
// una librería de zonas horarias para resolverlo.
const OFFSET_BOGOTA_MS = 5 * 60 * 60 * 1000;

/**
 * Instante en que empezó el día actual en Bogotá (medianoche hora Colombia).
 * Sirve para comparar contra columnas DATETIME, que Sequelize maneja en UTC.
 *
 * @param {Date} [referencia] Momento desde el cual calcular; por defecto, ahora.
 * @returns {Date}
 */
export function inicioDelDiaBogota(referencia = new Date()) {
    // Se corren los campos del instante para que getUTC* devuelva la hora de pared en Bogotá.
    const enBogota = new Date(referencia.getTime() - OFFSET_BOGOTA_MS);
    // Se trunca a medianoche sobre esos campos...
    const medianoche = Date.UTC(enBogota.getUTCFullYear(), enBogota.getUTCMonth(), enBogota.getUTCDate());
    // ...y se devuelve el instante real que le corresponde.
    return new Date(medianoche + OFFSET_BOGOTA_MS);
}


/**
 * El día calendario de hoy en Bogotá como 'YYYY-MM-DD' (el formato de una columna DATEONLY
 * y de un <input type="date">). Comparar dos de estos strings es comparar fechas.
 *
 * @param {Date} [referencia] Momento desde el cual calcular; por defecto, ahora.
 * @returns {string}
 */
export function fechaHoyBogota(referencia = new Date()) {
    return new Date(referencia.getTime() - OFFSET_BOGOTA_MS).toISOString().slice(0, 10);
}

// Un día 'YYYY-MM-DD' (el de un filtro "desde"/"hasta") como el instante en que empieza o
// termina en Bogotá. Sin esto, "desde el 18" significaba la medianoche del servidor, que en
// un host en UTC deja afuera las primeras cinco horas del día en la tienda.
export const inicioDeFechaBogota = (iso) => new Date(`${iso}T00:00:00.000-05:00`);
export const finDeFechaBogota    = (iso) => new Date(`${iso}T23:59:59.999-05:00`);
