import ExcelJS from 'exceljs';

// Planilla de códigos (.xlsx): la de "Exportar códigos" del listado de inventario
// (imprimirEtiquetaSKU), una sola copia para todo lo que exporta códigos de barras en vez de
// imprimirlos: productos, paquetes de una dosificación y rollos de tela. Hoja CODIGOS, una
// fila de títulos en negrita y sus columnas (dos; los rollos suman la fecha); los valores van como texto ('@') para que Excel
// no se coma los ceros a la izquierda de un código de solo dígitos.
//
// En streaming directo sobre la respuesta, nunca el archivo entero en memoria (CLAUDE.md §11).
// `columnas`: [{ titulo, ancho }, …]; `filas`: [[a, b, …], …] en el mismo orden.
export async function enviarExcelCodigos(res, { nombreArchivo, columnas, filas }) {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);

    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
    wb.creator = 'Grupo GH';
    wb.created = new Date();

    const ws = wb.addWorksheet('CODIGOS');
    ws.columns = columnas.map((c, i) => ({ key: `c${i}`, width: c.ancho }));

    const encabezado = ws.addRow(columnas.map(c => c.titulo));
    encabezado.font = { bold: true };
    encabezado.commit();

    for (const valores of filas) {
        const fila = ws.addRow(valores);
        valores.forEach((_, i) => {
            fila.getCell(i + 1).numFmt = '@';
            fila.getCell(i + 1).alignment = { horizontal: 'left' };
        });
        fila.commit();
    }

    await ws.commit();
    await wb.commit();
}
