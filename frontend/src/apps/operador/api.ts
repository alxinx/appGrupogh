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
export type RolloExtendido = { codigo: string; anchoM: number | null; kg: number | null; metros: number | null; tendidoEn: string | null; listoDesde: string | null };
export type LoteExtendido = BaseLote & {
    mesa: string | null; tendidoEn: string | null; listoDesde: string | null; reposoHoras: number;
    rollos: RolloExtendido[]; kg: number; metros: number; anchoMinM: number | null; anchoMaxM: number | null; responsable: string | null;
};
export type Tablero = { ahora: string; pendientes: LotePendiente[]; extendidos: LoteExtendido[] };

export const consultarTablero = () => pedir<Tablero>(`${BASE}/tablero`);

/** Canal en vivo del panel (SSE): avisa que el tablero cambió. */
export const URL_EVENTOS = `${BASE}/eventos`;

// Solo el ancho de cada rollo (2026-12-02); el servidor también acepta mesa y metros, opcionales.
export type DatosTender = { reposoHoras: number; rollos: { codigo: string; anchoM: string }[] };
export const tenderLote = (lote: string, datos: DatosTender) =>
    pedir<{ ok: true; mensaje: string }>(`${BASE}/lotes/${encodeURIComponent(lote)}/tender`, { metodo: 'POST', cuerpo: datos });
