import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Ubicación de talleres: se monta dentro de la pantalla Pug de admin/confeccionistas/ubicacion
// (views/administrador/produccion/ubicacionTalleres.pug, helpers/appsReact.js).
const raiz = document.getElementById('ubicacion-talleres');
if (raiz) {
    createRoot(raiz).render(
        <StrictMode>
            <App claveMapa={raiz.dataset.claveMapa || ''} />
        </StrictMode>
    );
}
