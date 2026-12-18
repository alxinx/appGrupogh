// Punto de venta. Cada parte vive en su módulo de src/js/pos/; acá solo se arrancan, en el
// mismo orden en que corrían cuando todo estaba en un solo archivo (los avisos y los
// listeners de una parte cuentan con que las anteriores ya estén conectadas).
import { iniciarBuscador } from './pos/buscador.js';
import { iniciarOrden } from './pos/orden.js';
import { iniciarClienteVenta } from './pos/clienteVenta.js';
import { iniciarDetalleProducto } from './pos/detalleProducto.js';
import { iniciarFinalizarVenta } from './pos/finalizarVenta.js';
import { iniciarPagosVenta } from './pos/pagosVenta.js';
import { iniciarGuardNavegacion } from './pos/guardNavegacion.js';

iniciarBuscador();
iniciarOrden();
iniciarClienteVenta();
iniciarDetalleProducto();
iniciarFinalizarVenta();
iniciarPagosVenta();
iniciarGuardNavegacion();
