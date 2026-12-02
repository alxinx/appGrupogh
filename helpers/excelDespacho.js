import ExcelJS from 'exceljs';
import { LIMITES_DESPACHO, validarRollosDeclarados, rollosPedidos } from './despachosProveedor.js';
import { estiloCabeceraXls, XLS } from './estilosXls.js';
import { errorPublico } from './helpers.js';
import { numeroONull } from './formatMoney.js';

// Excel del portal de proveedores (entrega 2, CLAUDE.md §6.3): la plantilla que descarga el
// proveedor y la lectura del archivo que sube. Se lee SIEMPRE acá, en el servidor: el
// navegador solo manda el archivo. Leer no guarda nada; devuelve una vista previa y los
// rollos válidos, que el proveedor agrega a su borrador (y ese guardado vuelve a validarlos).
//
// Acepta la plantilla y también el Excel propio del proveedor si trae columnas reconocibles
// (el de la remisión de ejemplo: NUM, TELA, COLOR, KG, VALOR KILOGRAMO).
//
// La plantilla (2026-11-26) viene LLENA: una fila por cada rollo que falta de cada tela pedida
// por rollos, con la tela y el color ya escritos (y lo que el proveedor ya tenía guardado), para
// que solo ponga los kilos y, si quiere, el valor por kilo. Al subirla, los rollos de cada tela
// que trae el archivo REEMPLAZAN los que tenía registrados de esa tela (no se suman encima).

export const MAX_BYTES_EXCEL = 2 * 1024 * 1024;
const FILAS_LIBRES = 30;   // filas en blanco al final, para telas pedidas por kilo o metro (sin tope)

const normal = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9#]+/g, ' ').trim();

/** Nombre de cada tela en la plantilla. Si dos líneas se llaman igual, se distinguen por su número. */
export function etiquetasDeLineas(declarables) {
    const base = declarables.map(d => `${d.nombreMaterial} · ${d.color?.valor || 'Sin color'}`);
    return declarables.map((d, i) => ({
        idLinea: d.idDetalleOrdenCompra,
        etiqueta: base.filter(b => b === base[i]).length > 1 ? `${base[i]} (línea ${i + 1})` : base[i],
        color: d.color?.valor || null,
        unidad: d.unidadCompra,
        valorUnitario: numeroONull(d.valorUnitario)
    }));
}

/**
 * La plantilla de la orden, como Buffer. Es chica (≤ 500 filas): no hace falta streaming.
 * `borrador` = rollos ya guardados ({ idLinea, pesoKg, valorKg }); `enviados` = Map idLinea →
 * rollos ya enviados (descuentan del cupo de una línea pedida por rollos).
 */
