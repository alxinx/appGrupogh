import { QueryTypes } from 'sequelize';
import db from '../config/bd.js';
import { prendasPorCapa } from './trazo.js';
import { etiquetaTalla, ordenTalla } from './ordenesProduccion.js';
import { normalizarCodigoDxf } from './trazo.js';
import { telasDeReceta, completasPorTelas } from './fichasDeCorte.js';

// Tablero de lo cortado (admin/procesos, app de React frontend/src/apps/procesos; decidido con
// el dueño el 2026-12-19, wiki "Proceso de confección", sección "Después del corte"):
//   - "En corte": lo de los rollos que todavía no se cortaron.
//   - "Cortadas": lo de los rollos ya cortados. Un rollo está cortado cuando el cortador
//     guarda sus piezas en el portal ("Guardar piezas", piezasRegistradasEn = desde cuándo),
//     o cuando la orden se registra como cortada en el panel (cortadaEn). Decidido con el
//     dueño el 2026-12-19: pasa a "Cortadas" al guardar las piezas, sin esperar a que se
//     registre el corte (eso descuenta la tela y crea la orden de producción, aparte).
//   Por eso una misma orden puede estar en las dos columnas: los rollos cortados en una y
//   los que faltan en la otra.
// Cada referencia (su ficha; sin ficha, su Style Name) es una tarjeta con sus prendas por
// orden de corte → color → lote → talla. El lote es la unidad de trazabilidad: un paquete
// nunca mezcla dos lotes (CLAUDE.md §6.2).
//
// Cuántas prendas: las completas que dan las piezas, con la receta de la referencia
// (`prendasPorCapa` de helpers/trazo.js, la misma cuenta del trazo). De un rollo con su
// despiece anotado por el cortador se toman las piezas que salieron; de uno sin anotar, las
// del trazo (colocadas × capas). Un lote sin ninguna anotación da lo mismo que la orden de
// confección (prendas por capa × capas).
//
// Consultas fijas, sin importar cuántos cortes haya (CLAUDE.md §7).

const n = (v) => Number(v) || 0;
const iso = (f) => (f ? new Date(f).toISOString() : null);
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v) || {};
const agrupar = (filas, clave) => filas.reduce((m, f) => m.set(clave(f), [...(m.get(clave(f)) || []), f]), new Map());
const sumar = (lista, campo = 'prendas') => lista.reduce((s, x) => s + x[campo], 0);
const porTallaEnLista = (porTalla) => Object.entries(porTalla)
    .filter(([, x]) => x > 0)
    .sort(([a], [b]) => ordenTalla(a) - ordenTalla(b))
    .map(([talla, prendas]) => ({ talla: etiquetaTalla(talla), prendas }));

/**
 * Prendas completas por talla de una referencia en un lote. Puro.
 * @param ref     { prendasPorCapa, faltanPiezas, piezas: [{ idPieza, nombre, talla, colocadas, porPrenda }] }
 * @param rollos  los rollos del lote: [{ capas, sacadas: Map idPieza → sacadas | null }]
 */
export function prendasDeLote(ref, rollos) {
    // La prenda lleva piezas que este trazo no trae: no salen prendas, solo piezas sueltas.
    if (ref.faltanPiezas) return {};
    const anotados = rollos.filter(r => r.sacadas);
    if (!anotados.length) {
        const capas = rollos.reduce((s, r) => s + r.capas, 0);
        return Object.fromEntries(Object.entries(ref.prendasPorCapa).map(([t, x]) => [t, n(x) * capas]));
    }
    const colocadas = ref.piezas.map(p => ({
        nombre: p.nombre, talla: p.talla,
        colocadas: rollos.reduce((s, r) => s + (r.sacadas ? (r.sacadas.get(p.idPieza) ?? 0) : p.colocadas * r.capas), 0)
    }));
    return prendasPorCapa(colocadas, ref.piezas.map(p => ({ nombre: p.nombre, talla: p.talla, porPrenda: p.porPrenda }))).porTalla;
}

/**
 * Piezas de una referencia en un lote, por nombre y talla. Puro. De un rollo con su despiece
 * anotado, las que salieron; de uno sin anotar, las del trazo (colocadas × capas).
 * @returns [{ nombre, talla, cantidad }] en el orden de la receta
 */
export function piezasDeLote(ref, rollos) {
    const total = new Map();
    for (const p of ref.piezas) {
        const cantidad = rollos.reduce((s, r) => s + (r.sacadas ? (r.sacadas.get(p.idPieza) ?? 0) : p.colocadas * r.capas), 0);
        const clave = `${p.nombre}|${p.talla}`;
        const previa = total.get(clave);
        total.set(clave, { nombre: p.nombre, talla: p.talla, cantidad: (previa?.cantidad || 0) + cantidad });
    }
    return [...total.values()].filter(p => p.cantidad > 0);
}

