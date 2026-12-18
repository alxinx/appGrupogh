import { Ventana } from '../../compartido/Ventana';
import { Boton } from '../../compartido/formulario';
import { cuando, Estado } from './formato';
import { metros } from './largoRollo';
import { ResumenCorte } from './OrdenesCorte';
import type { OrdenCorte } from './api';

// "Ver corte" (2026-12-18): el resumen de una orden de corte en una ventana, para que el
// cortador sepa qué corte es antes de asignarle un rollo (ventana de largo y corte). Solo lee:
// usa el mismo resumen que el detalle de la orden (ResumenCorte).

export function VerCorte({ c, reloj, onCerrar }: { c: OrdenCorte; reloj: number; onCerrar: () => void }) {
    return (
        <Ventana titulo={`${c.numero} · resumen`} icono="fi-rr-eye" onCerrar={onCerrar}
            subtitulo={<>{c.tela} · trazo de {metros(c.largoM)} × {metros(c.anchoM)}{c.creadaEn ? ` · creada ${cuando(c.creadaEn, reloj).toLowerCase()}` : ''}</>}
            pie={<>
                <span className="mr-auto">{c.estado === 'borrador' ? <Estado tono="reposo">Por cortar</Estado> : <Estado tono="listo" icono="fi-rr-check">Cortada</Estado>}</span>
                <Boton variante="secondary" onClick={onCerrar}>Cerrar</Boton>
            </>}>
            <div className="flex flex-col gap-5">
                <ResumenCorte c={c} reloj={reloj} />
            </div>
        </Ventana>
    );
}
