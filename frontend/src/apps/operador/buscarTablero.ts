import type { LoteExtendido, OrdenCorte, Tablero } from './api';
import { reposo, telaColor, type TonoEstado } from './formato';

// Buscador único del portal del operador (2026-12-17): lo que se escriba —R-16, un lote, una
// orden de compra, un corte, una tela o un color— se busca en TODO el tablero y cada resultado
// dice en qué parte del proceso está. Solo lógica pura (sin pantalla): el tablero la usa para
// pintar la lista y para llevar al cortador al lugar donde se trabaja.

export type VistaTablero = 'listo' | 'reposo' | 'por_medir' | 'cortes' | 'por_llegar';

export type Resultado = {
    /** Único en la lista (la clave de React). */
    id: string;
    tipo: 'rollo' | 'lote' | 'corte';
    /** Sección del tablero donde se trabaja y qué elegir en ella (lote|mesa o número de corte). */
    vista: VistaTablero;
    clave: string;
    /** Código R-N cuando el resultado es un rollo. */
    rollo?: string;
    titulo: string;
    sub: string;
    /** En qué parte del proceso está: lo que dice la píldora de la fila. */
    etapa: string;
    tono: TonoEstado;
    icono: string;
    hex: string | null;
    /** El código escrito es exactamente este rollo: Enter lo abre sin elegir. */
    exacto?: boolean;
};

const ETAPAS: Record<VistaTablero, { texto: string; tono: TonoEstado; icono: string }> = {
    por_llegar: { texto: 'Por llegar', tono: 'camino', icono: 'fi-rr-truck-side' },
    por_medir: { texto: 'Por medir', tono: 'neutro', icono: 'fi-rr-ruler-combined' },
    reposo: { texto: 'En reposo', tono: 'reposo', icono: 'fi-rr-hourglass-end' },
    listo: { texto: 'Listo para cortar', tono: 'listo', icono: 'fi-rr-scissors' },
    cortes: { texto: 'En orden de corte', tono: 'listo', icono: 'fi-rr-document' }
};

export const claveMesa = (l: LoteExtendido) => `${l.lote}|${l.mesa ?? ''}`;
export const enReposo = (l: LoteExtendido, reloj: number) => l.rollos.some(x => !reposo(x.tendidoEn, x.listoDesde, reloj).listo);
const listosDe = (l: LoteExtendido, reloj: number) => l.rollos.filter(x => reposo(x.tendidoEn, x.listoDesde, reloj).listo).length;

export const normalizarConsulta = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * El código de rollo que parece haber escrito (o escaneado): "R-16", "r16", "16" o la etiqueta
 * completa "T-12R-16" dan "r-16". null si no se parece a un código.
 */
export const codigoRolloEscrito = (q: string): string | null => {
    const m = /^r?-?(\d+)$/.exec(q.replace(/^t-\d+(?=r-?\d+$)/, ''));
    return m ? `r-${m[1]}` : null;
};

type Lote = { lote: string; orden: string | null; tela: string; color: string | null; proveedor: string | null; mesa?: string | null };
const coincideLote = (l: Lote, q: string) => [l.lote, l.orden, l.tela, l.color, l.proveedor, l.mesa].some(v => v?.toLowerCase().includes(q));
/** Un corte coincide por su número, tela, referencias o el lote y color de sus rollos (el código del rollo lo cubre el resultado de rollo). */
const coincideCorte = (c: OrdenCorte, q: string) =>
    [c.numero, c.tela, ...c.referencias.map(r => r.estilo), ...c.rollos.flatMap(r => [r.lote, r.color])].some(v => v?.toLowerCase().includes(q));

const numeroDe = (codigo: string) => Number(codigo.replace(/\D/g, '')) || 0;
const MAX_ROLLOS = 12;

