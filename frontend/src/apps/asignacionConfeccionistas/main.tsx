import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Tarjeta "Confeccionistas" en el detalle de una orden de producción (columna derecha de
// views/administrador/produccion/ordenProduccionDetalle.pug, helpers/appsReact.js).
const raiz = document.getElementById('asignacion-confeccionistas');
if (raiz?.dataset.orden) {
    createRoot(raiz).render(
        <StrictMode>
            <App idOrden={raiz.dataset.orden} puedeEditar={raiz.dataset.puedeEditar === 'true'} />
        </StrictMode>
    );
}
