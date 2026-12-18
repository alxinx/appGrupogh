// Traslados de efectivo de las tiendas a una caja o banco: aceptar, rechazar o aceptar en parte, y su PDF.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { PuntosDeVenta, Empleados, Egresos, CajaTienda, CajasYBancos, MovimientosCajasBancos, TrasladoEfectivo, TrasladoEfectivoHistorial } from '../../models/index.js';
import { broadcast } from '../../helpers/sseManager.js';
import { resumenPendientes } from '../../helpers/trasladosPendientes.js';
import { invalidarContadoresAdmin } from '../../middlewares/adminMenuMiddleware.js';
import { generarPDFTraslado, buscarTrasladoParaPDF } from '../../helpers/pdfTraslado.js';
import { calcularTransaccionesCaja } from '../../helpers/cajaTienda.js';
import { validarCodigoConPermiso } from '../../middlewares/verificarPermisoEmpleado.js';
import { tituloLista } from '../../helpers/textoLista.js';
import { pesos } from '../../helpers/formatMoney.js';

// ─── ACEPTAR, RECHAZAR O ACEPTAR PARCIALMENTE UN TRASLADO ────────────────────
//
// Tres desenlaces, uno solo por petición y todos dentro de la misma transacción:
//
//   valor === despachado  → 'Recibido'      · movimiento por el total
//   0 < valor < despachado→ 'Controversia'  · movimiento por lo aceptado
//   rechazo               → 'Rechazado'     · sin movimiento
//
// Lo que NO se acepta se queda físicamente en la tienda. Como el egreso descontó el
// cajón al despachar, hay que devolvérselo: se ajusta el egreso al valor realmente
// aceptado (o se anula). Eso solo se puede hacer mientras la caja de ese turno siga
// abierta —el egreso todavía en 'pendiente'—; si ya cerró, el cuadre está firmado y no
// se toca: la diferencia queda anotada en la bitácora y avisada al punto de venta.
//
// Forma manejada de `db.transaction`: commit al resolver, rollback al lanzar. Sin
// `t.commit()` ni `t.rollback()` a mano no existe el caso de un rollback sobre una
// transacción ya cerrada, que lanzaría un segundo error dentro del catch y dejaría la
// petición colgada.

// Rechazo de negocio: sale como 422 con un motivo legible, no como un 500.
class ErrorDecision extends Error {}

// GET /admin/bankentities/empleado/validar/:codigo
//
// Dice si ese código puede resolver un traslado, ANTES de que el operador apriete un
// botón. Es exactamente la misma comprobación que hace la ruta que asienta la plata
// —código válido, empleado habilitado, permiso de Bancos—, solo que en modo consulta:
// si acá dice que sí y allá dice que no, el bug está en uno de los dos.
//
const validarEmpleadoBancos = validarCodigoConPermiso('Bancos', 'administrativo', 'EDIT', 'Ese empleado no tiene permiso sobre cajas y bancos.');

