import ExcelJS from 'exceljs';
import { LIMITES_DESPACHO, validarRollosDeclarados } from './despachosProveedor.js';
import { money } from './formatMoney.js';
import { estiloCabeceraXls } from './estilosXls.js';
import { errorPublico } from './helpers.js';

// Excel del portal de proveedores (entrega 2, CLAUDE.md §6.3): la plantilla que descarga el
// proveedor y la lectura del archivo que sube. Se lee SIEMPRE acá, en el servidor: el
// navegador solo manda el archivo. Leer no guarda nada; devuelve una vista previa y los
// rollos válidos, que el proveedor agrega a su borrador (y ese guardado vuelve a validarlos).
//
// Acepta la plantilla y también el Excel propio del proveedor si trae columnas reconocibles
// (el de la remisión de ejemplo: COLOR, KG, VALOR KG, TOTAL).

export const MAX_BYTES_EXCEL = 2 * 1024 * 1024;
const FILAS_PLANTILLA = LIMITES_DESPACHO.maxRollos;

const normal = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9#]+/g, ' ').trim();

/** Nombre de cada tela en la plantilla. Si dos líneas se llaman igual, se distinguen por su número. */
export function etiquetasDeLineas(declarables) {
    const base = declarables.map(d => `${d.nombreMaterial} · ${d.color?.valor || 'Sin color'}`);
    return declarables.map((d, i) => ({
        idLinea: d.idDetalleOrdenCompra,
        etiqueta: base.filter(b => b === base[i]).length > 1 ? `${base[i]} (línea ${i + 1})` : base[i],
        color: d.color?.valor || null,
        unidad: d.unidadCompra,
        valorUnitario: Number(d.valorUnitario)
    }));
}

