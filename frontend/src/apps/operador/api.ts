import { pedir } from '../../compartido/api';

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
    referencias: { estilo: string; prendas: number; tallas: { talla: string; prendas: number }[] }[];
    rollos: { codigo: string; lote: string; color: string | null; colorHex: string | null; anchoM: number | null; capas: number; metros: number; estado: string; listo: boolean }[];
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

/** "Devolver rollo": sale de bodega y vuelve al proveedor (motivo y código de empleado de la sesión). */
export const devolverRollos = (lote: string, datos: { rollos: string[]; motivo: string; codigoEmpleado: string }) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/lotes/${encodeURIComponent(lote)}/devolver`, { metodo: 'POST', cuerpo: datos });
