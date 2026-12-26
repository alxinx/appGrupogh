import db from '../config/bd.js';
import { ProductoSinExistencia, ProductoEstado } from '../models/index.js';
import { correrMigracion } from './tablaAppendOnly.js';

// Suspensión de productos sin existencia (helpers/productosSinExistencia.js): el reloj de cada
// producto en cero y la bitácora append-only de suspensiones. Aditiva e idempotente.
//
//   npm run db:migrar-productos-sin-existencia
//   npm run db:migrar-productos-sin-existencia -- --revertir   (solo si la bitácora está vacía)
if (!process.argv.includes('--revertir')) {
    await ProductoSinExistencia.sync();
    console.log('✓ PRODUCTOS_SIN_EXISTENCIA lista');
} else {
    const [[{ n }]] = await db.query("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'PRODUCTOS_ESTADOS'");
    const vacia = !n || !(await ProductoEstado.count());
    if (vacia) await ProductoSinExistencia.drop();
}
correrMigracion({
    modelo: ProductoEstado,
    tabla: 'PRODUCTOS_ESTADOS',
    mensaje: 'PRODUCTOS_ESTADOS es append-only: no se edita ni se borra.'
});
