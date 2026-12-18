import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';

// Piezas de formulario con el diseño del panel (.label, .field-text, .error, .btn). Una sola
// copia para todas las apps de React: una pantalla nueva arma sus campos con esto y no vuelve
// a escribir las clases.

/** Mensaje de error (o de éxito, con `tipo="ok"`) dentro de una tarjeta. Como avisoAuth en Pug. */
export function Aviso({ tipo = 'error', children }: { tipo?: 'error' | 'ok'; children: ReactNode }) {
    if (!children) return null;
    return tipo === 'ok'
        ? <p className="gh-aparece mt-4 mb-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm p-3" role="status">{children}</p>
        : <p className="gh-aparece error" role="alert">{children}</p>;
}

type PropsCampo = InputHTMLAttributes<HTMLInputElement> & { etiqueta: string; error?: string };

/** Campo con su etiqueta y su error debajo. `aria-invalid` marca el error para lectores de pantalla. */
export function Campo({ etiqueta, error, className = '', ...input }: PropsCampo) {
    const id = useId();
    return (
        <div className="mb-4">
            <label className="label" htmlFor={id}>{etiqueta}</label>
            <input id={id} className={`field-text ${className}`} aria-invalid={!!error} {...input} />
            {error && <p className="error">{error}</p>}
        </div>
    );
}

/** Contraseña con el botón de mostrar u ocultar, como views/components/campoContrasena.pug. */
export function CampoContrasena({ etiqueta, error, ...input }: PropsCampo) {
    const id = useId();
    const [visible, setVisible] = useState(false);
    const texto = visible ? 'Ocultar contraseña' : 'Mostrar contraseña';
    return (
        <div className="mb-4">
            <label className="label" htmlFor={id}>{etiqueta}</label>
            <div className="relative">
                <input
                    id={id}
                    type={visible ? 'text' : 'password'}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    className="field-text pr-11"
                    aria-invalid={!!error}
                    {...input}
                />
                <button
                    type="button"
                    onClick={() => setVisible((v) => !v)}
                    aria-controls={id}
                    aria-pressed={visible}
                    aria-label={texto}
                    title={texto}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gh-primaryHover focus:outline-none focus-visible:text-gh-primaryHover cursor-pointer"
                >
                    <i className={`fi ${visible ? 'fi-rr-eye-crossed' : 'fi-rr-eye'} leading-none`} aria-hidden="true" />
                </button>
            </div>
            {error && <p className="error">{error}</p>}
        </div>
    );
}

/**
 * Botón del panel. `variante` = la clase del panel (primary, secondary, danger); mientras
 * `cargando`, queda deshabilitado y muestra `textoCargando` (evita el doble envío).
 */
export function Boton({ variante = 'primary', cargando = false, textoCargando = 'Un momento…', icono, children, className = '', disabled, type = 'button', ...boton }:
    ButtonHTMLAttributes<HTMLButtonElement> & { variante?: 'primary' | 'secondary' | 'danger'; cargando?: boolean; textoCargando?: string; icono?: string }) {
    return (
        <button type={type} className={`btn btn-${variante} ${className}`} disabled={disabled || cargando} aria-busy={cargando} {...boton}>
            {icono && !cargando && <i className={`fi ${icono} leading-none`} aria-hidden="true" />}
            {cargando ? textoCargando : children}
        </button>
    );
}

/**
 * Interruptor (switch) con el mismo aspecto que el del panel (interruptorHtml de
 * src/js/modalConfirmacion.js): rosa de marca al prenderse. La etiqueta va al lado.
 */
