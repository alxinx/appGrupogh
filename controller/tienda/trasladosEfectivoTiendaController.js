// Traslados de efectivo de la tienda a una caja o banco, y su PDF.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Documentacion, Egresos, CajaTienda, CajasYBancos, TrasladoEfectivo, TrasladoEfectivoHistorial } from '../../models/index.js';
import { validarDescripcionEgreso } from '../../helpers/descripcionEgreso.js';
import db from '../../config/bd.js';
import { broadcast } from '../../helpers/sseManager.js';
import { Upload } from '@aws-sdk/lib-storage';
import s3Client from '../../config/r2.js';
import { prepararVoucher } from '../../helpers/voucherTraslado.js';
import { resumenPendientes } from '../../helpers/trasladosPendientes.js';
import { generarPDFTraslado, buscarTrasladoParaPDF } from '../../helpers/pdfTraslado.js';
import { invalidarContadoresAdmin } from '../../middlewares/adminMenuMiddleware.js';
import { randomUUID } from 'crypto';
import { buscarCajaAbierta, efectivoDisponibleParaTraslado, prefijoTienda } from '../../helpers/cajaTienda.js';
import { filaEgreso, referenciaAutomatica, totalesEgresosHoy } from '../../helpers/egresosTienda.js';

// ─── TRASLADO DE EFECTIVO A UNA CAJA O CUENTA DEL NEGOCIO ────────────────────
//
// El operador saca efectivo del cajón y lo manda a una cuenta de la empresa. Eso
// produce DOS hechos distintos sobre la misma plata, y por eso dos filas:
//
//   · EGRESOS  — lo que el cuadre de caja resta del cajón hoy. Se guarda con
//     `metodoPago: 'Efectivo'` porque la plata sale físicamente del cajón; guardarlo
//     como 'Electronico' lo dejaba fuera de `sEgresosEfectivo` y el mismo efectivo se
//     podía consignar una y otra vez sin que la validación se quejara.
//   · TRASLADO_EFECTIVO — el documento que viaja: su código, su destino y su estado,
//     hasta que el responsable de la cuenta lo acepta y recién ahí se asienta el
//     movimiento. `idTrasladoEfectivo` en el egreso es lo que une los dos.
//
// La plata NO llega a la cuenta destino en este paso. El traslado nace 'En Transito' y
// `idMovimiento` queda nulo a propósito: mientras viaja no está asentada en ningún
// saldo. Quien la acepta es otro flujo.

// Colombia es UTC-5 todo el año, así que el desfase literal alcanza para fechar el
// código en hora local sin una librería de zonas horarias.
const _selloBogota = (f = new Date()) => {
    const p = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bogota', hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(f).reduce((a, x) => (a[x.type] = x.value, a), {});
    // `en-CA` con hour12:false devuelve "24" para la medianoche; MySQL y el ojo humano
    // esperan "00".
    const hora = p.hour === '24' ? '00' : p.hour;
    return `${p.year}${p.month}${p.day}${hora}${p.minute}${p.second}`;
};