export async function plantillaDespacho({ numeroOrden, declarables, borrador = [], enviados = new Map() }) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Grupo GH';
    const hoja = wb.addWorksheet('ROLLOS', { views: [{ state: 'frozen', ySplit: 1 }] });
    hoja.columns = [
        { header: 'NUM', key: 'num', width: 7 },
        { header: 'TELA', key: 'tela', width: 26 },
        { header: 'COLOR', key: 'color', width: 22 },
        { header: 'KG', key: 'kg', width: 12 },
        { header: 'VALOR KG', key: 'valorKg', width: 16 }
    ];
    estiloCabeceraXls(hoja.getRow(1), ['A', 'D', 'E']);

    // Listas para las filas libres: telas y colores de esta orden, en una hoja aparte (una lista
    // escrita en la validación no admite más de 255 caracteres).
    const telas = [...new Set(declarables.map(d => d.nombreMaterial))];
    const colores = [...new Set(declarables.map(d => d.color?.valor || 'Sin color'))];
    const listas = wb.addWorksheet('LISTAS', { state: 'hidden' });
    telas.forEach((t, i) => { listas.getCell(i + 1, 1).value = t; });
    colores.forEach((c, i) => { listas.getCell(i + 1, 2).value = c; });

    // Cada fila con su franja (alterna el color para no perder la línea al llenar). NUM, TELA y
    // COLOR van en gris y BLOQUEADOS en las filas que ya trae la plantilla; KG y VALOR KG,
    // blancos y con borde, son lo único que se escribe. En las filas libres también se eligen
    // TELA y COLOR. El bloqueo es la protección de hoja de Excel, sin contraseña: evita
    // borrar sin querer, no es seguridad (el servidor revisa cada fila al leer el archivo).
    const estiloFila = (fila, indice, { llena }) => {
        const r = hoja.getRow(fila);
        r.height = 20;
        for (let c = 1; c <= 5; c++) {
            const celda = r.getCell(c);
            const editable = c >= 4 || (!llena && c >= 2);
            celda.font = { name: 'Calibri', size: 11, color: { argb: editable ? XLS.tinta : XLS.apagado } };
            celda.alignment = { vertical: 'middle', indent: 1, horizontal: c === 1 || c >= 4 ? 'right' : 'left' };
            celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c >= 4 ? XLS.blanco : (indice % 2 ? XLS.franja : XLS.blanco) } };
            celda.border = c >= 4
                ? { top: { style: 'thin', color: { argb: XLS.campo } }, left: { style: 'thin', color: { argb: XLS.campo } }, bottom: { style: 'thin', color: { argb: XLS.campo } }, right: { style: 'thin', color: { argb: XLS.campo } } }
                : { bottom: { style: 'thin', color: { argb: XLS.borde } } };
            celda.protection = { locked: !editable };
        }
    };

    const validarFila = (fila) => {
        hoja.getCell(fila, 2).dataValidation = { type: 'list', allowBlank: true, formulae: [`LISTAS!$A$1:$A$${Math.max(telas.length, 1)}`], showErrorMessage: true, errorTitle: 'Tela', error: 'Elige una tela de la lista.' };
        hoja.getCell(fila, 3).dataValidation = { type: 'list', allowBlank: true, formulae: [`LISTAS!$B$1:$B$${Math.max(colores.length, 1)}`], showErrorMessage: true, errorTitle: 'Color', error: 'Elige un color de la lista.' };
        hoja.getCell(fila, 4).dataValidation = {
            type: 'decimal', operator: 'between', allowBlank: true, formulae: [0.001, LIMITES_DESPACHO.maxPesoKg],
            showErrorMessage: true, errorTitle: 'Peso', error: `El peso va en kilos, entre 0,001 y ${LIMITES_DESPACHO.maxPesoKg}.`
        };
        hoja.getCell(fila, 4).numFmt = '#,##0.###';
        hoja.getCell(fila, 5).dataValidation = {
            type: 'decimal', operator: 'between', allowBlank: true, formulae: [1, LIMITES_DESPACHO.maxValorKg],
            showErrorMessage: true, errorTitle: 'Valor por kilo', error: 'El valor por kilo es opcional: en pesos, sin puntos de miles.'
        };
        hoja.getCell(fila, 5).numFmt = '"$"#,##0';
    };

    // Una fila por rollo: lo guardado y, en una tela pedida por rollos, hasta completar lo que falta.
    let num = 0;
    let fila = 2;
    for (const d of declarables) {
        const guardados = borrador.filter(r => r.idLinea === d.idDetalleOrdenCompra);
        const pedidos = rollosPedidos(d);
        const filas = pedidos === null ? Math.max(guardados.length, 1) : Math.max(0, pedidos - (enviados.get(d.idDetalleOrdenCompra) || 0));
        for (let k = 0; k < Math.max(filas, guardados.length); k++) {
            const r = guardados[k];
            hoja.getRow(fila).values = [++num, d.nombreMaterial, d.color?.valor || 'Sin color', r ? r.pesoKg : null, r?.valorKg ?? null];
            validarFila(fila);
            estiloFila(fila, num - 1, { llena: true });
            fila++;
        }
    }
    for (let k = 0; k < FILAS_LIBRES; k++) { validarFila(fila); estiloFila(fila, num + k, { llena: false }); fila++; }

    const nota = hoja.getCell('G1');
    nota.value = `Orden ${numeroOrden}: una fila por rollo. Escribe los KG de cada rollo; VALOR KG es opcional. Deja vacíos los rollos que no despachas ahora.`;
    nota.font = { name: 'Calibri', size: 10, italic: true, color: { argb: XLS.apagado } };

    // Protección sin contraseña: deja seleccionar y cambiar el ancho de columnas, no escribir
    // en lo bloqueado. Quien lo necesite la quita en Revisar → Desproteger hoja.
    await hoja.protect('', { selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, formatRows: true });
    return Buffer.from(await wb.xlsx.writeBuffer());
}

