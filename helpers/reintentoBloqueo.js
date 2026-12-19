// Un bloqueo mutuo (deadlock) de MySQL no es un error del negocio: InnoDB mata una de las dos
// transacciones que se esperaban entre sí y la deshace entera, y lo que corresponde es volver
// a correrla. Pasa cuando dos personas tocan el mismo bulto al mismo tiempo: la segunda espera
// la fila de STOCKS mientras la primera inserta las prendas sueltas en la misma tabla. Al
// reintentar, la segunda ya ve el resultado de la primera y responde lo que corresponde (409).

const INTENTOS = 3;

export function esBloqueoMutuo(error) {
    return (error?.parent?.code ?? error?.original?.code ?? error?.code) === 'ER_LOCK_DEADLOCK';
}

/**
 * Corre `trabajo` (que abre y cierra su propia transacción) y lo repite si MySQL lo eligió como
 * víctima de un bloqueo mutuo. Cualquier otro error sube tal cual.
 */
export async function conReintentoPorBloqueo(trabajo, { intentos = INTENTOS } = {}) {
    for (let intento = 1; ; intento++) {
        try {
            return await trabajo();
        } catch (e) {
            if (intento >= intentos || !esBloqueoMutuo(e)) throw e;
            console.warn(`[bloqueo mutuo] reintento ${intento} de ${intentos - 1}`);
            // Una espera corta y distinta para que los dos no vuelvan a chocar en el mismo instante.
            await new Promise(r => setTimeout(r, 15 * intento + Math.floor(Math.random() * 15)));
        }
    }
}
