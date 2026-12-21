import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Banco de piezas: se monta dentro de la pantalla Pug de admin/insumos/banco-piezas
// (views/administrador/produccion/bancoPiezas.pug, helpers/appsReact.js).
const raiz = document.getElementById('banco-piezas');
if (raiz) {
    createRoot(raiz).render(
        <StrictMode>
            <App />
        </StrictMode>
    );
}