/** Un rollo de una orden de corte ya está cortado: se guardaron sus piezas o se registró la orden. Puro. */
export const rolloCortado = (rollo, corte) => corte.estado === 'cortada' || Boolean(rollo.piezasRegistradasEn);

/** El tablero: { enCorte: [referencia], cortadas: [referencia] }. */
// Un solo orden de colores para la tarjeta y la ventana: más prendas primero, y el nombre para desempatar.
const porPrendas = (a, b) => b.prendas - a.prendas || String(a.color).localeCompare(String(b.color), 'es');

export async function tableroPrendasCortadas() {
    const cortes = await db.query(`
        SELECT c.idOrdenCorte, c.numeroCorte, c.estado, c.fechaRequerida, c.cortadaEn, c.createdAt, m.nombre tela, m.codigoMaterial telaCodigo
        FROM ORDENES_CORTE c JOIN MATERIAL m ON m.idMaterial = c.idMaterial
        WHERE c.deletedAt IS NULL AND c.estado IN ('borrador', 'cortada')
          AND EXISTS (SELECT 1 FROM ORDENES_CORTE_ROLLOS r WHERE r.idOrdenCorte = c.idOrdenCorte)`,
    { type: QueryTypes.SELECT });
    if (!cortes.length) return { enCorte: [], cortadas: [] };

    const ids = cortes.map(c => c.idOrdenCorte);
    const [refs, piezas, rollos, sacadas] = await Promise.all([
        db.query(`SELECT r.idReferencia, r.idOrdenCorte, r.estilo, r.idFicha, r.prendasPorCapa, r.faltanPiezas, f.referencia nombreFicha
                  FROM ORDENES_CORTE_REFERENCIAS r LEFT JOIN FICHAS_CONFECCION f ON f.idFicha = r.idFicha
                  WHERE r.idOrdenCorte IN (:ids) AND (r.piezasSueltas IS NULL OR r.piezasSueltas <> 'excluir')
                    AND r.idOrdenProduccionPase IS NULL   -- lo que ya pasó a confección sale del tablero
                  ORDER BY r.orden`, { replacements: { ids }, type: QueryTypes.SELECT }),
        db.query(`SELECT p.idDetalle idPieza, p.idReferencia, p.nombrePieza nombre, p.talla, p.colocadas, p.porPrenda
                  FROM ORDENES_CORTE_PIEZAS p JOIN ORDENES_CORTE_REFERENCIAS r ON r.idReferencia = p.idReferencia
                  WHERE r.idOrdenCorte IN (:ids)`, { replacements: { ids }, type: QueryTypes.SELECT }),
        db.query(`SELECT oc.idDetalle, oc.idOrdenCorte, oc.capas, oc.piezasRegistradasEn, oc.piezasRegistradasPor,
                         r.codigoRollo codigo, COALESCE(r.lote, r.codigoRollo) lote, a.idAtributo idColor, a.valor color, a.codigo1 hex
                  FROM ORDENES_CORTE_ROLLOS oc
                  JOIN INSUMOS_ROLLOS r ON r.idRollo = oc.idRollo
                  LEFT JOIN ATRIBUTOS a ON a.idAtributo = oc.idAtributoColor
                  WHERE oc.idOrdenCorte IN (:ids) ORDER BY oc.idDetalle`, { replacements: { ids }, type: QueryTypes.SELECT }),
        db.query(`SELECT x.idOrdenCorteRollo, x.idPieza, x.sacadas
                  FROM ORDENES_CORTE_ROLLOS_PIEZAS x JOIN ORDENES_CORTE_ROLLOS oc ON oc.idDetalle = x.idOrdenCorteRollo
                  WHERE oc.idOrdenCorte IN (:ids)`, { replacements: { ids }, type: QueryTypes.SELECT })
    ]);

    // Las telas de cada ficha (las de su receta) y si ya se confirmaron (helpers/fichasDeCorte.js).
    const idsFicha = [...new Set(refs.map(r => r.idFicha).filter(Boolean))];
    const telasFichas = idsFicha.length ? await db.query(`
        SELECT f.idFicha, f.telasConfirmadas, p.codigoMaterial
        FROM FICHAS_CONFECCION f LEFT JOIN FICHAS_CONFECCION_DXF_PIEZAS p ON p.idArchivoDxf = f.idDxf
        WHERE f.idFicha IN (:idsFicha)`, { replacements: { idsFicha }, type: QueryTypes.SELECT }) : [];
    const fichaInfo = new Map();
    for (const [idFicha, filas] of agrupar(telasFichas, f => f.idFicha)) {
        fichaInfo.set(idFicha, { telas: telasDeReceta(filas), confirmadas: Boolean(Number(filas[0].telasConfirmadas)) });
    }
    const codigos = [...new Set([...fichaInfo.values()].flatMap(f => f.telas))];
    const nombreTela = new Map(codigos.length ? (await db.query('SELECT codigoMaterial, nombre FROM MATERIAL WHERE codigoMaterial IN (:codigos)',
        { replacements: { codigos }, type: QueryTypes.SELECT })).map(m => [normalizarCodigoDxf(m.codigoMaterial) || m.codigoMaterial, m.nombre]) : []);

    const piezasDe = agrupar(piezas, p => p.idReferencia);
    const sacadasDe = sacadas.reduce((m, x) => m.set(x.idOrdenCorteRollo, (m.get(x.idOrdenCorteRollo) || new Map()).set(x.idPieza, n(x.sacadas))), new Map());
    const rollosDe = agrupar(rollos, r => r.idOrdenCorte);
    const corteDe = new Map(cortes.map(c => [c.idOrdenCorte, c]));

    // Tarjetas por columna; una referencia puede estar en las dos (un corte por cortar y otro cortado).
    const columnas = { borrador: new Map(), cortada: new Map() };
    for (const r of refs) {
        const corte = corteDe.get(r.idOrdenCorte);
        const ref = {
            prendasPorCapa: json(r.prendasPorCapa), faltanPiezas: !!r.faltanPiezas,
            piezas: (piezasDe.get(r.idReferencia) || []).map(p => ({ ...p, colocadas: n(p.colocadas), porPrenda: Math.max(1, n(p.porPrenda)) }))
        };
        // Color → lote → rollos, en el orden en que se eligieron.
        const coloresDe = (lista) => {
            const colores = new Map();
            for (const ro of lista) {
                const color = colores.get(ro.idColor) || colores.set(ro.idColor, { color: ro.color || 'Sin color', hex: ro.hex || null, lotes: new Map() }).get(ro.idColor);
                const lote = color.lotes.get(ro.lote) || color.lotes.set(ro.lote, { lote: ro.lote, rollos: [] }).get(ro.lote);
                lote.rollos.push(ro);
            }
            return [...colores.values()].map(c => {
                const lotes = [...c.lotes.values()].map(l => {
                    const delLote = l.rollos.map(ro => ({ capas: n(ro.capas), sacadas: ro.piezasRegistradasEn ? (sacadasDe.get(ro.idDetalle) || new Map()) : null }));
                    const porTalla = prendasDeLote(ref, delLote);
                    const anotados = l.rollos.filter(ro => ro.piezasRegistradasEn);
                    const tallas = porTallaEnLista(porTalla);
                    return {
                        lote: l.lote,
                        rollos: l.rollos.map(ro => ro.codigo),
                        capas: l.rollos.reduce((s, ro) => s + n(ro.capas), 0),
                        prendas: sumar(tallas), tallas,
                        piezas: piezasDeLote(ref, delLote).map(p => ({ ...p, talla: etiquetaTalla(p.talla) })),
                        // Cuántos rollos del lote tienen su despiece anotado por el cortador.
                        anotados: anotados.length,
                        anotadoPor: [...new Set(anotados.map(ro => ro.piezasRegistradasPor).filter(Boolean))]
                    };
                });
                return { color: c.color, hex: c.hex, prendas: sumar(lotes), lotes };
            }).sort(porPrendas);
        };
        const delCorte = rollosDe.get(r.idOrdenCorte) || [];
        const grupos = [
            { columna: 'borrador', rollos: delCorte.filter(ro => !rolloCortado(ro, corte)) },
            { columna: 'cortada', rollos: delCorte.filter(ro => rolloCortado(ro, corte)) }
        ];
        for (const { columna, rollos: lista } of grupos) {
            if (!lista.length) continue;
            const coloresListos = coloresDe(lista);
            // Desde cuándo está cortado: el último rollo que guardó sus piezas, o el registro.
            const guardados = lista.map(ro => iso(ro.piezasRegistradasEn)).filter(Boolean).sort();
            const cortadaEn = columna === 'cortada' ? (iso(corte.cortadaEn) || guardados.at(-1) || null) : null;
            const clave = r.idFicha || `estilo:${r.estilo}`;
            const tarjetas = columnas[columna];
            const tarjeta = tarjetas.get(clave) || tarjetas.set(clave, {
                clave, idFicha: r.idFicha || null, nombre: r.nombreFicha || r.estilo, estilo: r.estilo,
                imagen: r.idFicha ? `/admin/procesos/fichas-confeccion/${r.idFicha}/imagen` : null,
                cortes: []
            }).get(clave);
            tarjeta.cortes.push({
                idOrdenCorte: corte.idOrdenCorte, numero: corte.numeroCorte, tela: corte.tela,
                telaCodigo: normalizarCodigoDxf(corte.telaCodigo) || corte.telaCodigo,
                fechaRequerida: corte.fechaRequerida ? String(corte.fechaRequerida).slice(0, 10) : null,
                cortadaEn, creadaEn: iso(corte.createdAt),
                // Cortado en el portal pero la orden todavía sin registrar en el panel: la tela no
                // ha salido del inventario ni existe la orden de producción.
                registrado: corte.estado === 'cortada',
                faltanPiezas: ref.faltanPiezas,
                prendas: sumar(coloresListos), colores: coloresListos
            });
        }
    }

    // Juegos de una tarjeta por tela → "color|hex|talla" (lo que cada tela dio, por color y talla).
    const juegosPorTela = (t) => {
        const juegos = new Map();
        for (const c of t?.cortes || []) {
            const deTela = juegos.get(c.telaCodigo) || juegos.set(c.telaCodigo, new Map()).get(c.telaCodigo);
            for (const co of c.colores) for (const l of co.lotes) for (const x of l.tallas) {
                const k = `${co.color}|${co.hex}|${x.talla}`;
                deTela.set(k, (deTela.get(k) || 0) + x.prendas);
            }
        }
        return juegos;
    };
    const sumaJuegos = (juegos, tela) => [...(juegos.get(tela)?.values() || [])].reduce((s, n) => s + n, 0);

    const presentar = (tarjetas, estado) => [...tarjetas.values()].map(t => {
        // Colores de todos sus cortes, juntos por nombre, del que más prendas tiene al que menos.
        const colores = new Map();
        for (const c of t.cortes.flatMap(x => x.colores)) {
            const k = `${c.color}|${c.hex}`;
            colores.set(k, { color: c.color, hex: c.hex, prendas: (colores.get(k)?.prendas || 0) + c.prendas });
        }
        // Una prenda de varias telas: cada corte da juegos de su tela. En "Cortadas" la cifra son
        // las prendas completas (la menor cuenta entre las telas, por color y talla); en "En
        // corte", los juegos que se están cortando. Con su avance por tela (2026-12-19).
        const info = t.idFicha ? fichaInfo.get(t.idFicha) : null;
        const variasTelas = (info?.telas.length || 0) > 1;
        let prendasTarjeta = sumar(t.cortes);
        if (variasTelas && estado === 'cortada') {
            colores.clear();
            prendasTarjeta = 0;
            for (const [k, n] of completasPorTelas(juegosPorTela(t), info.telas)) {
                const [color, hex] = k.split('|');
                const kc = `${color}|${hex}`;
                colores.set(kc, { color, hex: hex === 'null' ? null : hex, prendas: (colores.get(kc)?.prendas || 0) + n });
                prendasTarjeta += n;
            }
        }
        const cortadasDe = juegosPorTela(columnas.cortada.get(t.clave));
        const enCorteDe = juegosPorTela(columnas.borrador.get(t.clave));
        const porTela = info && (variasTelas || !info.confirmadas)
            ? info.telas.map(codigo => ({ nombre: nombreTela.get(codigo) || codigo, cortadas: sumaJuegos(cortadasDe, codigo), enCorte: sumaJuegos(enCorteDe, codigo) }))
            : [];
        const fechas = t.cortes.map(c => (estado === 'cortada' ? c.cortadaEn : c.creadaEn)).filter(Boolean).sort();
        return {
            ...t,
            prendas: prendasTarjeta,
            unidad: variasTelas && estado !== 'cortada' ? 'juegos' : 'prendas',
            variasTelas,
            telasSinConfirmar: info ? !info.confirmadas : false,
            porTela,
            telas: [...new Set(t.cortes.map(c => c.tela))],
            colores: [...colores.values()].sort(porPrendas),
            // Cortadas: la más vieja (lo que lleva más tiempo esperando); en corte: la más nueva.
            desde: estado === 'cortada' ? (fechas[0] || null) : (fechas.at(-1) || null),
            cortes: t.cortes.sort((a, b) => String(b.cortadaEn || b.creadaEn).localeCompare(String(a.cortadaEn || a.creadaEn)))
        };
    });
    // Cortadas: lo que más lleva esperando arriba. En corte: lo que se pidió primero arriba.
    const enCorte = presentar(columnas.borrador, 'borrador')
        .sort((a, b) => String(a.cortes.map(c => c.fechaRequerida).sort()[0]).localeCompare(String(b.cortes.map(c => c.fechaRequerida).sort()[0])));
    // Las cortadas, de la más reciente a la más vieja: lo nuevo arriba mientras no exista la
    // recepción de piezas que las saque de la lista.
    const cortadas = presentar(columnas.cortada, 'cortada').sort((a, b) => String(b.desde).localeCompare(String(a.desde)));
    return { enCorte, cortadas };
}
