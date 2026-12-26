// Cliente de la API para todas las apps de React. Una sola copia de cómo se habla con el
// backend: mismo origen (la cookie de sesión `_token` viaja sola y verificarOrigen la acepta),
// JSON de ida y vuelta, y un mensaje en español cuando algo falla.
//
// Las respuestas de error del backend traen `{ ok: false, mensaje, errores? }`
// (crearLogin, rutaProtegidaApi, verificarRolApi): `mensaje` es lo que se le muestra a la
// persona y `errores` el detalle por campo.

export type ErroresCampo = Record<string, string>;

export class ErrorApi extends Error {
    constructor(mensaje: string, public status: number, public errores: ErroresCampo = {}) {
        super(mensaje);
    }
}

/** ¿La sesión venció o se cerró? (401). La pantalla vuelve al ingreso en vez de mostrar el error. */
export const sesionVencida = (e: unknown): boolean => e instanceof ErrorApi && e.status === 401;

/** El mensaje del backend, o `respaldo` si el fallo no vino de la API (sin red, por ejemplo). */
export const mensajeDeError = (e: unknown, respaldo: string): string => (e instanceof ErrorApi ? e.message : respaldo);

type Metodo = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Pide `url` y devuelve el JSON. Un estado de error lanza `ErrorApi` con el mensaje del backend. */
export async function pedir<T>(url: string, { metodo = 'GET', cuerpo }: { metodo?: Metodo; cuerpo?: unknown } = {}): Promise<T> {
    // Un FormData (subir archivos) viaja tal cual: el navegador pone su Content-Type.
    const esFormulario = cuerpo instanceof FormData;
    let respuesta: Response;
    try {
        respuesta = await fetch(url, {
            method: metodo,
            credentials: 'same-origin',
            headers: { Accept: 'application/json', ...(cuerpo !== undefined && !esFormulario && { 'Content-Type': 'application/json' }) },
            body: esFormulario ? cuerpo : cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined
        });
    } catch {
        throw new ErrorApi('No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.', 0);
    }

    const datos = await respuesta.json().catch(() => null);
    if (!respuesta.ok) {
        throw new ErrorApi(datos?.mensaje || 'Algo salió mal. Intenta de nuevo.', respuesta.status, datos?.errores || {});
    }
    return datos as T;
}

/**
 * Pide un archivo a la API (un PDF) con fetch —las rutas de la API no responden a una URL
 * escrita en la barra— y lo devuelve como Blob. Los errores llegan en JSON, igual que en `pedir`.
 */
export async function pedirArchivo(url: string): Promise<Blob> {
    let respuesta: Response;
    try {
        respuesta = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/pdf, application/json' } });
    } catch {
        throw new ErrorApi('No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.', 0);
    }
    if (!respuesta.ok) {
        const datos = await respuesta.json().catch(() => null);
        throw new ErrorApi(datos?.mensaje || 'Algo salió mal. Intenta de nuevo.', respuesta.status, datos?.errores || {});
    }
    return respuesta.blob();
}

/** Guarda en el equipo un archivo ya abierto como URL de objeto (URL.createObjectURL). */
export function guardarArchivo(urlObjeto: string, nombre: string) {
    const enlace = document.createElement('a');
    enlace.href = urlObjeto;
    enlace.download = nombre;
    document.body.append(enlace);
    enlace.click();
    enlace.remove();
}