export function buscarEnTablero(datos: Tablero, consulta: string, reloj: number): Resultado[] {
    const q = normalizarConsulta(consulta);
    if (!q) return [];
    const etapa = (v: VistaTablero) => ETAPAS[v];

    // ── Rollos ──────────────────────────────────────────────────────────────────────────────
    // Un rollo vive en un solo lugar: lo último que le pasó manda (llega → mide → reposa → listo
    // → orden de corte), así que cada etapa pisa a la anterior.
    const n = codigoRolloEscrito(q);
    const rollos = new Map<string, Resultado>();
    const ponerRollo = (codigo: string, r: Omit<Resultado, 'id' | 'tipo' | 'rollo' | 'exacto'>) => {
        const c = codigo.toLowerCase();
        if (!n || !c.startsWith(n)) return;
        rollos.set(c, { ...r, id: `rollo|${c}`, tipo: 'rollo', rollo: codigo, exacto: c === n });
    };
    for (const l of datos.porLlegar) for (const r of l.rollos) {
        ponerRollo(r.codigo, { vista: 'por_llegar', clave: l.lote, titulo: r.codigo, sub: `${telaColor(l)} · ${l.lote}`, etapa: etapa('por_llegar').texto, tono: 'camino', icono: etapa('por_llegar').icono, hex: l.colorHex });
    }
    for (const l of datos.pendientes) for (const r of l.rollos) {
        ponerRollo(r.codigo, { vista: 'por_medir', clave: l.lote, titulo: r.codigo, sub: `${telaColor(l)} · ${l.lote}`, etapa: etapa('por_medir').texto, tono: 'neutro', icono: etapa('por_medir').icono, hex: l.colorHex });
    }
    for (const l of datos.extendidos) for (const x of l.rollos) {
        const listo = reposo(x.tendidoEn, x.listoDesde, reloj).listo;
        const vista: VistaTablero = x.enCorte ? 'cortes' : listo ? 'listo' : 'reposo';
        const e = etapa(vista);
        const texto = x.enCorte ? `En ${x.enCorte}` : x.separadoPara ? `${e.texto} · para ${x.separadoPara}` : e.texto;
        ponerRollo(x.codigo, { vista, clave: x.enCorte ?? claveMesa(l), titulo: x.codigo, sub: `${telaColor(l)} · ${l.lote}`, etapa: texto, tono: e.tono, icono: e.icono, hex: l.colorHex });
    }
    for (const c of datos.cortes) for (const r of c.rollos) {
        const cortada = c.estado === 'cortada';
        ponerRollo(r.codigo, { vista: 'cortes', clave: c.numero, titulo: r.codigo, sub: `${c.tela}${r.color ? ` · ${r.color}` : ''} · ${r.lote}`,
            etapa: cortada ? `Cortado en ${c.numero}` : `En ${c.numero}`, tono: cortada ? 'neutro' : 'listo', icono: etapa('cortes').icono, hex: r.colorHex });
    }
    // Exacto primero, después por número: al escribir "R-1" salen R-1, R-10, R-11…
    const deRollos = [...rollos.values()].sort((a, b) => Number(!!b.exacto) - Number(!!a.exacto) || numeroDe(a.rollo!) - numeroDe(b.rollo!)).slice(0, MAX_ROLLOS);

    // ── Lotes (por número de lote, orden de compra, tela, color, proveedor o mesa) ──────────
    const deLotes: Resultado[] = [];
    const ponerLote = (vista: VistaTablero, clave: string, l: Lote & { colorHex: string | null }, detalle: string) => {
        if (!coincideLote(l, q)) return;
        const e = etapa(vista);
        deLotes.push({ id: `lote|${vista}|${clave}`, tipo: 'lote', vista, clave, titulo: telaColor(l),
            sub: `${l.lote}${l.orden ? ` · ${l.orden}` : ''}${detalle}`, etapa: e.texto, tono: e.tono, icono: e.icono, hex: l.colorHex });
    };
    for (const l of datos.porLlegar) ponerLote('por_llegar', l.lote, l, '');
    for (const l of datos.pendientes) ponerLote('por_medir', l.lote, l, '');
    for (const l of datos.extendidos) {
        if (enReposo(l, reloj)) ponerLote('reposo', claveMesa(l), l, l.mesa ? ` · ${l.mesa}` : '');
        if (listosDe(l, reloj) > 0) ponerLote('listo', claveMesa(l), l, l.mesa ? ` · ${l.mesa}` : '');
    }

    // ── Órdenes de corte ────────────────────────────────────────────────────────────────────
    const deCortes: Resultado[] = datos.cortes.filter(c => coincideCorte(c, q)).map(c => ({
        id: `corte|${c.numero}`, tipo: 'corte', vista: 'cortes', clave: c.numero, titulo: c.numero,
        sub: `${c.tela} · ${c.rollos.length ? `${c.rollos.length} ${c.rollos.length === 1 ? 'rollo' : 'rollos'}` : 'sin tela'}`,
        etapa: c.estado === 'cortada' ? 'Cortada' : c.sinTela ? 'Por cortar · sin tela' : 'Por cortar',
        tono: c.estado === 'cortada' ? 'neutro' : 'listo', icono: 'fi-rr-document', hex: c.rollos[0]?.colorHex ?? null
    }));

    return [...deRollos, ...deLotes, ...deCortes];
}
