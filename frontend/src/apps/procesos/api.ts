import { pedir } from '../../compartido/api';

// Lo que manda GET /admin/procesos/api/cortadas (helpers/prendasCortadas.js).

export type Talla = { talla: string; prendas: number };
export type PiezaLote = { nombre: string; talla: string; cantidad: number };
export type Lote = { lote: string; rollos: string[]; capas: number; prendas: number; tallas: Talla[]; piezas: PiezaLote[]; anotados: number; anotadoPor: string[] };
export type ColorCorte = { color: string; hex: string | null; prendas: number; lotes: Lote[] };
export type Corte = {
    idOrdenCorte: string; numero: string; tela: string; telaCodigo: string; fechaRequerida: string | null;
    cortadaEn: string | null;
    /** La orden ya se registró como cortada en el panel (sale la tela del inventario y nace la orden de producción). */
    registrado: boolean; creadaEn: string; faltanPiezas: boolean; prendas: number; colores: ColorCorte[];
};
/** El avance de una tela de la prenda: juegos ya cortados y los que se están cortando. */
export type AvanceTela = { nombre: string; cortadas: number; enCorte: number };
export type Referencia = {
    clave: string; idFicha: string | null; nombre: string; estilo: string; imagen: string | null; prendas: number;
    /** Una prenda de varias telas en "En corte" se cuenta en juegos: todavía no son prendas. */
    unidad: 'prendas' | 'juegos';
    variasTelas: boolean;
    /** La ficha nació de un corte y no se sabe si lleva otra tela: no da órdenes de confección. */
    telasSinConfirmar: boolean;
    porTela: AvanceTela[];
    telas: string[]; colores: { color: string; hex: string | null; prendas: number }[];
    desde: string | null; cortes: Corte[];
};
export type Tablero = { enCorte: Referencia[]; cortadas: Referencia[] };

export const pedirTablero = () => pedir<Tablero & { ok: true }>('/admin/procesos/api/cortadas');

export const confirmarTelas = (idFicha: string) =>
    pedir<{ ok: true; mensaje: string }>(`/admin/procesos/api/fichas/${encodeURIComponent(idFicha)}/confirmar-telas`, { metodo: 'POST' });

/** "prenda"/"prendas" o "juego"/"juegos" según cómo se cuente la referencia. */
export const unidadDe = (r: Pick<Referencia, 'unidad'>, n: number) =>
    r.unidad === 'juegos' ? (n === 1 ? 'juego' : 'juegos') : (n === 1 ? 'prenda' : 'prendas');

/** GET …/fichas/:idFicha/pase — lo que pasaría a confección (helpers/bancoPiezas.js). */
export type VistaPase = {
    referencia: string;
    /** Por qué no puede pasar todavía, o null. */
    motivo: string | null;
    prendas: number;
    porColor: { color: string; hex: string | null; talla: string; cantidad: number }[];
    alBanco: { color: string; hex: string | null; tela: string; pieza: string; talla: string; cantidad: number }[];
    cortes: string[];
    desdeBanco: boolean;
};
export const pedirPase = (idFicha: string) =>
    pedir<VistaPase & { ok: true }>(`/admin/procesos/api/fichas/${encodeURIComponent(idFicha)}/pase`);
export const pasarAConfeccion = (idFicha: string) =>
    pedir<{ ok: true; mensaje: string; orden: { numero: string; url: string } }>(`/admin/procesos/api/fichas/${encodeURIComponent(idFicha)}/pase`, { metodo: 'POST' });
