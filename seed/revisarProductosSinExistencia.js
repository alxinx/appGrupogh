import db from '../config/bd.js';
import { revisarProductosSinExistencia, suspensionActiva, MESES_SIN_EXISTENCIA } from '../helpers/productosSinExistencia.js';

// Qué productos se suspenderían por llevar meses sin existencia.
//
//   npm run productos:sin-existencia                (solo muestra; no guarda nada)
//   npm run productos:sin-existencia -- --aplicar   (suspende y reactiva de verdad)
const aplicar = process.argv.includes('--aplicar');
const fecha = (d) => new Date(d).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
const lista = (titulo, productos) => {
    console.log(`\n${titulo}: ${productos.length}`);
    productos.forEach(p => console.log(`   ${p.sku}  ${p.nombreProducto}  (en cero desde ${fecha(p.desde)})`));
};

try {
    const r = await revisarProductosSinExistencia({ suspender: aplicar, simular: !aplicar });
    console.log(`Base: ${db.config.database} · ${aplicar ? 'APLICADO' : 'PRUEBA: no se guardó nada'}`);
    lista(aplicar ? 'Suspendidos' : 'Se suspenderían', r.porSuspender);
    lista(aplicar ? 'Reactivados' : 'Se reactivarían', r.reactivados);
    lista('Cumplieron el plazo, pero tienen un pedido web abierto', r.conPedido);
    console.log(`\nActivos en cero que alguna vez tuvieron existencia: ${r.enCero} (se suspenden a los ${MESES_SIN_EXISTENCIA} meses)`);
    console.log(`Activos que nunca han tenido existencia: ${r.nuncaTuvieron} (no se suspenden)`);
    console.log(`Suspensión automática: ${suspensionActiva() ? 'ENCENDIDA' : 'apagada (SUSPENDER_SIN_EXISTENCIA)'}`);
    process.exit(0);
} catch (e) {
    console.error('✗', e.message);
    process.exit(1);
}
