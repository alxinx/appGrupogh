// Estilos de los informes .xlsx (exceljs). Vivían dentro de controller/adminControllers.js;
// salieron acá para que cualquier Excel del proyecto (informes del panel, plantilla del
// portal de proveedores) use la misma paleta y los mismos títulos sin copiarlos.

// Paleta del informe. Son los mismos colores del panel, en el formato ARGB que pide
// OOXML. Se declaran una vez para que la hoja no termine con doce verdes distintos.
export const XLS = {
    tinta:        'FF1E293B',   // slate-800: banner y texto fuerte
    encabezado:   'FF334155',   // slate-700: fila de títulos de la tabla
    marca:        'FFE24C95',   // gh-primaryHover: etiquetas de sección
    apagado:      'FF64748B',   // slate-500: texto secundario (4.76:1 sobre blanco)
    borde:        'FFE2E8F0',   // slate-200
    zebra:        'FFF8FAFC',   // slate-50
    franja:       'FFEEF2F7',   // franja más marcada: una plantilla que alguien llena fila por fila
    campo:        'FFCBD5E1',   // slate-300: borde de una celda para llenar
    blanco:       'FFFFFFFF',
    ingresoFondo: 'FFD1FAE5',   // emerald-100
    ingresoTinta: 'FF065F46',   // emerald-800
    egresoFondo:  'FFFFE4E6',   // rose-100
    egresoTinta:  'FF9F1239',   // rose-800
    negativo:     'FFB91C1C'    // red-700
};

// Fila de títulos de una tabla de informe: fondo slate-700 y letra blanca. `derecha` son
// las columnas (letra o key) que van alineadas a la derecha, las de montos. Estaba copiado
// igual en el informe de movimientos de cajas y bancos y en el de facturas.
export const estiloCabeceraXls = (cabecera, derecha = []) => {
    cabecera.height = 22;
    cabecera.eachCell((celda) => {
        celda.font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.blanco } };
        celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.encabezado } };
        celda.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    });
    derecha.forEach(c => { cabecera.getCell(c).alignment = { vertical: 'middle', horizontal: 'right', indent: 1 }; });
};

// Fila de datos: texto slate-800, borde inferior y cebra en las impares (`indice` es cuántas
// filas de datos van escritas antes de ésta). Copiado igual en tres informes.
export const estiloFilaXls = (fila, indice) => {
    fila.height = 18;
    fila.eachCell({ includeEmpty: true }, (celda) => {
        celda.font = { name: 'Calibri', size: 10, color: { argb: XLS.tinta } };
        celda.alignment = { vertical: 'middle', indent: 1 };
        celda.border = { bottom: { style: 'thin', color: { argb: XLS.borde } } };
        if (indice % 2 === 1) celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.zebra } };
    });
};