/** La plantilla de la orden, como Buffer. Es chica (≤ 500 filas): no hace falta streaming. */
export async function plantillaDespacho({ numeroOrden, declarables }) {
    const etiquetas = etiquetasDeLineas(declarables);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Grupo GH';
    const hoja = wb.addWorksheet('ROLLOS', { views: [{ state: 'frozen', ySplit: 1 }] });
    hoja.columns = [
        { header: 'TELA Y COLOR', key: 'tela', width: 44 },
        { header: 'KG', key: 'kg', width: 12 },
        { header: 'METROS', key: 'metros', width: 12 },
        { header: 'CÓDIGO', key: 'codigo', width: 22 }
    ];
    estiloCabeceraXls(hoja.getRow(1), ['B', 'C']);

    // La lista desplegable sale de una hoja aparte: una lista escrita en la validación no
    // admite más de 255 caracteres.
    const lista = wb.addWorksheet('TELAS', { state: 'hidden' });
    etiquetas.forEach((e, i) => { lista.getCell(i + 1, 1).value = e.etiqueta; });

    for (let fila = 2; fila <= FILAS_PLANTILLA + 1; fila++) {
        hoja.getCell(fila, 1).dataValidation = {
            type: 'list', allowBlank: true, formulae: [`TELAS!$A$1:$A$${Math.max(etiquetas.length, 1)}`],
            showErrorMessage: true, errorTitle: 'Tela', error: 'Elige una tela de la lista.'
        };
        hoja.getCell(fila, 2).dataValidation = {
            type: 'decimal', operator: 'between', allowBlank: true, formulae: [0.001, LIMITES_DESPACHO.maxPesoKg],
            showErrorMessage: true, errorTitle: 'Peso', error: `El peso va en kilos, entre 0,001 y ${LIMITES_DESPACHO.maxPesoKg}.`
        };
        hoja.getCell(fila, 3).dataValidation = {
            type: 'decimal', operator: 'between', allowBlank: true, formulae: [0.01, LIMITES_DESPACHO.maxMetros],
            showErrorMessage: true, errorTitle: 'Metros', error: 'Los metros son opcionales: déjalos vacíos si no mediste el rollo.'
        };
        hoja.getCell(fila, 4).numFmt = '@';
    }
    hoja.getCell('F1').value = `Orden ${numeroOrden}: una fila por rollo. KG es obligatorio; METROS y CÓDIGO, si los tienes.`;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

// Encabezados que se reconocen, ya normalizados.
const COLUMNAS = {
    tela:    ['TELA Y COLOR', 'TELA', 'MATERIAL', 'REFERENCIA', 'PRODUCTO'],
    color:   ['COLOR', 'LOTE COLOR', 'LOTE'],
    kg:      ['KG', 'KILOS', 'PESO', 'PESO KG', 'PESO EN KG', 'PESO EN KILOGRAMOS KG'],
    metros:  ['METROS', 'M', 'METRAJE', 'METRAJE M', 'MTS'],
    codigo:  ['CODIGO', 'ITEM', 'ITEM #', 'ROLLO', 'ROLLO #', 'ETIQUETA', 'CODIGO DE BARRAS'],
    valorKg: ['VALOR KG', 'PRECIO', 'PRECIO KG', 'VALOR', 'TARIFA']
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
export async function leerExcelDespacho(buffer, declarables) {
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
    const porColor = new Map();
    for (const e of etiquetas) {
        const k = normal(e.color || 'SIN COLOR');
        porColor.set(k, porColor.has(k) ? null : e);   // null: dos telas con el mismo color, ambiguo
    }

    const filas = [];
    const rollos = [];
    const avisosPrecio = new Map();
    for (let f = filaEncabezado + 1; f <= hoja.rowCount; f++) {
        const fila = hoja.getRow(f);
        const celda = (clave) => (columnas[clave] ? valorCelda(fila.getCell(columnas[clave])) : '');
        const tela = String(celda('tela')).trim();
        const color = String(celda('color')).trim();
        const kg = celda('kg');
        const metros = celda('metros');
        const codigo = String(celda('codigo')).trim();
        if (!tela && !color && kg === '' && metros === '' && !codigo) continue;   // fila vacía

        if (filas.length >= LIMITES_DESPACHO.maxRollos) {
            throw errorPublico(`El archivo trae más de ${LIMITES_DESPACHO.maxRollos} rollos. Divídelo en dos despachos.`, 422);
        }

        let linea = null;
        if (tela) linea = porEtiqueta.get(normal(tela)) || null;
        if (!linea && color) linea = porColor.get(normal(color)) || null;
        if (!linea && !tela && !color && etiquetas.length === 1) linea = etiquetas[0];

        const crudo = { idLinea: linea?.idLinea ?? null, pesoKg: kg === '' ? '' : numeroDeCelda(kg), metros: metros === '' ? '' : numeroDeCelda(metros), codigo };
        let error = null;
        if (!linea) {
            error = (tela || color)
                ? `"${tela || color}" no es una tela de esta orden${color && porColor.get(normal(color)) === null ? ' (hay dos telas con ese color: usa la columna TELA Y COLOR)' : ''}.`
                : 'Falta la tela o el color.';
        } else {
            const { errores } = validarRollosDeclarados([crudo], declarables);
            if (errores.length) error = errores.map(e => e.mensaje).join(' ');
        }

        const valorKg = celda('valorKg');
        if (linea && valorKg !== '' && linea.unidad === 'kg') {
            const v = Number(numeroDeCelda(valorKg));
            if (Number.isFinite(v) && v > 0 && Math.abs(v - linea.valorUnitario) >= 0.01 && !avisosPrecio.has(linea.idLinea)) {
                avisosPrecio.set(linea.idLinea, `Tu archivo trae $${money(v)}/kg para ${linea.etiqueta}; el precio de la orden es $${money(linea.valorUnitario)}/kg. Se mantiene el de la orden.`);
            }
        }

        filas.push({ fila: f, archivo: tela || color || '', idLinea: linea?.idLinea ?? null, pesoKg: crudo.pesoKg, metros: crudo.metros || null, codigo: codigo || null, error });
        if (!error) rollos.push(crudo);
    }

    if (!filas.length) throw errorPublico('El archivo no trae rollos debajo del encabezado.', 422);
    return { hoja: hoja.name, filas, rollos, avisos: [...avisosPrecio.values()] };
}