// Encabezados que se reconocen, ya normalizados.
const COLUMNAS = {
    num:     ['NUM', 'NO', 'N', '#'],
    tela:    ['TELA Y COLOR', 'TELA', 'MATERIAL', 'REFERENCIA', 'PRODUCTO'],
    color:   ['COLOR', 'LOTE COLOR', 'LOTE'],
    kg:      ['KG', 'KILOS', 'PESO', 'PESO KG', 'PESO EN KG', 'PESO EN KILOGRAMOS KG'],
    metros:  ['METROS', 'M', 'METRAJE', 'METRAJE M', 'MTS'],
    codigo:  ['CODIGO', 'ITEM', 'ITEM #', 'ROLLO', 'ROLLO #', 'ETIQUETA', 'CODIGO DE BARRAS'],
    valorKg: ['VALOR KG', 'VALOR KILOGRAMO', 'VALOR KILO', 'VALOR POR KILO', 'PRECIO', 'PRECIO KG', 'VALOR', 'TARIFA']
};

/** El valor "a la vista" de una celda: fórmulas por su resultado, texto enriquecido unido. */
function valorCelda(celda) {
    const v = celda?.value;
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') {
        if ('result' in v) return v.result ?? '';
        if (Array.isArray(v.richText)) return v.richText.map(t => t.text).join('');
        if ('text' in v) return v.text;
        return '';
    }
    return v;
}

