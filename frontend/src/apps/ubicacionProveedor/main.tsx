import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
    AccionesUbicacion, CuerpoUbicacion, ESTADO_UBICACION, EstadoUbicacionChip, useUbicacion, type TallerUbicacion
} from '../../compartido/ubicacion/UbicacionTaller';

// Tarjeta "Ubicación del taller" en la ficha de un proveedor confeccionista
// (views/administrador/supplier/ver.pug, columna derecha). Las mismas piezas que
// Confeccionistas → Ubicación de talleres (compartido/ubicacion/UbicacionTaller.tsx); guarda
// por /admin/provedores/:id/ubicacion con el permiso de Proveedores. El taller llega pintado
// por el servidor en data-taller (controller/admin/proveedoresController.js).

type Props = { claveMapa: string; geocodificacion: boolean; puedeEditar: boolean };

// Guardar el formulario con otra dirección vuelve a ubicar el taller: la vista avisa con el
// evento 'ubicacion-taller' y la tarjeta arranca de nuevo con la ubicación nueva.
function Tarjeta({ inicial, ...props }: Props & { inicial: TallerUbicacion }) {
    const [taller, setTaller] = useState(inicial);
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const alCambiar = (e: Event) => { setTaller((e as CustomEvent<TallerUbicacion>).detail); setVersion(v => v + 1); };
        document.addEventListener('ubicacion-taller', alCambiar);
        return () => document.removeEventListener('ubicacion-taller', alCambiar);
    }, []);
    return <Contenido key={version} taller={taller} onGuardado={setTaller} {...props} />;
}

function Contenido({ taller, onGuardado, claveMapa, geocodificacion, puedeEditar }: Props & { taller: TallerUbicacion; onGuardado: (t: TallerUbicacion) => void }) {
    const u = useUbicacion(taller, `/admin/provedores/${taller.idProveedor}/ubicacion`, onGuardado);
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
                <EstadoUbicacionChip estado={taller.estado} />
                <span className="text-xs text-slate-500 text-right">{ESTADO_UBICACION[taller.estado].texto}</span>
            </div>
            <CuerpoUbicacion u={u} claveMapa={claveMapa} altoMapa="h-[260px]" />
            {puedeEditar
                ? <div className="flex flex-wrap items-center justify-end gap-2"><AccionesUbicacion u={u} geocodificacion={geocodificacion} separarEnlace={false} /></div>
                : <p className="text-xs text-slate-500">Para corregirla hace falta el permiso de editar proveedores.</p>}
        </div>
    );
}

const raiz = document.getElementById('ubicacion-taller');
if (raiz?.dataset.taller) {
    createRoot(raiz).render(
        <StrictMode>
            <Tarjeta inicial={JSON.parse(raiz.dataset.taller)} claveMapa={raiz.dataset.claveMapa || ''}
                geocodificacion={raiz.dataset.geocodificacion === 'true'} puedeEditar={raiz.dataset.puedeEditar === 'true'} />
        </StrictMode>
    );
}
