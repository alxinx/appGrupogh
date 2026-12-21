import { useState } from 'react';

/** La imagen de la prenda (la de la ficha); sin imagen, el ícono de una prenda sobre pizarra.
 *  La comparten el tablero de Procesos y el Banco de piezas. */
export function Miniatura({ imagen, tam = 'w-14 h-14' }: { imagen: string | null; tam?: string }) {
    const [falla, setFalla] = useState(false);
    return (
        <span className={`${tam} rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center flex-shrink-0 ring-1 ring-slate-200`}>
            {imagen && !falla
                ? <img src={imagen} alt="" loading="lazy" onError={() => setFalla(true)} className="w-full h-full object-cover" />
                : <i className="fi fi-rr-shirt text-xl leading-none text-slate-400" aria-hidden="true" />}
        </span>
    );
}
