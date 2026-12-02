import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

// Apps de React del proyecto (CLAUDE.md §2 "Vistas"). Cada app es una carpeta de frontend/
// con su index.html; las piezas comunes viven en frontend/src/compartido y Vite las comparte
// entre apps en un mismo chunk.
//
// Salida: public/apps/<app>/index.html y public/apps/assets/*. Express sirve los assets como
// estáticos (`/apps/assets/…`) y cada app entrega su index.html por su propia ruta.
//
// Estilos: NO pasan por Vite. Las apps usan la misma hoja del panel (/css/output.css): Tailwind
// ya escanea los .tsx de frontend/, así que tokens, botones y campos son exactamente los mismos.
//
//   npm run front:build   compila todas las apps
//   npm run front:watch   recompila al guardar (Express las sirve en :9090)
//   npm run front:dev     servidor de Vite con recarga en caliente en :5173 (API → :9090)
const APPS = ['operador'];
const BACKEND = 'http://localhost:9090';

export default defineConfig({
    root: 'frontend',
    base: '/apps/',
    plugins: [react()],
    build: {
        outDir: resolve('public/apps'),
        emptyOutDir: true,
        rollupOptions: {
            input: Object.fromEntries(APPS.map((app) => [app, resolve('frontend', app, 'index.html')]))
        }
    },
    server: {
        port: 5173,
        // La API, la hoja de estilos y las imágenes las da Express. Mismo host (localhost),
        // así que la cookie de sesión vale en los dos puertos.
        proxy: Object.fromEntries(
            [...APPS.map((app) => `/${app}/api`), '/css', '/img', '/favicon.ico', '/favicon-16x16.png', '/favicon-32x32.png']
                .map((ruta) => [ruta, { target: BACKEND }])
        )
    }
});