const decidirTrasladoEfectivo = async (req, res) => {
    const { idTraslado } = req.params;
    const empleado = req.empleadoVerificado;
    const { decision, observacion, idCajaBancoDestino } = req.body;

    if (!['aceptar', 'rechazar'].includes(decision))
        return res.status(400).json({ success: false, mensaje: 'Decisión inválida.' });

    const valorPedido = Math.round(parseFloat(req.body.valor) || 0);

    try {
        const resultado = await db.transaction(async (t) => {
            // Lock sobre el traslado. Dos administradores con la misma pantalla abierta
            // podrían aceptarlo dos veces y asentar la plata dos veces; el lock hace que
            // el segundo espere y encuentre el estado ya cambiado.
            // El lock va SIN includes a propósito. Un `SELECT ... FOR UPDATE` con JOIN
            // bloquea también las filas de las tablas unidas, y acá eso serían el punto de
            // venta y el empleado que despachó: dos traslados de la misma tienda se
            // bloquearían entre sí sin necesidad. Los datos de contexto se leen aparte,
            // que además es lo único que hacen: nombres para armar textos.
            const traslado = await TrasladoEfectivo.findOne({
                where: { idTrasladosEfectivo: idTraslado },
                lock: t.LOCK.UPDATE,
                transaction: t
            });

            if (!traslado) throw new ErrorDecision('El traslado no existe.');

            const [tiendaOrigen, empleadoEnvia] = await Promise.all([
                PuntosDeVenta.findByPk(traslado.idTiendaOrigen, { attributes: ['nombreComercial'], transaction: t, raw: true }),
                Empleados.findByPk(traslado.idEmpleadoEnvia,   { attributes: ['PrimerNombre', 'PrimerApellido'], transaction: t, raw: true })
            ]);
            if (traslado.estado !== 'En Transito')
                throw new ErrorDecision(`Este traslado ya fue resuelto: figura como "${traslado.estado}".`);

            const despachado = Math.round(parseFloat(traslado.valorTraslado) || 0);
            const rechaza    = decision === 'rechazar';

            // ── Destino ──────────────────────────────────────────────────────
            // Redirigir solo entre cajas, y se revalida acá: el selector del navegador
            // es comodidad, esto es lo que impide que una petición armada a mano mande
            // efectivo a un banco.
            let idDestino = traslado.idCajaBanco;
            if (idCajaBancoDestino && idCajaBancoDestino !== traslado.idCajaBanco) {
                const [origen, nueva] = await Promise.all([
                    CajasYBancos.findByPk(traslado.idCajaBanco, { attributes: ['tipo'], transaction: t }),
                    CajasYBancos.findOne({
                        where: { idCajaBanco: idCajaBancoDestino, estado: true },
                        attributes: ['idCajaBanco', 'tipo', 'nombreCajaBanco'],
                        transaction: t
                    })
                ]);
                if (!nueva)                     throw new ErrorDecision('La caja destino no existe o está inactiva.');
                if (origen?.tipo !== 'caja')    throw new ErrorDecision('Solo se puede redirigir un traslado dirigido a una caja.');
                if (nueva.tipo !== 'caja')      throw new ErrorDecision('Un traslado solo se puede redirigir hacia otra caja.');
                idDestino = nueva.idCajaBanco;
            }

            // ── Cuánto de más se puede aceptar ───────────────────────────────
            //
            // Que llegue de más pasa, y por un motivo mundano: dos billetes pegados en el
            // fajo que el operador armó. Ese fajo sale del cajón, así que lo único que
            // puede llevar de más es lo que había ahí como fondo de cambio. Por eso el
            // tope es la caja menor del turno y no un porcentaje: un excedente mayor que
            // la base no puede ser un error de conteo. Es plata que nunca fue del negocio
            // —un adelanto que un cliente dejó, los billetes que un empleado puso de su
            // bolsillo para no perder una venta por falta de vuelto— y asentarla acá la
            // convertiría en un ingreso sin dueño, imposible de devolver a quien le
            // corresponde. De paso ataja el error de tecleo: con base de $100.000,
            // escribir $10.500.000 en vez de $1.050.000 no pasa.
            //
            // Va DESPUÉS de resolver el destino porque el tope depende de a dónde entra
            // la plata, y el destino puede haberse redirigido.
            //
            // El excedente SOLO existe cuando alguien cuenta billetes, o sea cuando el
            // destino es una caja. En un banco o una billetera no hay conteo: el banco ya
            // dijo cuánto entró y el comprobante lo prueba, así que la plata que salió del
            // cajón es exactamente la que llegó. Cualquier diferencia ahí no es un
            // sobrante físico — es que el punto de venta tecleó mal el monto, y eso se
            // arregla corrigiendo el registro, no asentando plata de más.
            //
            // Sin esta distinción, un traslado de $10.000 al banco con $100.000 realmente
            // consignados quedaría con $90.000 anotados como "excedente de la caja menor",
            // que es falso, y el operador arrastrando un faltante de $90.000.
            const cuentaDestinoFinal = await CajasYBancos.findByPk(idDestino, {
                attributes: ['tipo'], transaction: t, raw: true
            });
            const destinoEsCaja = cuentaDestinoFinal?.tipo === 'caja';

            const cajaTurno = await CajaTienda.findByPk(traslado.idCajaTienda, {
                attributes: ['cajaMenor', 'fechaApertura', 'fechaCierre'], transaction: t, raw: true
            });
            const baseTurno = Math.round(parseFloat(cajaTurno?.cajaMenor) || 0);

            // El egreso que descontó el cajón. Se toma acá —y con bloqueo— porque lo
            // necesitan tanto el techo físico como el ajuste posterior, y pedirlo dos
            // veces abriría una ventana entre una lectura y la otra.
            const egresoDelTraslado = await Egresos.findOne({
                where: { idTrasladoEfectivo: idTraslado },
                transaction: t,
                lock: t.LOCK.UPDATE
            });

            // Qué se alcanzó a arreglar en el cuadre del turno que despachó. Se declara
            // acá porque lo escriben tres caminos —el excedente, la corrección bancaria y
            // la devolución por controversia— y todos necesitan el mismo lugar.
            //   aplicado    → la caja seguía abierta y su cuadre ya refleja el cambio
            //   cajaCerrada → estaba firmada; quedó anotado y hay que ajustarlo a mano
            const ajuste = { devuelto: 0, aplicado: false, cajaCerrada: false };

            if (!rechaza && valorPedido <= 0)
                throw new ErrorDecision('El valor recibido debe ser mayor que cero. Si no recibiste nada, rechazá el traslado.');

            // ── Banco o billetera: el registro se corrige, no se acepta a medias ──
            //
            // En una cuenta bancaria nadie cuenta billetes. El banco ya dijo cuánto entró
            // y el comprobante lo prueba, así que la plata que salió del cajón es
            // exactamente la que llegó. Si el número no coincide con el que registró el
            // punto de venta, el que está mal es el número —tecleó $10.000 donde consignó
            // $100.000, o al revés—, y eso se arregla corrigiendo el dato.
            //
            // El administrador es quien lo corrige: tiene el comprobante a la vista y es
            // el responsable de que los movimientos del banco en el software digan lo
            // mismo que el extracto.
            //
            // Nada se borra: el valor originalmente registrado queda para siempre en el
            // paso de 'Salida' de la bitácora, que es append-only.
            const corrige = !rechaza && !destinoEsCaja && valorPedido !== despachado;

            if (corrige && valorPedido > despachado) {
                // Techo natural: no se pudo haber sacado del cajón más de lo que el cajón
                // tenía. Sin este límite, subregistrar el traslado sería la forma de meter
                // plata sin origen — el mismo agujero que la regla de la caja menor tapa
                // del otro lado.
                const cerrada = !!cajaTurno?.fechaCierre;
                const { sEfectivo, sEgresosEfectivo } = await calcularTransaccionesCaja(
                    traslado.idTiendaOrigen,
                    new Date(cajaTurno.fechaApertura),
                    cerrada ? new Date(cajaTurno.fechaCierre) : new Date(),
                    cerrada ? 'liquidada' : 'pendiente',
                    t
                );
                // El egreso de ESTE traslado ya está contado dentro de `sEgresosEfectivo`.
                // Se le devuelve para saber cuánto efectivo había realmente en el cajón
                // disponible para este envío.
                const yaContado   = Math.round(parseFloat(egresoDelTraslado?.valorEgreso) || 0);
                const techoFisico = baseTurno + Math.round(sEfectivo) - (Math.round(sEgresosEfectivo) - yaContado);

                if (valorPedido > techoFisico) {
                    throw new ErrorDecision(
                        `No se pudieron consignar ${pesos(valorPedido)}: en ese turno el cajón llegó a tener ${pesos(techoFisico)} contando la base y las ventas en efectivo. Si el comprobante dice más, esa plata no salió de esta caja y hay que registrarla aparte.`
                    );
                }
            }

            if (!rechaza && destinoEsCaja && valorPedido > despachado + baseTurno) {
                throw new ErrorDecision(baseTurno > 0
                    ? `No podés registrar más de ${pesos(despachado + baseTurno)}: lo despachado (${pesos(despachado)}) más la caja menor de ese turno (${pesos(baseTurno)}). Un sobrante mayor no salió del cajón y hay que registrarlo aparte, no dentro de este traslado.`
                    : `Esa caja abrió sin caja menor, así que no hay de dónde pudiera salir un sobrante: no podés registrar más de ${pesos(despachado)}.`);
            }

            // En un banco el traslado pasa a valer lo corregido y no hay parcial ni
            // excedente: el número del extracto ES el traslado. En una caja, en cambio, lo
            // que ampara el traslado nunca pasa de lo despachado y el resto es excedente.
            const valorFinal = corrige ? valorPedido : despachado;
            const aceptado   = rechaza ? 0 : (destinoEsCaja ? Math.min(valorPedido, despachado) : valorPedido);
            const excedente  = (rechaza || !destinoEsCaja) ? 0 : Math.max(0, valorPedido - despachado);
            const parcial    = !rechaza && destinoEsCaja && aceptado < despachado;

            // ── Textos por defecto ───────────────────────────────────────────
            const tienda   = tituloLista(tiendaOrigen?.nombreComercial || 'el punto de venta');
            const quienEnvio = empleadoEnvia
                ? tituloLista(`${empleadoEnvia.PrimerNombre} ${empleadoEnvia.PrimerApellido}`)
                : 'el operador';
            const nota = (observacion || '').trim();

            // Texto de la corrección bancaria. Va armado por el sistema y no lo escribe
            // nadie: es la explicación de por qué el traslado ya no vale lo que decía, y
            // tiene que decir lo mismo siempre, con los dos números a la vista.
            const notaCorreccion = corrige
                ? (valorPedido > despachado
                    ? `[Corrección] El punto de venta registró ${pesos(despachado)} y realmente se consignaron ${pesos(valorPedido)}. Se corrigió el traslado y su egreso al valor del comprobante: esos ${pesos(valorPedido - despachado)} sí salieron del cajón y no estaban registrados. El monto original queda en el paso de salida de esta bitácora.`
                    : `[Corrección] El punto de venta registró ${pesos(despachado)} y realmente se consignaron ${pesos(valorPedido)}. Se corrigió el traslado y su egreso al valor del comprobante: esos ${pesos(despachado - valorPedido)} nunca salieron del cajón y siguen en la tienda. El monto original queda en el paso de salida de esta bitácora.`)
                : null;

            const notaFinal = notaCorreccion || nota || (rechaza
                ? `${empleado.nombre} rechazó en 100% la transacción proveniente del ${tienda} trasladado por ${quienEnvio}`
                : parcial
                    ? `${empleado.nombre} aceptó solo ${pesos(aceptado)} de ${pesos(despachado)} de la transacción proveniente del ${tienda} trasladado por ${quienEnvio}`
                    : `${empleado.nombre} aceptó la transacción proveniente del ${tienda} trasladado por ${quienEnvio}`);

            // ── Movimiento en la cuenta destino ──────────────────────────────
            // Solo si entró plata. Un rechazo no genera movimiento: nada llegó, y un
            // movimiento en cero ensuciaría el libro sin decir nada.
            let idMovimiento = null;
            if (aceptado > 0) {
                const movimiento = await MovimientosCajasBancos.create({
                    idCajaBanco: idDestino,
                    idEmpleado:  empleado.idEmpleado,
                    tipo:        'ingreso',
                    valor:       aceptado,
                    fecha:       new Date(),
                    referencia:  traslado.codigoTraslado,
                    descripcion: notaFinal
                }, { transaction: t });
                idMovimiento = movimiento.idMovimiento;
                // `aceptado` ya vale lo corregido cuando el destino es una cuenta
                // bancaria: es el número del comprobante, que es el que tiene que
                // aparecer en el libro para poder conciliarlo contra el extracto.
            }

            // ── El sobrante, en su propio movimiento ─────────────────────────
            //
            // Aparte y no sumado al anterior: el movimiento del traslado tiene que valer
            // exactamente lo que la tienda despachó, o conciliar contra el extracto deja
            // de ser posible. El sobrante es otro hecho y va en otra línea, con una
            // observación que dice de dónde salió para que dentro de seis meses nadie
            // tenga que adivinar por qué entraron esos pesos sueltos.
            let idMovimientoExcedente = null;
            if (excedente > 0) {
                const movExcedente = await MovimientosCajasBancos.create({
                    idCajaBanco: idDestino,
                    idEmpleado:  empleado.idEmpleado,
                    tipo:        'ingreso',
                    valor:       excedente,
                    fecha:       new Date(),
                    referencia:  traslado.codigoTraslado,
                    descripcion: `Excedente del traslado ${traslado.codigoTraslado}: se despacharon ${pesos(despachado)} desde ${tienda} y se contaron ${pesos(despachado + excedente)}. Los ${pesos(excedente)} de diferencia salieron de la caja menor del punto de venta.`
                }, { transaction: t });
                idMovimientoExcedente = movExcedente.idMovimiento;
            }

            // ── El traslado ──────────────────────────────────────────────────
            // `update` con el estado en el WHERE y revisando filas afectadas: si otra
            // petición ganó la carrera entre el lock y esto, no se pisa su resultado.
            // Una corrección deja el traslado 'Recibido': entró completo lo que de verdad
            // se consignó. No es una controversia — no hay nada en disputa, había un
            // número mal escrito.
            const estadoFinal = rechaza ? 'Rechazado' : (parcial ? 'Controversia' : 'Recibido');
            const [filas] = await TrasladoEfectivo.update(
                {
                    estado:           estadoFinal,
                    idEmpleadoRecibe: empleado.idEmpleado,
                    idCajaBanco:      idDestino,
                    idMovimiento,
                    // En una caja `valorTraslado` NO se toca: sigue valiendo lo que el
                    // punto de venta registró y el sobrante se guarda al lado. En un banco
                    // sí se corrige, porque ahí el valor del comprobante es el único que
                    // existe y el registro anterior era simplemente un error de tecleo.
                    valorTraslado:    valorFinal,
                    valorExcedente:   excedente > 0 ? excedente : null,
                    idMovimientoExcedente
                },
                {
                    where: { idTrasladosEfectivo: idTraslado, estado: 'En Transito' },
                    transaction: t
                }
            );
            if (!filas) throw new ErrorDecision('El traslado cambió de estado mientras se resolvía. Volvé a abrirlo.');

            // ── Bitácora ─────────────────────────────────────────────────────
            await TrasladoEfectivoHistorial.create({
                idTrasladosEfectivo: idTraslado,
                idEmpleado:          empleado.idEmpleado,
                tipoTransaccion:     rechaza ? 'Rechazado' : (parcial ? 'Controversia' : 'Ingreso'),
                // Lo que efectivamente se movió: en un rechazo es el valor rechazado, que
                // es todo; en los otros dos, lo aceptado.
                valorTransaccion:    rechaza ? despachado : aceptado,
                observacion:         notaFinal
            }, { transaction: t });

            // El sobrante deja su propio paso. Es lo que alguien va a leer cuando se
            // pregunte por qué el cajón de esa tienda quedó corto ese día.
            if (excedente > 0) {
                await TrasladoEfectivoHistorial.create({
                    idTrasladosEfectivo: idTraslado,
                    idEmpleado:          empleado.idEmpleado,
                    tipoTransaccion:     'Excedente',
                    valorTransaccion:    excedente,
                    observacion:         `${empleado.nombre} contó ${pesos(despachado + excedente)} sobre ${pesos(despachado)} despachados desde ${tienda} por ${quienEnvio}. Los ${pesos(excedente)} de más se asentaron en un movimiento aparte de la misma cuenta y se descontaron del cajón del punto de venta.`
                }, { transaction: t });

                // ── El espejo en el punto de venta ───────────────────────────
                //
                // Del cajón salió el despachado MÁS el excedente, pero el egreso solo
                // registra el despachado. Sin esta segunda línea, el cuadre le pide al
                // operador un efectivo que ya no está y el faltante aparece sin causa.
                //
                // Va como egreso APARTE y no sumado al del traslado: así el traslado y su
                // egreso siguen valiendo lo mismo —que es lo que permite conciliarlos— y
                // el sobrante queda como un hecho propio, igual que del lado de la cuenta
                // destino, donde también entró en un movimiento separado.
                //
                // Y no se toca `cajaMenor`. La resta del cuadre reparte sola: mientras
                // haya ventas en efectivo sin entregar, el excedente sale de ahí y la base
                // queda intacta; recién cuando no alcanzan, el faltante llega a la base. Y
                // cada venta en efectivo posterior lo repone antes de volverse entregable,
                // porque sube el mismo número del que se resta.
                if (egresoDelTraslado && egresoDelTraslado.estado === 'pendiente') {
                    const refBase = egresoDelTraslado.referencia || traslado.codigoTraslado;
                    await Egresos.create({
                        idPuntoDeVenta:     traslado.idTiendaOrigen,
                        idEmpleado:         traslado.idEmpleadoEnvia,
                        idCajaTienda:       traslado.idCajaTienda,
                        valorEgreso:        excedente,
                        // Sufijo y no la misma referencia: dos filas idénticas en el
                        // listado no se pueden distinguir al reclamar por una de ellas.
                        referencia:         `${refBase}-EXC`.slice(0, 50),
                        descripcion:        `Excedente del traslado ${traslado.codigoTraslado}: salieron ${pesos(despachado + excedente)} del cajón y el traslado registraba ${pesos(despachado)}.`.slice(0, 255),
                        metodoPago:         'Efectivo',
                        idCajaBanco:        idDestino,
                        idTrasladoEfectivo: idTraslado,
                        tipo:               'Traslado',
                        estado:             'pendiente'
                    }, { transaction: t });
                    ajuste.aplicado = true;
                } else if (egresoDelTraslado) {
                    // El cuadre de ese turno ya está firmado: no se le agregan egresos.
                    ajuste.cajaCerrada = true;
                    await TrasladoEfectivoHistorial.create({
                        idTrasladosEfectivo: idTraslado,
                        idEmpleado:          empleado.idEmpleado,
                        tipoTransaccion:     'Controversia',
                        valorTransaccion:    excedente,
                        observacion:         `Los ${pesos(excedente)} de excedente no se descontaron del cajón de ${tienda}: el cuadre de ese turno ya estaba cerrado. Requiere ajuste manual.`
                    }, { transaction: t });
                }
            }

            // ── Qué pasa con el egreso que descontó el cajón ─────────────────
            //
            // El egreso baja a lo que el negocio REALMENTE recibió. Del punto de venta
            // salió, según sus propios registros, el valor despachado; pero a destino
            // llegó menos, y esa diferencia vuelve a ser responsabilidad del punto de
            // venta: es plata que reportó como enviada y que nadie recibió.
            //
            // El efecto es deliberado: el cuadre de esa caja queda corto por la
            // diferencia. Ese faltante ES el mensaje —el punto de venta tiene que
            // responder por él—, no un error del sistema. Por eso el motivo se anota
            // también en la descripción del egreso: sin eso, el vendedor ve un descuadre
            // sin explicación y no puede saber de dónde salió.
            //
            //   Rechazo total → egreso en 0: no salió nada, la plata sigue en la tienda.
            //   Parcial       → egreso = lo aceptado; la diferencia queda a cargo del PV.
            const devuelto = destinoEsCaja ? despachado - aceptado : 0;
            ajuste.devuelto = devuelto;

            // ── El egreso de una corrección bancaria ─────────────────────────
            //
            // Sube o baja hasta el valor del comprobante, que es lo que de verdad salió
            // del cajón. No es un cargo contra nadie: es el mismo hecho, bien anotado. Con
            // el egreso corregido el cuadre de ese turno cierra exacto — ni sobran los
            // pesos que nunca salieron, ni faltan los que salieron sin registrarse.
            if (corrige) {
                if (egresoDelTraslado && egresoDelTraslado.estado === 'pendiente') {
                    const marca = `[Corregido: se registró ${pesos(despachado)} y se consignaron ${pesos(valorPedido)}]`;
                    await egresoDelTraslado.update({
                        valorEgreso: valorPedido,
                        descripcion: `${egresoDelTraslado.descripcion ? egresoDelTraslado.descripcion + ' ' : ''}${marca}`.slice(0, 255)
                    }, { transaction: t });
                    ajuste.aplicado = true;
                } else if (egresoDelTraslado) {
                    // El cuadre de ese turno ya está firmado. Corregir el egreso cambiaría
                    // un cierre cerrado, así que no se toca y queda dicho en la bitácora.
                    ajuste.cajaCerrada = true;
                    await TrasladoEfectivoHistorial.create({
                        idTrasladosEfectivo: idTraslado,
                        idEmpleado:          empleado.idEmpleado,
                        tipoTransaccion:     'Controversia',
                        valorTransaccion:    Math.abs(valorPedido - despachado),
                        observacion:         `El egreso de ${tienda} no se corrigió: el cuadre de ese turno ya estaba cerrado. Sigue figurando por ${pesos(despachado)} cuando se consignaron ${pesos(valorPedido)}. Requiere ajuste manual.`
                    }, { transaction: t });
                }
            }

            if (devuelto > 0) {
                const egreso = egresoDelTraslado;

                if (egreso && egreso.estado === 'pendiente') {
                    // La caja del turno sigue abierta, así que el egreso todavía se puede
                    // ajustar al valor que el negocio recibió de verdad.
                    //
                    // Se BAJA el valor, nunca se borra la fila. EGRESOS no es `paranoid`,
                    // así que un destroy sería un DELETE físico de un registro financiero,
                    // y eso no se hace: el egreso existió y su rastro tiene que quedar. Un
                    // rechazo total lo deja en $0, y el cuadre lo lista con su motivo, que
                    // dice más que una línea que desapareció sin explicación.
                    const motivo = aceptado > 0
                        ? `[Controversia: se recibieron ${pesos(aceptado)} de ${pesos(despachado)}; los ${pesos(devuelto)} restantes quedan a cargo del punto de venta]`
                        : '[Traslado rechazado: el efectivo volvió al punto de venta]';
                    await egreso.update({
                        valorEgreso: aceptado,
                        descripcion: `${egreso.descripcion ? egreso.descripcion + ' ' : ''}${motivo}`.slice(0, 255)
                    }, { transaction: t });
                    ajuste.aplicado = true;
                } else if (egreso) {
                    // La caja ya cerró y su cuadre está firmado: no se toca. Queda
                    // anotado como un paso más de la bitácora, que es append-only y por
                    // lo tanto es evidencia.
                    ajuste.cajaCerrada = true;
                    await TrasladoEfectivoHistorial.create({
                        idTrasladosEfectivo: idTraslado,
                        idEmpleado:          empleado.idEmpleado,
                        tipoTransaccion:     'Controversia',
                        valorTransaccion:    devuelto,
                        observacion:         `${pesos(devuelto)} quedan a cargo de ${tienda}, pero el cuadre de ese turno ya está cerrado y no se modificó: esa plata figura como salida del punto de venta. Requiere ajuste manual en el cuadre.`
                    }, { transaction: t });
                }
            }

            return {
                estadoFinal, aceptado, despachado, devuelto, excedente, ajuste,
                corrige, valorCorregido: corrige ? valorPedido : null,
                idPuntoDeVenta: traslado.idTiendaOrigen,
                codigo: traslado.codigoTraslado,
                notaFinal
            };
        });

        // ── Avisos ───────────────────────────────────────────────────────────
        // Fuera de la transacción y en su propio try: un aviso que falle no puede tumbar
        // una decisión ya asentada ni dejar la respuesta sin enviar.
        try {
            broadcast('__ADMIN__', 'traslados_pendientes', await resumenPendientes());
            invalidarContadoresAdmin();

            // Al punto de venta, cuando lo que llegó no fue lo que salió —en cualquiera de
            // las dos direcciones—. Un 'Recibido' con excedente también avisa: al operador
            // le sobró plata en el fajo y tiene que saberlo ANTES de contar la base, o
            // cierra el turno sin entender por qué el fondo de cambio no da.
            if (resultado.estadoFinal !== 'Recibido' || resultado.excedente > 0 || resultado.corrige) {
                broadcast(resultado.idPuntoDeVenta, 'traslado_resuelto', {
                    idTraslado,
                    codigo:     resultado.codigo,
                    estado:     resultado.estadoFinal,
                    despachado: resultado.despachado,
                    aceptado:   resultado.aceptado,
                    devuelto:   resultado.devuelto,
                    excedente:  resultado.excedente,
                    corregido:  resultado.corrige ? resultado.valorCorregido : null,
                    // Dice si la caja de ese turno seguía abierta. Si sí, el egreso ya
                    // se ajustó y el faltante aparece solo en su cuadre; si ya había
                    // cerrado, hay que arreglarlo a mano y el operador debe saberlo.
                    ajusteAplicado: resultado.ajuste.aplicado,
                    observacion: resultado.notaFinal
                });
            }
        } catch (e) {
            console.error('decidirTrasladoEfectivo: aviso posterior falló', e);
        }

        return res.json({
            success: true,
            estado:     resultado.estadoFinal,
            aceptado:   resultado.aceptado,
            devuelto:   resultado.devuelto,
            excedente:  resultado.excedente,
            corregido:  resultado.corrige ? resultado.valorCorregido : null,
            despachado: resultado.despachado,
            codigo:     resultado.codigo,
            // El navegador abre el comprobante con el estado final.
            pdf: `/admin/bankentities/traslados/${idTraslado}/pdf`,
            avisoCajaCerrada: resultado.ajuste.cajaCerrada
        });

    } catch (e) {
        if (e instanceof ErrorDecision)
            return res.status(422).json({ success: false, mensaje: e.message });

        console.error('decidirTrasladoEfectivo:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo registrar la decisión.' });
    }
};

// GET /admin/bankentities/traslados/:idTraslado/pdf
// Sin filtro por tienda: el administrador ve los traslados de todas las sedes.
const getTrasladoPDFAdmin = async (req, res) => {
    try {
        const traslado = await buscarTrasladoParaPDF(req.params.idTraslado);
        if (!traslado) return res.status(404).send('Traslado no encontrado.');

        const buf = await generarPDFTraslado(traslado);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="traslado-${traslado.codigoTraslado}.pdf"`);
        res.setHeader('Content-Length', buf.length);
        return res.send(buf);
    } catch (e) {
        console.error('getTrasladoPDFAdmin:', e);
        return res.status(500).send('Error al generar el comprobante.');
    }
};

export {
    validarEmpleadoBancos,
    decidirTrasladoEfectivo,
    getTrasladoPDFAdmin
};
