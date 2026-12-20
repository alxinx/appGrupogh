import { pedir } from '../../compartido/api';

// Lo que manda GET /admin/procesos/api/cortadas (helpers/prendasCortadas.js).

export type Talla = { talla: string; prendas: number };
export type PiezaLote = { nombre: string; talla: string; cantidad: number };
export type Lote = { lote: string; rollos: string[]; capas: number; prendas: number; tallas: Talla[]; piezas: PiezaLote[]; anotados: number; anotadoPor: string[] };
export type ColorCorte = { color: string; hex: string | null; prendas: number; lotes: Lote[] };
export type Corte = {
    idOrdenCorte: string; numero: string; tela: string; fechaRequerida: string | null;
    cortadaEn: string | null;
    /** La orden ya se registró como cortada en el panel (sale la tela del inventario y nace la orden de producción). */
    registrado: boolean; creadaEn: string; faltanPiezas: boolean; prendas: number; colores: ColorCorte[];
};
export type Referencia = {
    clave: string; nombre: string; estilo: string; imagen: string | null; prendas: number;
    telas: string[]; colores: { color: string; hex: string | null; prendas: number }[];
    desde: string | null; cortes: Corte[];
};
export type Tablero = { enCorte: Referencia[]; cortadas: Referencia[] };

export const pedirTablero = () => pedir<Tablero & { ok: true }>('/admin/procesos/api/cortadas');
