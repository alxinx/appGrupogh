import fs from 'fs';
import path from 'path';

// Una app de React montada DENTRO de una pantalla Pug del panel (2026-12-19; la primera es el
// tablero de lo cortado de admin/procesos). La pantalla conserva el layout del panel —menú,
// header, sesión y permisos en vivo— y la app pinta su contenido en un <div>.
//
// Vite compila la entrada con un nombre con huella (public/apps/assets/procesos-1a2b3c.js) y
// escribe el mapa en public/apps/.vite/manifest.json (vite.config.js, `manifest: true`). Esto
// lo lee y devuelve lo que la vista tiene que cargar: el módulo de entrada y los trozos
// compartidos que importa, para precargarlos. Las apps que se abren solas (el portal del
// operador) no pasan por acá: Vite les escribe su propio index.html.
const MANIFIESTO = path.resolve('public/apps/.vite/manifest.json');
const BASE = '/apps/';
const EN_PRODUCCION = process.env.NODE_ENV === 'production';

let enCache = null;
const leerManifiesto = () => {
    // En producción la compilación no cambia mientras corre el proceso; en local se relee para
    // que `npm run front:watch` se vea sin reiniciar el servidor.
    if (enCache && EN_PRODUCCION) return enCache;
    try {
        enCache = JSON.parse(fs.readFileSync(MANIFIESTO, 'utf8'));
    } catch {
        enCache = null;
    }
    return enCache;
};

/**
 * Los archivos de una app embebida: { entrada, precargas } (URLs), o null si no está compilada
 * (la vista muestra entonces un aviso en vez de una pantalla en blanco).
 * @param nombre  la carpeta de la app en frontend/src/apps/
 */
export function archivosApp(nombre) {
    const manifiesto = leerManifiesto();
    const entrada = manifiesto?.[`src/apps/${nombre}/main.tsx`];
    if (!entrada) return null;
    const precargas = new Set();
    const recorrer = (claves) => {
        for (const clave of claves || []) {
            const trozo = manifiesto[clave];
            if (!trozo || precargas.has(BASE + trozo.file)) continue;
            precargas.add(BASE + trozo.file);
            recorrer(trozo.imports);
        }
    };
    recorrer(entrada.imports);
    return { entrada: BASE + entrada.file, precargas: [...precargas] };
}
