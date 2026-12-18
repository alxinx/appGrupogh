// Piezas de los egresos de una tienda compartidas con el traslado de efectivo: totales del día, fila del listado y referencia automática.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Egresos } from '../models/index.js';
import { Op, fn, col } from 'sequelize';
import { inicioDelDiaBogota } from './fechas.js';
import { etiquetaPuc } from './pucEgresos.js';
import { tituloLista } from './textoLista.js';
import { siguienteNumero } from './secuencias.js';

/**
 * Los dos números del resumen del día, en UNA consulta agrupada por tipo.
 *
 * Son disjuntos a propósito: un egreso es plata que el negocio gastó; un traslado es plata
 * que solo cambió de lugar y sigue siendo del negocio. Sumarlos en un mismo "total de
 * egresos" —que es lo que había— contaba dos veces la misma plata al mostrar las dos
 * tarjetas juntas, y presentaba la consignación de la venta del día como si fuera un gasto.
 *
 * El día es el de Bogotá y no el del reloj del servidor. El atajo "Hoy" del listado ya
 * corta así, y dos cifras en la misma pantalla que no coincidan en qué es "hoy" son peor
 * que no tener la segunda.
 */
const totalesEgresosHoy = async (idPdv) => {
    const filas = await Egresos.findAll({
        where: { idPuntoDeVenta: idPdv, createdAt: { [Op.gte]: inicioDelDiaBogota() } },
        attributes: ['tipo', [fn('SUM', col('valorEgreso')), 'total']],
        group: ['tipo'],
        raw: true
    });
    const de = (t) => parseFloat(filas.find(f => f.tipo === t)?.total || 0) || 0;
    const egresos   = de('Egreso');
    const traslados = de('Traslado');
    return { egresos, traslados, total: egresos + traslados };
};

// Una sola forma de la fila, usada por el listado y por el aviso en vivo del SSE. Si
// cada uno armara la suya, una fila recién registrada se vería distinta de la misma
// fila después de recargar.
// Se arma por partes y no con toLocaleDateString: el formato corto en español mete un
// "de" y un punto ("18 de ago."), que en una columna que se barre de arriba abajo es
// ruido. Acá queda "18 ago".
const PARTES_FECHA = new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', timeZone: 'America/Bogota' });

const FMT_HORA     = { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' };

const fechaCorta = (f) => {
    const p = Object.fromEntries(PARTES_FECHA.formatToParts(f).map(x => [x.type, x.value]));
    return `${p.day} ${(p.month || '').replace('.', '')}`;
};

const filaEgreso = (e) => {
    const f = new Date(e.createdAt);
    const destino = e.cajaBancoDestino;
    return {
        idEgreso:    e.idEgreso,
        valor:       parseFloat(e.valorEgreso) || 0,
        tipo:        e.tipo,
        estado:      e.estado,
        // La referencia NO pasa por `tituloLista`: es un dato literal —un número de
        // comprobante, un consecutivo— y darle formato sería alterarlo, no presentarlo.
        referencia:  e.referencia || null,
        // El detalle sí: lo escribe quien registra el egreso, con el teclado del POS y
        // a veces con el bloq mayús puesto. Un "PAGO ARRIENDO LOCAL" grita en medio de
        // la tabla, y `text-transform: capitalize` no lo arregla porque sube la primera
        // letra pero no baja las demás. En la base queda tal como lo escribieron.
        descripcion: e.descripcion ? tituloLista(e.descripcion) : null,
        fecha:       fechaCorta(f),
        hora:        f.toLocaleTimeString('es-CO', FMT_HORA),
        iso:         f.toISOString(),
        responsable: e.empleado
            ? [e.empleado.PrimerNombre, e.empleado.PrimerApellido].filter(Boolean).join(' ')
            : null,
        // El nombre de la cuenta se normaliza igual que en el selector del formulario y
        // en el perfil de la cuenta; su referencia, no, por lo mismo que la de arriba.
        destino:     destino
            ? (destino.referencia
                ? `${tituloLista(destino.nombreCajaBanco)} — ${destino.referencia}`
                : tituloLista(destino.nombreCajaBanco))
            : null,
        // La subcuenta del PUC en la que se clasificó el gasto. Nula en las
        // transferencias y en lo registrado antes de la clasificación.
        puc:         etiquetaPuc(e.pucEgreso)
    };
};

// ─────────────────────────────────────────────────────────────────────────────
// Referencia de un egreso o de un traslado, cuando el operador no escribió ninguna.
//
// Era un campo libre y opcional, y en la práctica quedaba vacío. Un egreso sin referencia
// no se puede nombrar: en el cuadre, en el listado y en una llamada por teléfono no hay
// forma de señalar CUÁL de los tres egresos de $50.000 de esa tienda es el que está en
// discusión. En un traslado hacia otra caja el problema es estructural: la plata pasa de
// mano a mano y no existe ningún comprobante externo que transcribir.
//
// Lo que el operador escriba manda SIEMPRE. En un egreso su referencia es el número de la
// factura que pagó; en un traslado a un banco es el comprobante de la consignación, que es
// lo único que permite encontrar el movimiento en el extracto. Pisarlos con un correlativo
// interno sería borrar el dato útil y dejar el inútil.
//
// El número sale de SECUENCIAS y no de un MAX+1: se reserva con un UPDATE sobre una sola
// fila, así dos egresos simultáneos hacen fila en vez de llevarse el mismo número. Y como
// se reserva dentro de la transacción que lo usa, si esa transacción se revierte el número
// vuelve atrás con ella: no quedan huecos en la numeración.
// ─────────────────────────────────────────────────────────────────────────────
const SECUENCIA_REFERENCIA = {
    Egreso:   { secuencia: 'egreso_referencia',            prefijo: 'EGR-' },
    Traslado: { secuencia: 'traslado_efectivo_referencia', prefijo: 'TRA-' }
};

const referenciaAutomatica = async (tipo, transaction) => {
    const { secuencia, prefijo } = SECUENCIA_REFERENCIA[tipo] || SECUENCIA_REFERENCIA.Egreso;
    return `${prefijo}${await siguienteNumero(secuencia, transaction)}`;
};

export {
    totalesEgresosHoy,
    filaEgreso,
    referenciaAutomatica
};