// Prefijo corto de la tienda para el código del traslado. Se prefiere `prefijo`, que es
// el código con el que el negocio ya nombra al punto de venta; si está vacío cae en
// `prefijoTienda`, el mismo que arma los códigos de caja, para que la tienda no tenga
// dos abreviaturas distintas según qué documento se mire.
const _prefijoTraslado = (pdv) => {
    const declarado = (pdv?.prefijo || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase()
        .slice(0, 5);
    return declarado || prefijoTienda(pdv?.nombreComercial);
};

// El código es UNIQUE en la tabla. Dos traslados de la misma tienda en el mismo segundo
// chocarían, así que ante colisión se reintenta con un sufijo corto en vez de fallar.
const _generarCodigoTraslado = async (pdv, transaction) => {
    const prefijo = _prefijoTraslado(pdv);
    for (let intento = 0; intento < 5; intento++) {
        const sufijo = intento === 0 ? '' : `-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
        const codigo = `${prefijo}-${_selloBogota()}${sufijo}`;
        const existe = await TrasladoEfectivo.findOne({
            where: { codigoTraslado: codigo }, attributes: ['idTrasladosEfectivo'], transaction
        });
        if (!existe) return codigo;
    }
    throw new Error('No se pudo generar un código de traslado único.');
};

// Un traslado hacia un banco o una billetera deja rastro en un extracto, y sin el
// comprobante nadie puede conciliarlo después. Hacia otra caja física no hay nada que
// adjuntar: la plata pasa de mano a mano y lo que la respalda son las dos firmas del
// comprobante impreso.
const _exigeVoucher = (tipoCuenta) => ['banco', 'billetera'].includes(tipoCuenta);

// Rechazo de negocio dentro de la transacción. Lanzarlo hace el rollback (que es lo que
// se quiere) y al salir se distingue de una falla real: éste es un 422 con un motivo que
// el operador puede leer, la otra es un 500 genérico.
class ErrorTraslado extends Error {}

const crearTrasladoEfectivo = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });

    const empleado = req.empleadoVerificado;
    const { idCajaBanco, referencia, descripcion } = req.body;

    // ── Validaciones que no tocan la base ────────────────────────────────────
    const valor = parseFloat(req.body.valorTraslado);
    if (!Number.isFinite(valor) || valor <= 0)
        return res.status(400).json({ success: false, mensaje: 'El valor del traslado debe ser mayor que cero.' });

    if (!idCajaBanco)
        return res.status(400).json({ success: false, mensaje: 'Indicá a qué cuenta se traslada el efectivo.' });

    // Antes de subir el voucher: rechazar acá ahorra un archivo en R2 que nadie va a usar.
    const desc = validarDescripcionEgreso(descripcion);
    if (!desc.ok)
        return res.status(400).json({ success: false, mensaje: desc.mensaje });

    try {
        // ── Cuenta destino ───────────────────────────────────────────────────
        // Se revalida contra la base y que siga ACTIVA: el formulario solo lista las
        // activas, pero eso es comodidad del navegador. Una cuenta pudo desactivarse
        // mientras el formulario estaba abierto.
        const cuenta = await CajasYBancos.findOne({
            where: { idCajaBanco, estado: true },
            attributes: ['idCajaBanco', 'nombreCajaBanco', 'tipo', 'referencia']
        });
        if (!cuenta)
            return res.status(422).json({ success: false, mensaje: 'La cuenta indicada no existe o está inactiva.' });

        // ── Caja abierta ─────────────────────────────────────────────────────
        // `idCajaTienda` es NOT NULL en el traslado: ancla la plata al turno del que
        // salió. Sin ese anclaje un traslado hecho al filo del cierre podría caer fuera
        // de la ventana del cuadre y no descontarse nunca.
        // El prefijo del código sale de acá. `cargarPuntoDeVenta` solo cuelga el id en
        // la petición, así que la fila se pide una vez.
        const pdv = await PuntosDeVenta.findByPk(idPdv, { attributes: ['prefijo', 'nombreComercial'], raw: true });

        const caja = await buscarCajaAbierta(idPdv);
        if (!caja)
            return res.status(422).json({ success: false, mensaje: 'No hay una caja abierta: no se puede trasladar efectivo.' });

        // ── Tope de efectivo ─────────────────────────────────────────────────
        // Lo recaudado en efectivo menos lo que ya salió en efectivo, SIN sumar la caja
        // menor: la base del cajón es del negocio para dar cambio, no plata disponible
        // para consignar. El aviso del formulario es una cortesía; esto es lo que impide
        // trasladar efectivo que no está.
        const efectivo = await efectivoDisponibleParaTraslado(idPdv);
        if (!efectivo.hayCaja)
            return res.status(422).json({ success: false, mensaje: 'No hay una caja abierta: no se puede trasladar efectivo.' });

        // Filtro barato: corta acá para no subir un archivo ni abrir una transacción
        // cuando ya se sabe que no alcanza. La verificación que manda es la de adentro
        // de la transacción, con la caja bloqueada.
        if (valor > efectivo.disponible) {
            return res.status(422).json({
                success: false,
                mensaje: `El traslado no puede superar el efectivo disponible en caja ($${Math.round(efectivo.disponible).toLocaleString('es-CO')}).`,
                disponible: efectivo.disponible
            });
        }

        // ── Voucher ──────────────────────────────────────────────────────────
        const necesitaVoucher = _exigeVoucher(cuenta.tipo);
        if (necesitaVoucher && !req.file)
            return res.status(400).json({ success: false, mensaje: 'Adjuntá el comprobante de la consignación.' });

        // Se prepara ANTES de tocar la base: validar el contenido real del archivo y
        // convertirlo es lo que más puede fallar, y hacerlo con una transacción abierta
        // la mantiene esperando por nada.
        let voucher = null;
        if (req.file?.buffer) {
            const revision = await prepararVoucher(req.file.buffer);
            if (!revision.ok) return res.status(400).json({ success: false, mensaje: revision.mensaje });
            voucher = revision;
        }

        // El id se genera acá y no lo deja poner a Sequelize porque la clave del objeto
        // en R2 lo lleva adentro, y la subida ocurre antes de escribir la fila.
        const idTraslado = randomUUID();

        // La subida va antes de abrir la transacción, igual que en el QR de pago. Si la
        // transacción falla después, queda un objeto huérfano en el bucket —que no le
        // hace daño a nadie—; al revés quedaría una fila apuntando a un archivo que no
        // existe, y eso sí es un comprobante perdido.
        let keyVoucher = null;
        if (voucher) {
            keyVoucher = `documentacion/transacciones/${idTraslado}-${Date.now()}.${voucher.formato.toLowerCase()}`;
            await new Upload({
                client: s3Client,
                params: {
                    Bucket: process.env.R2_BUCKET_NAME,
                    Key: keyVoucher,
                    Body: voucher.buffer,
                    ContentType: voucher.contentType
                }
            }).done();
        }

        // ── Escritura ────────────────────────────────────────────────────────
        // Forma manejada de `transaction`: hace commit sola al resolver y rollback sola
        // si algo lanza. Sin `t.commit()` ni `t.rollback()` a mano no existe el caso de
        // un rollback sobre una transacción ya cerrada, que lanzaría un segundo error
        // dentro del catch y dejaría la petición colgada para siempre.
        const resultado = await db.transaction(async (t) => {
            // Lock sobre la fila del turno de caja. Sin esto, dos pestañas que envían el
            // mismo efectivo al mismo tiempo pasan las dos la verificación —cada una lee
            // un saldo que todavía no incluye a la otra— y la tienda consigna plata que
            // no tiene. El lock serializa los traslados de una misma caja: el segundo
            // espera al primero y recién ahí recalcula.
            await CajaTienda.findOne({
                where: { idCajaTienda: caja.idCajaTienda },
                attributes: ['idCajaTienda'],
                lock: t.LOCK.UPDATE,
                transaction: t
            });

            // Recuento con el lock tomado y leyendo dentro de la transacción: acá sí se
            // ve lo que asentó quien llegó primero.
            const firme = await efectivoDisponibleParaTraslado(idPdv, t);
            if (!firme.hayCaja) throw new ErrorTraslado('No hay una caja abierta: no se puede trasladar efectivo.');
            if (valor > firme.disponible) {
                throw new ErrorTraslado(
                    `El traslado no puede superar el efectivo disponible en caja ($${Math.round(firme.disponible).toLocaleString('es-CO')}).`
                );
            }

            const codigoTraslado = await _generarCodigoTraslado(pdv, t);

            // Hacia otra caja no hay comprobante externo que transcribir: la plata pasa de
            // mano a mano. Sin una referencia propia, ese traslado no se puede nombrar en
            // el listado ni en el cuadre. Hacia un banco, en cambio, lo que el operador
            // escribió es el número de la consignación y no se toca: es lo único que
            // permite encontrar el movimiento en el extracto.
            const referenciaFinal = referencia?.trim() || await referenciaAutomatica('Traslado', t);

            const traslado = await TrasladoEfectivo.create({
                idTrasladosEfectivo: idTraslado,
                idTiendaOrigen:  idPdv,
                idCajaBanco:     cuenta.idCajaBanco,
                idEmpleadoEnvia: empleado.idEmpleado,
                // Nulo a propósito: todavía no se sabe quién lo va a recibir.
                idEmpleadoRecibe: null,
                idCajaTienda:    caja.idCajaTienda,
                // Nulo a propósito: la plata no está asentada en ningún saldo mientras
                // viaja. El movimiento se crea al aceptarla.
                idMovimiento:    null,
                // La referencia de la consignación, que el formulario exige cuando el
                // destino es un banco o una billetera. Queda también en el egreso, que es
                // lo que lee el cuadre de caja; acá vive en el documento del traslado,
                // que es lo que ve quien la acepta del otro lado y contra lo que concilia
                // el movimiento en el extracto.
                referencia:      referenciaFinal,
                valorTraslado:   valor,
                codigoTraslado,
                estado:          'En Transito'
            }, { transaction: t });

            // Primer paso de la bitácora: la salida desde el punto de venta.
            await TrasladoEfectivoHistorial.create({
                idTrasladosEfectivo: idTraslado,
                idEmpleado:          empleado.idEmpleado,
                tipoTransaccion:     'Salida',
                valorTransaccion:    valor,
                observacion:         desc.valor
            }, { transaction: t });

            // El egreso: esto es lo que descuenta el cajón en el cuadre de hoy.
            const egreso = await Egresos.create({
                idPuntoDeVenta:     idPdv,
                idEmpleado:         empleado.idEmpleado,
                idCajaTienda:       caja.idCajaTienda,
                valorEgreso:        valor,
                referencia:         referenciaFinal,
                descripcion:        desc.valor,
                metodoPago:         'Efectivo',
                idCajaBanco:        cuenta.idCajaBanco,
                idTrasladoEfectivo: idTraslado,
                tipo:               'Traslado',
                estado:             'pendiente'
            }, { transaction: t });

            if (keyVoucher) {
                await Documentacion.create({
                    idPropietario:   idTraslado,
                    nombreDocumento: `Comprobante traslado ${codigoTraslado}`,
                    keyName:         keyVoucher,
                    formato:         voucher.formato,
                    pertenece:       'transacciones_bancarias'
                }, { transaction: t });
            }

            return { traslado, egreso, codigoTraslado };
        });

        // ── Avisos ───────────────────────────────────────────────────────────
        // Fuera de la transacción y en su propio try: un broadcast que falle no puede
        // tumbar un traslado ya asentado ni dejar la respuesta sin enviar.
        try {
            const totales = await totalesEgresosHoy(idPdv);

            broadcast(idPdv, 'new_egreso', {
                egreso: filaEgreso({
                    ...resultado.egreso.get({ plain: true }),
                    empleado: { PrimerNombre: empleado.nombre },
                    cajaBancoDestino: { nombreCajaBanco: cuenta.nombreCajaBanco, referencia: cuenta.referencia }
                }),
                egresosHoy:   totales.egresos,
                trasladosHoy: totales.traslados
            });
            broadcast('__ADMIN__', 'store_stats', { idPuntoDeVenta: idPdv, egresosHoy: totales.total });

            // Aviso al panel del admin: hay un traslado esperando que alguien lo acepte.
            // Va el total y el desglose por cuenta en el MISMO evento —el badge del menú
            // usa uno y las campanas del listado el otro—, para que no puedan pintarse
            // dos estados de momentos distintos.
            //
            // El número se recalcula contra la base en vez de sumar uno al anterior: el
            // admin puede tener la pantalla abierta desde antes, o puede haber aceptado
            // traslados en otra pestaña, y un contador incremental se desincroniza al
            // primer evento que se pierda.
            broadcast('__ADMIN__', 'traslados_pendientes', await resumenPendientes());

            // El cache del menú dura 30 s. Sin invalidarlo, la próxima página que cargue
            // el admin podría pintar el badge viejo y contradecir al aviso que acaba de
            // recibir en vivo.
            invalidarContadoresAdmin();
        } catch (e) {
            console.error('crearTrasladoEfectivo: aviso posterior falló', e);
        }

        return res.json({
            success: true,
            idTrasladoEfectivo: idTraslado,
            idEgreso:           resultado.egreso.idEgreso,
            codigoTraslado:     resultado.codigoTraslado,
            nombreEmpleado:     empleado.nombre
        });

    } catch (e) {
        if (e instanceof ErrorTraslado)
            return res.status(422).json({ success: false, mensaje: e.message });

        console.error('crearTrasladoEfectivo:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo registrar el traslado.' });
    }
};

// GET /store/storebehivors/expenses/traslado/:idTraslado/pdf
//
// El mismo comprobante que emite el administrador, generado por el mismo helper. Acotado
// a la tienda de la sesión: sin ese filtro, cambiar el id en la URL mostraría el
// comprobante de otra sede.
const getTrasladoEfectivoPDF = async (req, res) => {
    try {
        const traslado = await buscarTrasladoParaPDF(req.params.idTraslado, { idTiendaOrigen: req.idPuntoDeVenta });
        if (!traslado) return res.status(404).json({ success: false, mensaje: 'Traslado no encontrado.' });

        const buf = await generarPDFTraslado(traslado);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="traslado-${traslado.codigoTraslado}.pdf"`);
        res.setHeader('Content-Length', buf.length);
        return res.send(buf);
    } catch (e) {
        console.error('getTrasladoEfectivoPDF:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al generar el comprobante.' });
    }
};

export {
    crearTrasladoEfectivo,
    getTrasladoEfectivoPDF
};