export function Interruptor({ etiqueta, activo, onCambio, deshabilitado = false, ayuda, compacto = false }: {
    etiqueta: string; activo: boolean; onCambio: (v: boolean) => void; deshabilitado?: boolean;
    /** Texto completo (title y lector de pantalla) cuando la etiqueta visible es corta. */
    ayuda?: string;
    /** Etiqueta pequeña, para ir dentro de otro control (p. ej. un campo). */
    compacto?: boolean;
}) {
    return (
        <label title={ayuda} className={`inline-flex items-center ${compacto ? 'gap-1.5' : 'gap-2.5'} select-none ${deshabilitado ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
            <span className="relative inline-flex items-center flex-shrink-0">
                <input type="checkbox" className="sr-only peer" checked={activo} disabled={deshabilitado} onChange={(e) => onCambio(e.target.checked)} aria-label={ayuda ?? etiqueta} />
                <span className="w-9 h-5 bg-slate-200 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-(--gh-resorte-dur) after:ease-(--gh-resorte) transition-colors duration-200 peer-checked:bg-gh-primary peer-focus-visible:ring-2 peer-focus-visible:ring-gh-primary peer-focus-visible:ring-offset-2" />
            </span>
            <span className={compacto ? 'text-[11px] font-bold text-slate-500' : 'text-sm font-semibold text-slate-700'} aria-hidden={!!ayuda}>{etiqueta}</span>
        </label>
    );
}

/** Largo del código de empleado (EMPLEADOS.codigoEmpleado, STRING(5), siempre dígitos). */
export const LARGO_CODIGO_EMPLEADO = 5;

/**
 * Código de empleado en cajitas, una por dígito: las MISMAS del panel (src/js/codigoCajitas.js),
 * con sus mismas clases `.gh-codigo*` de public/css/input.css. Un solo <input> real,
 * transparente, encima de las cajitas: recibe el foco, el teclado y el pegado; las cajitas solo
 * dibujan. Los dígitos salen como puntos: es una credencial y se escribe con gente alrededor.
 */
export function CampoCodigoEmpleado({ valor, onCambio, estado = null, mensaje, etiqueta = 'Tu código de empleado', deshabilitado = false, centrado = false }: {
    valor: string; onCambio: (v: string) => void; etiqueta?: string; deshabilitado?: boolean;
    /** Resultado de la verificación: cajitas en verde ('ok') o rojo ('error'), como pintarCodigo del panel. */
    estado?: 'ok' | 'error' | null;
    /** Debajo de las cajitas: quién quedó verificado o por qué no. */
    mensaje?: ReactNode;
    /** Centrado, con su etiqueta y su mensaje: el paso final de una ventana (como en el panel). */
    centrado?: boolean;
}) {
    const id = useId();
    const [enfocado, setEnfocado] = useState(false);
    return (
        <div className={centrado ? 'text-center' : ''}>
            <label htmlFor={id} className="label">{etiqueta}</label>
            <div className={`gh-codigo ${estado ? `gh-codigo-${estado}` : ''} ${deshabilitado ? 'gh-codigo-deshabilitado' : ''}`}
                style={centrado ? { marginInline: 'auto' } : undefined}>
                {Array.from({ length: LARGO_CODIGO_EMPLEADO }, (_, i) => (
                    <span key={i} aria-hidden="true"
                        className={`gh-codigo-caja ${i < valor.length ? 'gh-codigo-llena' : ''} ${enfocado && i === Math.min(valor.length, LARGO_CODIGO_EMPLEADO - 1) ? 'gh-codigo-activa' : ''}`} />
                ))}
                <input id={id} type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={LARGO_CODIGO_EMPLEADO} value={valor} disabled={deshabilitado}
                    onChange={(e) => onCambio(e.target.value.replace(/\D/g, '').slice(0, LARGO_CODIGO_EMPLEADO))}
                    onFocus={() => setEnfocado(true)} onBlur={() => setEnfocado(false)} aria-invalid={estado === 'error'} />
            </div>
            {mensaje && <p className={`text-sm mt-2 ${estado === 'ok' ? 'text-emerald-700 font-semibold' : estado === 'error' ? 'gh-codigo-aviso' : 'text-slate-500'}`} role="status">{mensaje}</p>}
        </div>
    );
}
