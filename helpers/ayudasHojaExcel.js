// Piezas de las hojas .xlsx del panel (formato de pesos, tandas, ayudas de hoja) para los exports de productos, movimientos y facturas.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { XLS } from './estilosXls.js';

// ─── INFORME DE MOVIMIENTOS EN EXCEL ─────────────────────────────────────────

// `#,##0` usa los separadores del Excel de quien abre el archivo, así que en un equipo
// configurado en Colombia sale $2.400.000 sin que haya que forzar el punto.
const FORMATO_PESOS = '"$"#,##0;[Red]-"$"#,##0';

// Cuántos movimientos se traen por vuelta al armar el archivo. El informe no se carga
// entero en memoria: se pide una tanda, se escribe al stream y se descarta (CLAUDE.md §11).
const TANDA_EXPORT = 500;

// Ayudas de maquetado que comparten los dos informes: la banda a todo el ancho y la
// franja de casillas etiqueta/valor. Viven acá y no dentro de cada export para que los
// dos archivos se vean como el mismo documento y no como dos hojas parecidas.
//
// `anchoTotal` es cuántas columnas ocupa la hoja: la banda las abarca todas y las
// casillas se reparten ese ancho, así el bloque de cabecera cuadra con la tabla tenga
// 8 columnas o 9.
const crearAyudasHoja = (ws, anchoTotal) => {
    // Fila combinada a lo ancho de la tabla, con un solo valor y un estilo.
    const banda = (valor, estilo, alto) => {
        const fila = ws.addRow([valor]);
        ws.mergeCells(fila.number, 1, fila.number, anchoTotal);   // el merge va antes del commit
        Object.assign(fila.getCell(1), estilo);
        if (alto) fila.height = alto;
        fila.commit();
        return fila;
    };

    // Una fila de etiquetas y otra de valores, cada casilla ocupando su tajada del ancho.
    // El reparto es entero y el sobrante va a la última, para que ninguna quede corrida.
    const casillas = (pares) => {
        const base   = Math.floor(anchoTotal / pares.length);
        const tramos = pares.map((_, i) => (i === pares.length - 1 ? anchoTotal - base * (pares.length - 1) : base));
        const desde  = tramos.map((_, i) => tramos.slice(0, i).reduce((a, b) => a + b, 1));

        const pintar = (fila, leer) => {
            pares.forEach((p, i) => {
                const c = fila.getCell(desde[i]);
                leer(c, p);
                c.alignment = { vertical: 'middle' };
                ws.mergeCells(fila.number, desde[i], fila.number, desde[i] + tramos[i] - 1);
            });
        };

        const filaEt = ws.addRow([]);
        pintar(filaEt, (c, p) => {
            c.value = p.etiqueta;
            c.font  = { name: 'Calibri', size: 8, bold: true, color: { argb: XLS.marca } };
        });
        filaEt.height = 16;
        filaEt.commit();

        const filaVal = ws.addRow([]);
        pintar(filaVal, (c, p) => {
            c.value = p.valor;
            c.font  = { name: 'Calibri', size: 11, bold: true, color: { argb: p.color || XLS.tinta } };
            if (p.formato) c.numFmt = p.formato;
        });
        filaVal.height = 20;
        filaVal.commit();
    };

    return { banda, casillas };
};

export {
    FORMATO_PESOS,
    TANDA_EXPORT,
    crearAyudasHoja
};
