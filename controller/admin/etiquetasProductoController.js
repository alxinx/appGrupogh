// Etiquetas y códigos de un alta de productos (PDF, ZIP y Excel).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { nuevoDocEtiquetas, paginaEtiqueta } from '../../helpers/etiquetaCodigo.js';
import { ZipArchive } from 'archiver';
import { Productos, VariacionesProducto, Familia } from '../../models/index.js';
import { enviarExcelCodigos } from '../../helpers/excelCodigos.js';

// Un PDF con la etiqueta de un SKU, en memoria: lo usa el ZIP de etiquetas, que necesita un
// archivo por producto. La etiqueta en sí es helpers/etiquetaCodigo.js (compartida con los
// rollos de tela).
const generarPdfEtiquetaSKU = async (sku, nombre) => {
    const doc = nuevoDocEtiquetas();
    const partes = [];
    const pdf = new Promise((resolve, reject) => {
        doc.on('data', parte => partes.push(parte));
        doc.on('end', () => resolve(Buffer.concat(partes)));
        doc.on('error', reject);
    });
    await paginaEtiqueta(doc, { codigo: sku, lineas: [{ texto: nombre, tamano: 9, negrita: true, alto: 21 }] });
    doc.end();
    return pdf;
};

const nombreArchivoSeguro = (valor, fallback = 'producto') => {
    const limpio = String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 80);
    return limpio || fallback;
};

// ─── ETIQUETA SKU (PDF 5.5×2.5 cm landscape) ────────────────────────────────
const imprimirEtiquetaSKU = async (req, res) => {
    const { idProducto, idFamilia } = req.params;
    const { ids, format } = req.query;

    let etiquetas = []; // [{ sku, nombre }]

    if (idFamilia) {
        // Familia entera: todos los códigos de un artículo, sin depender de que vengan de
        // un alta reciente. Lo dispara el botón del filtro del listado.
        const familiaRow = await Familia.findByPk(idFamilia, { attributes: ['nombreFamilia'], raw: true });
        if (!familiaRow) return res.status(404).send('Familia no encontrada.');

        const productos = await Productos.findAll({
            where: { idFamilia },
            attributes: ['sku', 'nombreProducto'],
            // Por nombre, que es como se lee la planilla; el sku desempata para que el
            // orden sea total y dos productos homónimos no bailen entre exportaciones.
            order: [['nombreProducto', 'ASC'], ['sku', 'ASC']],
            raw: true
        });

        etiquetas = productos
            .filter(p => p.sku)
            .map(p => ({ sku: p.sku, nombre: p.nombreProducto, familia: familiaRow.nombreFamilia }));

        if (etiquetas.length === 0) return res.status(404).send('Esta familia no tiene productos con código.');
    } else if (ids) {
        // Varios productos independientes (uno por combinación talla+color creada de una vez)
        const idsLista = ids.split(',').map(s => s.trim()).filter(Boolean);
        const productos = await Productos.findAll({
            where: { idProducto: idsLista },
            attributes: ['idProducto', 'sku', 'nombreProducto'],
            include: [{ model: Familia, as: 'familia', attributes: ['nombreFamilia'] }]
        });
        // Respetamos el orden en que llegaron los ids, no el orden de la consulta
        etiquetas = idsLista
            .map(id => productos.find(p => p.idProducto === id))
            .filter(Boolean)
            .map(p => ({
                sku: p.sku,
                nombre: p.nombreProducto,
                familia: p.familia?.nombreFamilia
            }));
    } else {
        const producto = await Productos.findOne({
            where: { idProducto },
            attributes: ['sku', 'nombreProducto'],
            include: [{ model: Familia, as: 'familia', attributes: ['nombreFamilia'] }]
        });
        if (!producto?.sku) return res.status(404).send('Producto no encontrado.');

        // Compatibilidad con productos antiguos que aún guardan variantes con SKU propio
        // dentro de un mismo producto (antes de que cada combinación fuera su propio producto).
        const variantes = await VariacionesProducto.findAll({
            where: { idProducto },
            attributes: ['sku']
        });
        const skusVariantes = variantes.filter(v => v.sku).map(v => v.sku);
        etiquetas = (skusVariantes.length > 0 ? skusVariantes : [producto.sku])
            .map(sku => ({
                sku,
                nombre: producto.nombreProducto,
                familia: producto.familia?.nombreFamilia
            }));
    }

    if (etiquetas.length === 0) return res.status(404).send('Producto no encontrado.');

    // Planilla de códigos: el mismo lote de etiquetas, pero como .xlsx para quien tiene
    // que pasar los SKU a otro sistema (o simplemente leerlos) en vez de imprimirlos.
    // Comparte con el ZIP toda la resolución de productos de arriba — lo único distinto
    // es el formato de salida.
    if (format === 'excel') {
        try {
            const familia = etiquetas.find(etiqueta => etiqueta.familia)?.familia;
            // La planilla de códigos es una sola copia (helpers/excelCodigos.js).
            await enviarExcelCodigos(res, {
                nombreArchivo: `${nombreArchivoSeguro(familia || etiquetas[0].nombre)}.xlsx`,
                columnas: [{ titulo: 'NOMBRE DEL PRODUCTO', ancho: 46 }, { titulo: 'CODIGO', ancho: 22 }],
                filas: etiquetas.map(({ nombre, sku }) => [nombre, sku])
            });
        } catch (e) {
            console.error('imprimirEtiquetasSKUExcel:', e);
            if (!res.headersSent) res.status(500).send('Error al generar el Excel de códigos.');
        }
        return;
    }

    if (format === 'zip') {
        try {
            res.setHeader('Content-Type', 'application/zip');
            const familia = etiquetas.find(etiqueta => etiqueta.familia)?.familia;
            const nombreZip = `etiquetas_${nombreArchivoSeguro(familia)}.zip`;
            res.setHeader('Content-Disposition', `attachment; filename="${nombreZip}"`);
            const zip = new ZipArchive({ zlib: { level: 9 } });
            zip.on('error', error => res.destroy(error));
            zip.pipe(res);

            const nombresUsados = new Set();
            for (const { sku, nombre } of etiquetas) {
                const base = String(sku).replace(/[^A-Za-z0-9_-]/g, '') || 'etiqueta';
                let nombreArchivo = `${base}.pdf`;
                let consecutivo = 2;
                while (nombresUsados.has(nombreArchivo)) {
                    nombreArchivo = `${base}_${consecutivo++}.pdf`;
                }
                nombresUsados.add(nombreArchivo);
                zip.append(await generarPdfEtiquetaSKU(sku, nombre), { name: nombreArchivo });
            }
            await zip.finalize();
        } catch (e) {
            console.error('imprimirEtiquetasSKUZip:', e);
            if (!res.headersSent) res.status(500).send('Error al generar el ZIP de etiquetas.');
        }
        return;
    }

    // Una página por SKU, en streaming (CLAUDE.md §11). La etiqueta: helpers/etiquetaCodigo.js.
    try {
        const doc = nuevoDocEtiquetas();
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename=sku_${etiquetas[0].sku}.pdf`);
        doc.pipe(res);
        for (const { sku, nombre } of etiquetas) {
            await paginaEtiqueta(doc, { codigo: sku, lineas: [{ texto: nombre, tamano: 9, negrita: true, alto: 21 }] });
        }

        doc.end();
    } catch (e) {
        console.error('imprimirEtiquetaSKU:', e);
        res.status(500).send('Error al generar la etiqueta.');
    }
};

export {
    imprimirEtiquetaSKU
};
