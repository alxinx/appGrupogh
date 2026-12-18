import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

// Movimiento de las apps de React (2026-12-10, criterio de la skill apple-design): todo lo que
// aparece o se va lo hace con un resorte sin rebote (--gh-resorte en public/css/input.css),
// sale por el mismo camino por el que entró y se puede interrumpir en cualquier momento: son
// transiciones de CSS, que arrancan desde el valor que se ve en pantalla. Con "reducir
// movimiento" queda solo el fundido. Una sola copia: una app nueva usa estas piezas y las
// clases .gh-* de la hoja del panel, no escribe su propia animación.

// El último elemento que se tocó o se clicó. Safari (iPad incluido) no le da el foco a un
// botón al tocarlo, así que el foco no alcanza para saber desde dónde se abrió una ventana.
let ultimoToque: { el: Element; en: number } | null = null;
if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', (e) => {
        const el = e.target instanceof Element ? e.target.closest('button, a, [role="button"]') : null;
        if (el) ultimoToque = { el, en: Date.now() };
    }, { capture: true, passive: true });
}

/**
 * El control que abrió lo que se está montando (una ventana): el que tiene el foco o, si el
 * navegador no se lo dio, el que se tocó hace menos de un segundo. Null si no se sabe.
 */
export function elementoQueAbrio(): HTMLElement | null {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a !== document.body) return a;
    return ultimoToque && Date.now() - ultimoToque.en < 1_000 && ultimoToque.el instanceof HTMLElement ? ultimoToque.el : null;
}

/** Lo que dura la salida (en public/css/input.css, `--gh-salida`). Lo que se va sigue montado ese tiempo. */
export const MS_SALIDA = 280;

/**
 * Mantiene el último valor mientras sale: cuando `valor` pasa a null, devuelve el anterior con
 * `saliendo` durante MS_SALIDA y después null. Si vuelve un valor a mitad de la salida, se
 * muestra ya: la transición se da vuelta desde donde iba.
 */
export function usePresencia<T>(valor: T | null | undefined | false): { valor: T | null; saliendo: boolean } {
    const [ultimo, setUltimo] = useState<T | null>(valor || null);
    useEffect(() => {
        if (valor) { setUltimo(valor); return; }
        const t = setTimeout(() => setUltimo(null), MS_SALIDA);
        return () => clearTimeout(t);
    }, [valor]);
    // En el mismo render en que cambia `valor` ya se refleja (no espera al efecto): uno nuevo se
    // muestra; sin valor, lo último que hubo está saliendo hasta que vence el tiempo.
    return valor ? { valor, saliendo: false } : { valor: ultimo, saliendo: ultimo !== null };
}

const Saliendo = createContext(false);
/** ¿Lo que se está dibujando va de salida? La lee la Ventana para animar su cierre. */
export const useSaliendo = () => useContext(Saliendo);

/**
 * Monta `children(valor)` mientras haya valor y lo deja salir animado cuando se vuelve null.
 * Uso: `<Presencia valor={editando}>{(e) => <MiVentana … />}</Presencia>` — la ventana no
 * necesita saber nada: se entera de que sale por useSaliendo().
 */
export function Presencia<T>({ valor, children }: { valor: T | null | undefined | false; children: (v: T) => ReactNode }) {
    const p = usePresencia(valor);
    return p.valor === null ? null : <Saliendo.Provider value={p.saliendo}>{children(p.valor)}</Saliendo.Provider>;
}

/**
 * Indicador que se desliza a la opción activa (la raya del menú, la píldora de un filtro, la
 * selección de la barra lateral): el cambio se ve como un movimiento, no como un salto. Marca la
 * opción activa con `data-activo="true"`; el indicador se mide contra ella y se vuelve a medir si
 * cambia de tamaño (un contador que crece). La primera vez aparece en su lugar, sin deslizarse.
 * `eje` 'y' lo mueve en vertical (una lista de opciones una debajo de otra).
 */
export function useIndicador<T extends HTMLElement>(clave: unknown, eje: 'x' | 'y' = 'x') {
    const contenedor = useRef<T>(null);
    const [caja, setCaja] = useState<{ pos: number; tam: number } | null>(null);
    const primera = useRef(true);
    useLayoutEffect(() => {
        const c = contenedor.current;
        if (!c) return;
        const medir = () => {
            const el = c.querySelector<HTMLElement>('[data-activo="true"]');
            setCaja(el ? (eje === 'x' ? { pos: el.offsetLeft, tam: el.offsetWidth } : { pos: el.offsetTop, tam: el.offsetHeight }) : null);
        };
        medir();
        const ro = new ResizeObserver(medir);
        // El contenedor también: si cambia de tamaño (otro punto de quiebre), las opciones se movieron.
        [c, ...Array.from(c.children)].forEach(h => ro.observe(h));
        return () => ro.disconnect();
    }, [clave, eje]);
    useEffect(() => { if (caja) primera.current = false; }, [caja]);
    const estilo: CSSProperties = caja
        ? {
            ...(eje === 'x' ? { width: caja.tam, transform: `translateX(${caja.pos}px)` } : { height: caja.tam, transform: `translateY(${caja.pos}px)` }),
            transition: primera.current ? 'none' : undefined
        }
        : { opacity: 0 };
    return { contenedor, estilo };
}
