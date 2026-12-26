import sharp from 'sharp';
import { col, fn } from 'sequelize';
import db from '../config/bd.js';
import { Imagenes } from '../models/index.js';
import { urlProductosR2 } from '../helpers/catalogoWeb.js';

// Medidas de las fotos de producto (IMAGENES.ancho / alto), para width/height y og:image de la
// tienda web. Aditiva e idempotente: agrega las columnas y mide las fotos que no tienen
// medidas. Del almacenamiento solo LEE, por la URL pública.
//
//   npm run db:migrar-medidas-fotos
//   npm run db:migrar-medidas-fotos -- --revertir
const columnas = (await db.getQueryInterface().describeTable('IMAGENES'));
if (process.argv.includes('--revertir')) {
    if (columnas.ancho) await db.query('ALTER TABLE IMAGENES DROP COLUMN ancho, DROP COLUMN alto');
    console.log('✓ columnas quitadas');
} else {
    if (!columnas.ancho) await db.query('ALTER TABLE IMAGENES ADD COLUMN ancho SMALLINT UNSIGNED NULL AFTER tipo, ADD COLUMN alto SMALLINT UNSIGNED NULL AFTER ancho');
    console.log('✓ IMAGENES.ancho y IMAGENES.alto listas');
    const cola = await Imagenes.findAll({ where: { ancho: null }, attributes: [[fn('DISTINCT', col('nombreImagen')), 'nombreImagen']], raw: true });
    const total = cola.length, fallas = [];
    await Promise.all(Array.from({ length: 8 }, async () => {
        for (let f = cola.shift(); f; f = cola.shift()) {
            try {
                const r = await fetch(`${urlProductosR2()}${encodeURIComponent(f.nombreImagen)}`);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const { width: ancho, height: alto } = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
                // silent: medir no es editar la foto, no mueve su updatedAt.
                await Imagenes.update({ ancho, alto }, { where: { nombreImagen: f.nombreImagen }, silent: true });
            } catch (e) { fallas.push(`${f.nombreImagen}: ${e.message}`); }
        }
    }));
    console.log(`✓ ${total - fallas.length} de ${total} fotos medidas`);
    fallas.forEach(f => console.log(`  sin medir · ${f}`));
}
await db.close();
