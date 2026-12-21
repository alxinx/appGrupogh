import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Tablero de lo cortado: se monta dentro de la pantalla Pug de admin/procesos
// (views/administrador/produccion/procesosListado.pug, helpers/appsReact.js).
const raiz = document.getElementById('tablero-procesos');
if (raiz) {
    createRoot(raiz).render(
        <StrictMode>
            <App />
        </StrictMode>
    );
}
