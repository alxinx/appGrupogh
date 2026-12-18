import { pedirArchivo, pedir } from '../../compartido/api';

// API del portal del operador (routes/operadorRoutes.js). Rutas relativas a la raíz: valen
// igual en operador.grupogh.co y en /operador del portal (los dos llegan a /operador/api).
const BASE = '/operador/api';

export type Operador = { nombre: string };
export type Sesion = { usuario: Operador | null; enlaceOlvido: string };

export const consultarSesion = () => pedir<Sesion>(`${BASE}/sesion`);

export const ingresar = (datos: { emailUsuario: string; password: string }) =>
    pedir<{ ok: true; destino: string }>(`${BASE}/ingresar`, { metodo: 'POST', cuerpo: datos });

export const salir = () => pedir<{ ok: true }>(`${BASE}/salir`, { metodo: 'POST' });

// Panel de corte y tendido (helpers/tableroCorte.js): solo lo que la pantalla pinta y lo que
// sus acciones necesitan (códigos de lote y rollo, número de mesa). Sin ids internos.
type BaseLote = { lote: string; tela: string; color: string | null; colorHex: string | null; orden: string | null; proveedor: string | null };
export type RolloPendiente = { codigo: string; kg: number | null; metros: number | null };
export type LotePendiente = BaseLote & { confirmado: string; kg: number; reposoHoras: number; sinMedir: number; rollos: RolloPendiente[] };
/** Un rollo tendido: su ancho, kilos, metros (null sin medir) y cuándo queda listo. */
export type RolloExtendido = {
    codigo: string; anchoM: number | null; kg: number | null; metros: number | null; tendidoEn: string | null; listoDesde: string | null;
    /** Si se finalizó más de 90 min antes de lo recomendado: quién (el del código) y cuántos minutos antes. */
    finalizadoManual: { por: string | null; antesMin: number } | null;
    /** La orden por cortar que ya lo tiene, con su largo y capas (2026-12-12): no se devuelve. */
    enCorte: string | null;
    /** Para qué corte sin tela está apartado (CT-N), o null si está libre (2026-12-11). */
    separadoPara: string | null;
    /** Libre: los cortes sin tela a los que les sirve por ancho (en reposo se separa; listo, se asigna desde su tarjeta). */
    aptoPara: string[];
};
export type LoteExtendido = BaseLote & {
    mesa: string | null; tendidoEn: string | null; listoDesde: string | null; reposoHoras: number;
    rollos: RolloExtendido[]; kg: number; metros: number; anchoMinM: number | null; anchoMaxM: number | null; responsable: string | null;
};
/** Un lote que el proveedor ya despachó y no ha llegado a bodega: kilos declarados por él. */
export type LotePorLlegar = BaseLote & {
    despacho: number; enviadoEn: string | null; fechaEstimada: string | null; kg: number; rollos: { codigo: string; kg: number }[];
};
/**
 * Una orden de corte (helpers/tableroCorte.js): por cortar (borrador) o cortada hace poco. El
 * trazo, sus referencias con las prendas por talla del corte entero, y cada rollo con sus capas.
 */
export type OrdenCorte = {
    numero: string; estado: 'borrador' | 'cortada'; tela: string; largoM: number; anchoM: number;
    fechaRequerida: string | null; notas: string | null; creadaEn: string | null; cortadaEn: string | null;
    capas: number; prendas: number;
    /** Guardada sin tela: todavía no tiene rollos (se le eligen en el panel). */
    sinTela: boolean;
    referencias: { estilo: string; prendas: number; tallas: { talla: string; prendas: number }[] }[];
    /** Las piezas del trazo que se cortan, con cuántas salen por capa (2026-12-15). */
    piezas: PiezaCorte[];
    rollos: RolloCorte[];
};
/** Una pieza del corte. `clave` (referencia|pieza|talla) es como el servidor la reconoce. */
export type PiezaCorte = { clave: string; estilo: string; pieza: string; talla: string; porCapa: number };
export type RolloCorte = {
    codigo: string; lote: string; color: string | null; colorHex: string | null; anchoM: number | null; capas: number; metros: number; estado: string; listo: boolean;
    /** Lo que salió de verdad (por clave de pieza) y por qué faltaron, si ya se anotó (2026-12-15). */
    piezas: { sacadas: Record<string, number>; motivo: string | null; en: string | null; por: string | null } | null;
};
export type Tablero = { ahora: string; pendientes: LotePendiente[]; extendidos: LoteExtendido[]; porLlegar: LotePorLlegar[]; cortes: OrdenCorte[] };

export const consultarTablero = () => pedir<Tablero>(`${BASE}/tablero`);

/** Canal en vivo del panel (SSE): avisa que el tablero cambió. */
export const URL_EVENTOS = `${BASE}/eventos`;

