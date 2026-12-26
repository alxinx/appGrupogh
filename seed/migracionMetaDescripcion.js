import db from '../config/bd.js';

// PRODUCTOS.metaDescripcion: el texto que muestran Google y las redes, aparte de la descripción
// de la ficha. Aditiva e idempotente.
//
//   npm run db:migrar-meta-descripcion
//   npm run db:migrar-meta-descripcion -- --revertir
const { metaDescripcion } = await db.getQueryInterface().describeTable('PRODUCTOS');
if (process.argv.includes('--revertir')) {
    if (metaDescripcion) await db.query('ALTER TABLE PRODUCTOS DROP COLUMN metaDescripcion');
    console.log('✓ columna quitada');
} else {
    if (!metaDescripcion) await db.query('ALTER TABLE PRODUCTOS ADD COLUMN metaDescripcion VARCHAR(160) NULL AFTER descripcion');
    console.log('✓ PRODUCTOS.metaDescripcion lista');
}
await db.close();