/** "23,1 kg" → "23.1"; 23.1 → "23.1". Un texto que no es número queda tal cual para que el validador lo rechace. */
function numeroDeCelda(v) {
    if (typeof v === 'number') return String(v);
    let t = String(v).trim().replace(/\s*(kg|kgs|kilos|m|mts|metros|\$)\s*/gi, '').replace(/\s/g, '').replace(/^\$/, '');
    if (t.includes('.') && t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (t.includes(',')) t = t.replace(',', '.');
    return t;
}

const archivoEsXlsx = (buffer) => buffer?.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;

/**
 * Lee el Excel del proveedor. No guarda nada. Devuelve
 *   { hoja, filas: [{ fila, archivo, idLinea, pesoKg, metros, codigo, error }], rollos, avisos }
 * `rollos` son solo las filas válidas, en el formato de validarRollosDeclarados.
 */
export async function leerExcelDespacho(buffer, declarables, { enviados = new Map() } = {}) {
    if (!archivoEsXlsx(buffer)) throw errorPublico('El archivo no es un Excel (.xlsx). Si lo tienes en .xls o .csv, ábrelo y guárdalo como .xlsx.', 422);
    if (buffer.length > MAX_BYTES_EXCEL) throw errorPublico('El archivo pesa más de 2 MB.', 422);

    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buffer); } catch {
        throw errorPublico('No pudimos abrir el archivo. Revisa que sea un Excel sin contraseña.', 422);
    }
    const hoja = wb.getWorksheet('ROLLOS') || wb.worksheets.find(h => h.state !== 'hidden' && h.state !== 'veryHidden');
    if (!hoja) throw errorPublico('El archivo no tiene hojas con datos.', 422);

    // Encabezado: la primera de las 10 primeras filas que tenga una columna de peso.
    let filaEncabezado = null;
    const columnas = {};
    for (let f = 1; f <= Math.min(10, hoja.rowCount) && !filaEncabezado; f++) {
        const fila = hoja.getRow(f);
        const encontradas = {};
        fila.eachCell((celda, col) => {
            const texto = normal(valorCelda(celda));
            for (const [clave, nombres] of Object.entries(COLUMNAS)) {
                if (!encontradas[clave] && nombres.includes(texto)) encontradas[clave] = col;
            }
        });
        if (encontradas.kg) { filaEncabezado = f; Object.assign(columnas, encontradas); }
    }
    if (!filaEncabezado) throw errorPublico('No encontramos la columna de peso (KG). Usa la plantilla o pon "KG" como título de esa columna.', 422);
    if (!columnas.tela && !columnas.color && declarables.length > 1) {
        throw errorPublico('No encontramos la columna de la tela o del color. Usa la plantilla para saber a qué tela va cada rollo.', 422);
    }

    const etiquetas = etiquetasDeLineas(declarables);
    const porEtiqueta = new Map(etiquetas.map(e => [normal(e.etiqueta), e]));
    // TELA y COLOR en columnas separadas (la plantilla): la línea es la de ese material y ese color.
    const porTelaYColor = new Map();
    declarables.forEach((d, i) => {
        const k = `${normal(d.nombreMaterial)}|${normal(d.color?.valor || 'Sin color')}`;
        porTelaYColor.set(k, porTelaYColor.has(k) ? null : etiquetas[i]);
    });
    const porColor = new Map();
    for (const e of etiquetas) {
        const k = normal(e.color || 'SIN COLOR');
        porColor.set(k, porColor.has(k) ? null : e);   // null: dos telas con el mismo color, ambiguo
    }

    const filas = [];
    const rollos = [];
    const contados = new Map();   // rollos válidos por línea, para el tope de las pedidas por rollos
    for (let f = filaEncabezado + 1; f <= hoja.rowCount; f++) {
        const fila = hoja.getRow(f);
        const celda = (clave) => (columnas[clave] ? valorCelda(fila.getCell(columnas[clave])) : '');
        const tela = String(celda('tela')).trim();
        const color = String(celda('color')).trim();
        const kg = celda('kg');
        const metros = celda('metros');
        const codigo = String(celda('codigo')).trim();
        const valorKg = celda('valorKg');
        // Vacía: sin kilos, valor, metros ni código. La tela y el color ya vienen escritos en la
        // plantilla: una fila con solo eso es un rollo que no se despacha ahora.
        if (kg === '' && valorKg === '' && metros === '' && !codigo) continue;

        if (filas.length >= LIMITES_DESPACHO.maxRollos) {
            throw errorPublico(`El archivo trae más de ${LIMITES_DESPACHO.maxRollos} rollos. Divídelo en dos despachos.`, 422);
        }

        let linea = null;
        if (tela && color) linea = porTelaYColor.get(`${normal(tela)}|${normal(color)}`) || null;
        if (!linea && tela) linea = porEtiqueta.get(normal(tela)) || null;
        if (!linea && color) linea = porColor.get(normal(color)) || null;
        if (!linea && !tela && !color && etiquetas.length === 1) linea = etiquetas[0];

        const crudo = {
            idLinea: linea?.idLinea ?? null, pesoKg: kg === '' ? '' : numeroDeCelda(kg),
            valorKg: valorKg === '' ? '' : (typeof valorKg === 'number' ? String(valorKg) : String(valorKg).trim()),
            metros: metros === '' ? '' : numeroDeCelda(metros), codigo
        };
        let error = null;
        if (!linea) {
            error = (tela || color)
                ? `"${[tela, color].filter(Boolean).join(' · ')}" no es una tela de esta orden${!tela && color && porColor.get(normal(color)) === null ? ' (hay dos telas con ese color: escribe también la TELA)' : ''}.`
                : 'Falta la tela o el color.';
        } else {
            const { errores } = validarRollosDeclarados([crudo], declarables);
            if (errores.length) error = errores.map(e => e.mensaje).join(' ');
        }
        // Tope de una tela pedida por rollos: lo pedido menos lo ya enviado (como el guardado).
        if (!error && linea) {
            const d = declarables.find(x => x.idDetalleOrdenCompra === linea.idLinea);
            const pedidos = rollosPedidos(d);
            const n = (contados.get(linea.idLinea) || 0) + 1;
            contados.set(linea.idLinea, n);
            const ya = enviados.get(linea.idLinea) || 0;
            if (pedidos !== null && n > Math.max(0, pedidos - ya)) {
                error = `La orden pide ${pedidos} rollo${pedidos === 1 ? '' : 's'} de esta tela${ya ? ` y ya enviaste ${ya}` : ''}: este sobra.`;
            }
        }

        filas.push({ fila: f, archivo: [tela, color].filter(Boolean).join(' · '), idLinea: linea?.idLinea ?? null, pesoKg: crudo.pesoKg, valorKg: crudo.valorKg || null, error });
        if (!error) rollos.push(crudo);
    }

    if (!filas.length) throw errorPublico('El archivo no trae rollos: escribe los KG de cada rollo.', 422);
    return { hoja: hoja.name, filas, rollos, avisos: [] };
}
