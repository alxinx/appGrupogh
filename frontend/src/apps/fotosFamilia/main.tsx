import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Fotos por familia: se monta dentro de la pantalla Pug de admin/inventario/fotos
// (views/administrador/inventarios/fotosFamilia.pug, helpers/appsReact.js).
const raiz = document.getElementById('fotos-familia');
if (raiz) {
    createRoot(raiz).render(
        <StrictMode>
            <App />
        </StrictMode>
    );
}