// Solo el ancho de cada rollo (2026-12-02); el servidor también acepta mesa y metros, opcionales.
export type DatosTender = { reposoHoras: number; rollos: { codigo: string; anchoM: string }[] };
export const tenderLote = (lote: string, datos: DatosTender) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/lotes/${encodeURIComponent(lote)}/tender`, { metodo: 'POST', cuerpo: datos });

// "Finalizar extendido": los rollos elegidos quedan listos para cortar. Motivo obligatorio y el
// código de empleado de quien tiene la sesión abierta.
export const MOTIVO_MIN = 5;    // helpers/rollosTela.js MOTIVO_ROLLO_MIN
export const MOTIVO_MAX = 300;  // helpers/rollosTela.js MOTIVO_ROLLO_MAX
export const finalizarExtendido = (lote: string, datos: { rollos: string[]; motivo: string; codigoEmpleado: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/lotes/${encodeURIComponent(lote)}/finalizar`, { metodo: 'POST', cuerpo: datos });

/** Revisa el código de empleado de la sesión al terminar de escribirlo (las cajitas en verde o rojo). */
export const verificarCodigo = (codigoEmpleado: string) =>
    pedir<{ ok: true; nombre: string }>(`${BASE}/codigo/verificar`, { metodo: 'POST', cuerpo: { codigoEmpleado } });

/**
 * Separar rollos en reposo para un corte sin tela, o soltarlos (2026-12-11). Con el código de
 * empleado de la sesión; el servidor revisa que cada rollo sirva por ancho.
 */
export const separarRollos = (numero: string, datos: { rollos: string[]; codigoEmpleado: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/cortes/${encodeURIComponent(numero)}/separar`, { metodo: 'POST', cuerpo: datos });
export const soltarRollos = (numero: string, datos: { rollos: string[]; codigoEmpleado: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/cortes/${encodeURIComponent(numero)}/soltar`, { metodo: 'POST', cuerpo: datos });

/**
 * Pasar a cortar un corte sin tela con sus rollos separados ya listos (2026-12-12): cada uno con
 * todas las capas que le caben. `metros` (con punto decimal, "69.3") solo el que estaba sin medir.
 */
export const pasarACortar = (numero: string, rollos: { codigo: string; metros?: string }[]) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/cortes/${encodeURIComponent(numero)}/rollos`, { metodo: 'POST', cuerpo: { rollos } });

/**
 * Desde la tarjeta de un rollo listo (2026-12-15): su largo (`metros` con punto, "69.3", solo si
 * estaba sin medir) y/o el corte sin tela al que va. Con su usuario, sin código.
 */
export const asignarRollo = (codigo: string, datos: { metros?: string; corte?: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/rollos/${encodeURIComponent(codigo)}/asignar`, { metodo: 'POST', cuerpo: datos });

/** Corrige el ancho de un rollo tendido que no está en ninguna orden (2026-12-16): con su usuario y un motivo. */
export const corregirAncho = (codigo: string, datos: { anchoM: string; motivo: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/rollos/${encodeURIComponent(codigo)}/ancho`, { metodo: 'POST', cuerpo: datos });

/** Corrige el largo de un rollo medido, antes de confirmar su despiece (2026-12-18): con su usuario y un motivo. */
export const corregirLargo = (codigo: string, datos: { metros: string; motivo: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/rollos/${encodeURIComponent(codigo)}/largo`, { metodo: 'POST', cuerpo: datos });

/** Un rollo de una orden por cortar, antes de despiezarlo (2026-12-18): vuelve a listo para cortar... */
export const quitarRollo = (numero: string, codigo: string) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/cortes/${encodeURIComponent(numero)}/rollos/${encodeURIComponent(codigo)}/quitar`, { metodo: 'POST', cuerpo: {} });
/** ...o pasa a otro corte de su tela. */
export const moverRollo = (numero: string, codigo: string, corte: string) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/cortes/${encodeURIComponent(numero)}/rollos/${encodeURIComponent(codigo)}/mover`, { metodo: 'POST', cuerpo: { corte } });

/** Las piezas que salieron de un rollo de la orden y por qué faltaron (2026-12-15, solo constancia). */
export const registrarPiezas = (numero: string, codigo: string, datos: { piezas: { clave: string; sacadas: number }[]; motivo: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/cortes/${encodeURIComponent(numero)}/rollos/${encodeURIComponent(codigo)}/piezas`, { metodo: 'POST', cuerpo: datos });

/** La hoja de la orden de corte en PDF, la misma del panel (2026-12-12). */
export const pdfCorte = (numero: string) => pedirArchivo(`${BASE}/cortes/${encodeURIComponent(numero)}/pdf`);
export const nombrePdfCorte = (numero: string) => `orden-corte-${numero}.pdf`;

/** "Devolver rollo": sale de bodega y vuelve al proveedor (motivo y código de empleado de la sesión). */
export const devolverRollos = (lote: string, datos: { rollos: string[]; motivo: string; codigoEmpleado: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/lotes/${encodeURIComponent(lote)}/devolver`, { metodo: 'POST', cuerpo: datos });
