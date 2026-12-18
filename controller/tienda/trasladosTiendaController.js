// Traslados de mercancía de la tienda: enviar, recibir, controversias, avisos y vencidos.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Traslados, DetalleTraslados, PuntosDeVenta, Pack, Stock, Empleados, InsidenciaTraslado, UserPermisos, PermisosAcciones, PermisosRecursos, TrasladoEfectivo, TrasladoEfectivoHistorial, MovimientosCajasBancos } from '../../models/index.js';
import { Op, literal } from 'sequelize';
import db from '../../config/bd.js';
import { broadcast } from '../../helpers/sseManager.js';
import { bloquearYValidarTraslado, bloquearPacksDeTienda, vaciarStockDePacks, detallesDelBody, filaDeTraslado, registrarEnvio, registrarRechazo, TrasladoRechazadoError, ACTOR_JOB_EXPIRADOS, segundosMaximosEnTransito, crearStockRow, recibirDevolucionTraslado, cargarDetalleTraslado, esOrigenProduccion } from '../../helpers/traslados.js';
import { broadcastEstadoTraslado, crearTraslado } from '../../helpers/trasladosTienda.js';
import { offsetDePagina, paginaPedida } from '../../helpers/helpers.js';

const getTraslados = async (req, res) => {
    return res.render('./tienda/traslados/getTraslados', {
        pagina: 'Traslados',
        currentPath: '/traslados'
    });
};

// ─── APIs JSON ───────────────────────────────────────────────────────────────

const getPendientesJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        const traslados = await Traslados.findAll({
            where: {
                [Op.or]: [{ idDestino: idPdv }, { idOrigen: idPdv }],
                estado: { [Op.in]: ['EN_TRANSITO', 'PENDIENTE'] }
            },
            include: [
                { model: PuntosDeVenta, as: 'origen',  attributes: ['nombreComercial'], required: false },
                { model: PuntosDeVenta, as: 'destino', attributes: ['nombreComercial'], required: false },
            ],
            order: [['fechaEnvio', 'DESC']]
        });
        return res.json({ success: true, traslados, idPdv });
    } catch (e) {
        console.error(e);
        return res.status(500).json({ success: false });
    }
};

const getHistorialJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const { busqueda = '', pagina = 1 } = req.query;
    const limite = parseInt(process.env.LIMIT_PER_PAGE) || 10;
    const offset = offsetDePagina(pagina, limite);

    try {
        let where = {
            [Op.or]: [{ idDestino: idPdv }, { idOrigen: idPdv }],
            estado: { [Op.in]: ['RECIBIDO', 'EN_CONTROVERSIA', 'ANULADO', 'DEVUELTO'] }
        };
        if (busqueda.trim()) {
            where.codigoTraslado = { [Op.like]: `%${busqueda.trim()}%` };
        }

        const { count, rows } = await Traslados.findAndCountAll({
            where,
            include: [
                { model: PuntosDeVenta, as: 'origen',  attributes: ['nombreComercial'], required: false },
                { model: PuntosDeVenta, as: 'destino', attributes: ['nombreComercial'], required: false },
            ],
            order: [
                [db.literal("CASE WHEN estado = 'EN_CONTROVERSIA' THEN 0 ELSE 1 END"), 'ASC'],
                ['fechaEnvio', 'DESC']
            ],
            limit: limite,
            offset,
            distinct: true
        });

        return res.json({
            success: true,
            traslados: rows,
            idPdv,
            totalPaginas: Math.ceil(count / limite),
            paginaActual: paginaPedida(pagina),
            total: count
        });
    } catch (e) {
        console.error(e);
        return res.status(500).json({ success: false });
    }
};

const getDetalleTrasladoJSON = async (req, res) => {
    try {
        const detalle = await cargarDetalleTraslado(req.params.idTraslado, { idPuntoDeVenta: req.idPuntoDeVenta });
        if (!detalle) return res.status(404).json({ success: false });
        return res.json({ success: true, traslado: detalle.traslado, historial: detalle.historial });
    } catch (e) {
        console.error(e);
        return res.status(500).json({ success: false });
    }
};

// ─── HELPER: verificar permiso de traslado ────────────────────────────────────
const _checkPermisoTraslado = async (codigoEmpleado, nombreAccion, idPdv = null) => {
    const empleado = await Empleados.findOne({
        where: { codigoEmpleado: codigoEmpleado.trim().toUpperCase() },
        attributes: ['idEmpleado', 'PrimerNombre', 'PrimerApellido', 'idUsuario', 'idPuntoDeVenta']
    });
    if (!empleado) return { ok: false, mensaje: 'Código de empleado no encontrado.' };
    if (!empleado.idUsuario) return { ok: false, mensaje: 'El empleado no tiene cuenta de usuario.' };
    if (idPdv && empleado.idPuntoDeVenta !== idPdv) {
        return { ok: false, mensaje: 'El empleado no pertenece a esta tienda.' };
    }

    const [recurso, accion] = await Promise.all([
        PermisosRecursos.findOne({ where: { nombreRecurso: 'Traslados', tipo: 'vendedor' }, attributes: ['idRecurso'], raw: true }),
        PermisosAcciones.findOne({ where: { nombreAccion: nombreAccion }, attributes: ['idAccion'], raw: true })
    ]);
    if (!recurso || !accion) return { ok: false, mensaje: 'Configuración de permisos inválida.' };

    const permiso = await UserPermisos.findOne({
        where: { idUsuario: empleado.idUsuario, idRecurso: recurso.idRecurso, idAccion: accion.idAccion }
    });
    if (!permiso) return { ok: false, mensaje: `El empleado no tiene permiso (${nombreAccion}) para traslados.` };

    return { ok: true, empleado };
};

// ─── ACEPTAR TRASLADO ────────────────────────────────────────────────────────

const aceptarTrasladoAPI = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { idTraslado, codigoEmpleado, items } = req.body;
    // items: [{ idDetalleTraslado, idPack, cantidadOriginal, cantidadAceptada, aceptado, razon }]

    if (!idTraslado || !codigoEmpleado || !Array.isArray(items) || !items.length) {
        return res.status(400).json({ success: false, mensaje: 'Datos incompletos.' });
    }

    const empleado = req.empleadoVerificado;

    const t = await db.transaction();
    let traslado, nuevoEstado;
    try {
        // Con la fila bloqueada, dos aceptaciones simultáneas (o una aceptación y el job de
        // expirados) se serializan: la segunda encuentra el estado ya cambiado y se rechaza.
        const bloqueado = await bloquearYValidarTraslado(idTraslado, ['EN_TRANSITO'], t);
        traslado = bloqueado.traslado;

        if (traslado.idDestino !== idPdv) {
            throw new TrasladoRechazadoError('Solo la tienda destino puede recibir este traslado.', {
                status: 403, auditoria: filaDeTraslado(traslado, bloqueado.detalles[0])
            });
        }

        // Todo se valida antes de la primera escritura.
        const lineas = detallesDelBody(traslado, bloqueado.detalles, items).map(({ item, detalle }) => {
            // Desmarcar el ítem es rechazarlo entero. La pantalla deja la cantidad en lo enviado,
            // y tomarla tal cual le sumaba al destino el stock de lo que estaba rechazando.
            const cantAceptada = item.aceptado ? Number(item.cantidadAceptada) : 0;
            if (!Number.isInteger(cantAceptada) || cantAceptada < 0 || cantAceptada > detalle.cantidad) {
                throw new TrasladoRechazadoError(
                    `El ítem #${detalle.idDetalleTraslado} no puede recibir ${item.cantidadAceptada} de ${detalle.cantidad} enviadas.`,
                    { auditoria: filaDeTraslado(traslado, detalle) }
                );
            }
            return { item, detalle, cantAceptada, aceptado: cantAceptada === detalle.cantidad };
        });

        nuevoEstado = lineas.some(l => !l.aceptado) ? 'EN_CONTROVERSIA' : 'RECIBIDO';

        await traslado.update({
            estado: nuevoEstado,
            idUsuarioRecibe: empleado.idEmpleado,
            fechaRecepcion: new Date()
        }, { transaction: t });

        for (const { item, detalle, cantAceptada, aceptado } of lineas) {
            const cantOriginal = detalle.cantidad;

            const updateDetalle = { estado: aceptado ? 'RECIBIDO' : 'CONTROVERSIA' };
            if (!aceptado) updateDetalle.cantidadControversia = cantOriginal - cantAceptada;
            await detalle.update(updateDetalle, { transaction: t });

            await InsidenciaTraslado.create({
                idTraslado:        traslado.idTraslado,
                idDetalleTraslado: detalle.idDetalleTraslado,
                idEmpleado:        empleado.idEmpleado,
                razonInsidencia:   aceptado
                    ? `RECIBIDO: ${cantAceptada}/${cantOriginal} uds`
                    : (item.razon || 'Sin descripción'),
                cantidadOriginal:  cantOriginal,
                cantidadAceptada:  cantAceptada,
                resuelta:          aceptado ? 'si' : 'no'
            }, { transaction: t });

            if (cantAceptada > 0) {
                await crearStockRow(traslado.idDestino, { idPack: detalle.idPack, idProducto: detalle.idProducto }, cantAceptada, t);
            }
        }

        await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        if (e instanceof TrasladoRechazadoError) {
            await registrarRechazo(e, { idEmpleado: empleado.idEmpleado, accion: 'aceptar' });
            return res.status(e.status).json({ success: false, mensaje: e.message });
        }
        console.error('Error al aceptar traslado:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }

    try {
        await broadcastEstadoTraslado(traslado.idDestino, traslado.idOrigen);
    } catch (e) {
        console.error('aceptarTrasladoAPI [notificación post-commit]:', e);
    }
    return res.json({ success: true, estado: nuevoEstado });
};

const getDestinosJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    try {
        const destinos = await PuntosDeVenta.findAll({
            where: { idPuntoDeVenta: { [Op.ne]: idPdv || '' } },
            attributes: ['idPuntoDeVenta', 'nombreComercial', 'tipo'],
            order: [['nombreComercial', 'ASC']]
        });
        return res.json(destinos);
    } catch (e) {
        return res.status(500).json([]);
    }
};

const trasladarDesdeStoreAPI = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { packs, idDestino, codigoEmpleado, notas } = req.body;

    if (!idDestino || !codigoEmpleado || !Array.isArray(packs) || !packs.length) {
        return res.status(400).json({ success: false, mensaje: 'Datos incompletos.' });
    }

    const empleado = req.empleadoVerificado;

    const t = await db.transaction();
    let traslado, nuevoCodigo;
    try {
        const { packs: recordsPacks } = await bloquearPacksDeTienda(packs, idPdv, t);

        ({ traslado, codigo: nuevoCodigo } = await crearTraslado(idPdv, idDestino, empleado.idEmpleado, notas, t));

        for (const pack of recordsPacks) {
            const detalle = await DetalleTraslados.create({
                idTraslado: traslado.idTraslado,
                idPack:     pack.idPack,
                cantidad:   1
            }, { transaction: t });
            await pack.update({ estado: 'TRASLADADO' }, { transaction: t });
            const movidas = await vaciarStockDePacks([pack.idPack], idPdv, t);
            if (movidas === 0) {
                throw new TrasladoRechazadoError(`El paquete ${pack.codigoEtiqueta} dejó de estar disponible en esta tienda.`, {
                    status: 409, idsPack: [pack.idPack]
                });
            }
            await registrarEnvio(t, {
                traslado, detalle, idEmpleado: empleado.idEmpleado,
                descripcion: `pack ${pack.codigoEtiqueta || pack.idPack}`
            });
        }

        await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        if (e instanceof TrasladoRechazadoError) {
            await registrarRechazo(e, { idEmpleado: empleado.idEmpleado, accion: 'trasladar packs desde tienda' });
            return res.status(e.status).json({ success: false, mensaje: e.message });
        }
        console.error('trasladarDesdeStoreAPI:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }

    try {
        await broadcastEstadoTraslado(idDestino);
    } catch (e) {
        console.error('trasladarDesdeStoreAPI [notificación post-commit]:', e);
    }
    return res.json({ success: true, idTraslado: traslado.idTraslado, codigo: nuevoCodigo });
};

// ─── RESOLVER CONTROVERSIA ───────────────────────────────────────────────────

const resolverControversiaAPI = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { idTraslado, codigoEmpleado } = req.body;

    if (!idTraslado || !codigoEmpleado) {
        return res.status(400).json({ success: false, mensaje: 'Datos incompletos.' });
    }

    const empleado = req.empleadoVerificado;

    const t = await db.transaction();
    let traslado;
    try {
        traslado = await recibirDevolucionTraslado(idTraslado, {
            empleado,
            // Lo que vuelve a producción lo recibe la administración (/admin/traslados):
            // antes cualquier tienda, incluida la que lo rechazó, podía darlo por recibido.
            validarReceptor: (tr) => {
                if (esOrigenProduccion(tr.idOrigen)) return 'La devolución de un traslado de producción la recibe la administración.';
                if (tr.idOrigen !== idPdv) return 'Solo el punto de origen puede recibir esta devolución.';
                return null;
            }
        }, t);
        await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        if (e instanceof TrasladoRechazadoError) {
            await registrarRechazo(e, { idEmpleado: empleado.idEmpleado, accion: 'resolver controversia' });
            return res.status(e.status).json({ success: false, mensaje: e.message });
        }
        console.error('Error al resolver controversia:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }

    try {
        await broadcastEstadoTraslado(traslado.idDestino, idPdv);
    } catch (e) {
        console.error('resolverControversiaAPI [notificación post-commit]:', e);
    }
    return res.json({ success: true });
};

// ─── CREAR TRASLADO DE UNIDADES SUELTAS ──────────────────────────────────────
const crearTrasladoSueltos = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { items, idDestino, codigoEmpleado, notas } = req.body;

    if (!idDestino || !codigoEmpleado || !Array.isArray(items) || !items.length) {
        return res.status(400).json({ success: false, mensaje: 'Datos incompletos.' });
    }

    const empleado = req.empleadoVerificado;

    const t = await db.transaction();
    try {
        for (const item of items) {
            const cantSolicitada = parseInt(item.cantidad);
            if (!item.idProducto || cantSolicitada <= 0) {
                await t.rollback();
                return res.status(400).json({ success: false, mensaje: 'Ítem inválido.' });
            }

            const stockRows = await Stock.findAll({
                where: { idProducto: item.idProducto, idPuntoVenta: idPdv, cantidadExistente: { [Op.gt]: 0 } },
                order: [['createdAt', 'ASC']],
                lock: t.LOCK.UPDATE,
                transaction: t
            });

            const totalDisponible = stockRows.reduce((sum, s) => sum + parseFloat(s.cantidadExistente), 0);
            if (totalDisponible < cantSolicitada) {
                await t.rollback();
                return res.status(400).json({
                    success: false,
                    mensaje: `Stock insuficiente para SKU ${item.sku || item.idProducto}. Disponible: ${totalDisponible}, solicitado: ${cantSolicitada}.`
                });
            }

            let restante = cantSolicitada;
            for (const row of stockRows) {
                if (restante <= 0) break;
                const disponible = parseFloat(row.cantidadExistente);
                if (disponible <= restante) {
                    await row.update({ cantidadExistente: 0 }, { transaction: t });
                    restante -= disponible;
                } else {
                    await row.update({ cantidadExistente: disponible - restante }, { transaction: t });
                    restante = 0;
                }
            }
        }

        const { traslado, codigo: nuevoCodigo } = await crearTraslado(idPdv, idDestino, empleado.idEmpleado, notas, t);

        for (const item of items) {
            const cant = parseInt(item.cantidad);
            const detalle = await DetalleTraslados.create({
                idTraslado: traslado.idTraslado,
                idPack:     null,
                idProducto: item.idProducto,
                cantidad:   cant
            }, { transaction: t });
            await InsidenciaTraslado.create({
                idTraslado:        traslado.idTraslado,
                idDetalleTraslado: detalle.idDetalleTraslado,
                idEmpleado:        empleado.idEmpleado,
                razonInsidencia:   `ENVIADO: ${cant} uds`,
                cantidadOriginal:  cant,
                cantidadAceptada:  cant,
                resuelta:          'si'
            }, { transaction: t });
        }

        await t.commit();

        const pendientes = await broadcastEstadoTraslado(idDestino);
        broadcast(idDestino, 'new_traslado', { codigo: nuevoCodigo, pendientes });

        return res.json({ success: true, idTraslado: traslado.idTraslado, codigo: nuevoCodigo });
    } catch (e) {
        // El try tiene trabajo después del commit: si algo falla ahí, la transacción ya está
        // cerrada y un rollback lanzaría otro error, dejando la petición sin respuesta.
        if (!t.finished) await t.rollback().catch(() => {});
        console.error('crearTrasladoSueltos:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

// ─── AVISOS DE TRASLADOS RESUELTOS SIN ENTRAR COMPLETOS ──────────────────────
//
// El aviso viaja por SSE en el momento, pero un evento SSE se pierde si el navegador no
// está abierto: el administrador resuelve a las ocho de la noche y el operador, que ya se
// fue, nunca se entera de que le quedó un faltante a cargo. Estos dos endpoints hacen que
// el aviso sobreviva a eso — `avisoVistoEn` nulo significa "todavía no lo vio".

// Un traslado 'Recibido' no tiene nada que avisar: entró completo.
// Qué traslados tienen algo que avisarle al punto de venta.
//
// No alcanza con el estado: un traslado que llegó con EXCEDENTE queda 'Recibido' —lo que
// la tienda mandó sí entró completo— y aun así hay algo que contar, porque en el fajo se
// fue plata de la caja menor y el operador va a encontrar el fondo de cambio corto al
// cerrar. Por eso la condición es "estado que no cuadró O hubo excedente".
const _whereAvisoPendiente = (idPdv) => ({
    idTiendaOrigen: idPdv,
    avisoVistoEn: null,
    [Op.or]: [
        { estado: { [Op.in]: ['Rechazado', 'Controversia'] } },
        { valorExcedente: { [Op.gt]: 0 } },
        // Corrección bancaria: el traslado quedó 'Recibido' pero por un valor distinto al
        // que la tienda registró al despachar, y su egreso cambió con él. El operador
        // tiene que enterarse porque es su cuadre el que se movió.
        //
        // Se detecta comparando el valor actual contra el que quedó en el paso de salida
        // —que es append-only y guarda para siempre lo que se registró originalmente—, y
        // no buscando un texto en la observación: un cambio de redacción no puede apagar
        // un aviso.
        literal(`EXISTS (SELECT 1 FROM TRASLADO_EFECTIVO_HISTORIAL h
                         WHERE h.idTrasladosEfectivo = TRASLADO_EFECTIVO.idTrasladosEfectivo
                           AND h.tipoTransaccion = 'Salida'
                           AND h.valorTransaccion <> TRASLADO_EFECTIVO.valorTraslado)`)
    ]
});

// GET /store/traslados/avisos
const getAvisosTraslado = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        const filas = await TrasladoEfectivo.findAll({
            where: _whereAvisoPendiente(idPdv),
            attributes: ['idTrasladosEfectivo', 'codigoTraslado', 'estado', 'valorTraslado', 'valorExcedente', 'idMovimiento'],
            include: [{ model: MovimientosCajasBancos, as: 'movimiento', attributes: ['valor'], required: false }],
            // El más viejo primero: se muestran en el orden en que ocurrieron.
            order: [['updatedAt', 'ASC']]
        });

        // La observación con la que se resolvió es el último paso de la bitácora. Se piden
        // todas juntas, no una por traslado.
        const ids = filas.map(f => f.idTrasladosEfectivo);
        const notas = {};
        if (ids.length) {
            const pasos = await TrasladoEfectivoHistorial.findAll({
                where: {
                    idTrasladosEfectivo: { [Op.in]: ids },
                    // 'Ingreso' entra por la corrección bancaria, que deja su explicación
                    // ahí. No arrastra ruido: un traslado aceptado sin novedad nunca
                    // aparece en esta lista.
                    tipoTransaccion: { [Op.in]: ['Rechazado', 'Controversia', 'Excedente', 'Ingreso'] }
                },
                attributes: ['idTrasladosEfectivo', 'observacion'],
                order: [['idTransaccion', 'ASC']],
                raw: true
            });
            for (const p of pasos) notas[p.idTrasladosEfectivo] = p.observacion;
        }

        return res.json({
            success: true,
            avisos: filas.map(t => {
                const despachado = Math.round(parseFloat(t.valorTraslado) || 0);
                const aceptado   = Math.round(parseFloat(t.movimiento?.valor) || 0);
                return {
                    idTraslado:  t.idTrasladosEfectivo,
                    codigo:      t.codigoTraslado,
                    estado:      t.estado,
                    despachado,
                    aceptado,
                    devuelto:    despachado - aceptado,
                    excedente:   Math.round(parseFloat(t.valorExcedente) || 0),
                    // El aviso guardado no sabe cuál fue el valor original —vive en la
                    // bitácora— y no lo necesita: el texto de la corrección ya lo dice.
                    corregido:   null,
                    // Un aviso guardado se muestra al entrar, cuando la caja de aquel
                    // turno ya no es la de hoy. Se dice sin prometer un ajuste automático
                    // que a esta altura ya no puede ocurrir.
                    ajusteAplicado: false,
                    observacion: notas[t.idTrasladosEfectivo] || null
                };
            })
        });
    } catch (e) {
        console.error('getAvisosTraslado:', e);
        return res.status(500).json({ success: false });
    }
};

// POST /store/traslados/avisos/visto
//
// Marca uno o todos como vistos. El `where` incluye `avisoVistoEn: null` para que dos
// pestañas confirmando a la vez no se pisen la fecha: gana la primera y la segunda no
// afecta filas, que es lo correcto — la hora del aviso es cuándo lo vio, no cuándo hizo
// el último clic.
const marcarAvisoTrasladoVisto = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const { idTraslado } = req.body;

    try {
        const where = _whereAvisoPendiente(idPdv);
        if (idTraslado) where.idTrasladosEfectivo = idTraslado;

        const [filas] = await TrasladoEfectivo.update({ avisoVistoEn: new Date() }, { where });
        return res.json({ success: true, marcados: filas });
    } catch (e) {
        console.error('marcarAvisoTrasladoVisto:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── VERIFICAR TRASLADOS EXPIRADOS (llamado periódicamente) ──────────────────
const verificarTrasladosExpirados = async () => {
    try {
        const maxSegundos = segundosMaximosEnTransito();
        const corte       = new Date(Date.now() - maxSegundos * 1000);

        // Lista de candidatos, sin lock: el estado real se decide adentro, con la fila bloqueada.
        // PENDIENTE no lo asigna ningún flujo; incluirlo solo generaría rechazos cada 15 minutos.
        const expirados = await Traslados.findAll({
            where: { estado: 'EN_TRANSITO', fechaEnvio: { [Op.lt]: corte } },
            attributes: ['idTraslado']
        });

        for (const { idTraslado } of expirados) {
            const t = await db.transaction();
            let devuelto = null;
            try {
                const { traslado, detalles } = await bloquearYValidarTraslado(idTraslado, ['EN_TRANSITO'], t);

                for (const detalle of detalles) {
                    if (detalle.idPack) {
                        await Stock.update(
                            { cantidadExistente: db.literal('cantidadOriginal'), estadoInterno: 'CERRADO' },
                            { where: { idPack: detalle.idPack, idPuntoVenta: traslado.idOrigen }, transaction: t }
                        );
                        await Pack.update(
                            { estado: 'EMPACADO' },
                            { where: { idPack: detalle.idPack }, transaction: t }
                        );
                    } else if (detalle.idProducto) {
                        await crearStockRow(traslado.idOrigen, { idProducto: detalle.idProducto }, detalle.cantidad, t);
                    }
                    await InsidenciaTraslado.create({
                        idTraslado:        traslado.idTraslado,
                        idDetalleTraslado: detalle.idDetalleTraslado,
                        idEmpleado:        ACTOR_JOB_EXPIRADOS,
                        razonInsidencia:   `DEVUELTO: traslado expirado automáticamente tras ${Math.round(maxSegundos / 3600)}h sin aceptar (job verificarTrasladosExpirados)`,
                        cantidadOriginal:  detalle.cantidad,
                        cantidadAceptada:  detalle.cantidad,
                        resuelta:          'si'
                    }, { transaction: t });
                }

                await traslado.update({ estado: 'DEVUELTO' }, { transaction: t });
                await t.commit();
                devuelto = traslado;
            } catch (e) {
                if (!t.finished) await t.rollback().catch(() => {});
                if (e instanceof TrasladoRechazadoError) {
                    await registrarRechazo(e, { idEmpleado: ACTOR_JOB_EXPIRADOS, accion: 'devolución automática' });
                } else {
                    console.error('verificarTrasladosExpirados traslado', idTraslado, e);
                }
            }

            if (devuelto) {
                try {
                    broadcast(devuelto.idOrigen, 'traslado_devuelto', {
                        idTraslado: devuelto.idTraslado,
                        codigo:     devuelto.codigoTraslado
                    });
                } catch (e) {
                    console.error('verificarTrasladosExpirados [notificación post-commit]:', e);
                }
            }
        }
    } catch (e) {
        console.error('verificarTrasladosExpirados:', e);
    }
};

// ─── TRASLADO DESDE PERFIL DE PRODUCTO ──────────────────────────────────────

const validarEmpleadoTraslado = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    const { codigo, accion = 'CREATE' } = req.query;
    if (!codigo) return res.status(400).json({ success: false });

    try {
        const check = await _checkPermisoTraslado(codigo, accion, idPdv);
        if (!check.ok) return res.json({ success: false, mensaje: check.mensaje });
        const { empleado } = check;
        return res.json({ success: true, nombre: `${empleado.PrimerNombre} ${empleado.PrimerApellido}` });
    } catch (e) {
        console.error('validarEmpleadoTraslado:', e);
        return res.status(500).json({ success: false });
    }
};

const trasladarDesdePerfil = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta.' });

    const { idProducto, cantidad, idDestino, codigoEmpleado } = req.body;

    if (!idProducto || !cantidad || !idDestino || !codigoEmpleado) {
        return res.status(400).json({ success: false, mensaje: 'Datos incompletos.' });
    }

    // Delega a crearTrasladoSueltos que ya valida permiso CREATE
    req.body.items = [{ idProducto, cantidad: parseInt(cantidad) }];
    return crearTrasladoSueltos(req, res);
};

// ── API: alertas de traslados — entrantes (destino = yo) y salientes sin aceptar (origen = yo) ──
const getTrasladosAlertaJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        const maxTime = segundosMaximosEnTransito();
        const ahora   = Date.now();

        const [entrantes, salientes] = await Promise.all([
            Traslados.findAll({
                where: { idDestino: idPdv, estado: 'EN_TRANSITO' },
                include: [
                    { model: PuntosDeVenta,    as: 'origen',  attributes: ['nombreComercial'], required: false },
                    { model: DetalleTraslados, as: 'items',   attributes: ['cantidad'] }
                ],
                order: [['fechaEnvio', 'ASC']]
            }),
            Traslados.findAll({
                where: { idOrigen: idPdv, estado: 'EN_TRANSITO' },
                include: [
                    { model: PuntosDeVenta,    as: 'destino', attributes: ['nombreComercial'], required: false },
                    { model: DetalleTraslados, as: 'items',   attributes: ['cantidad'] }
                ],
                order: [['fechaEnvio', 'ASC']]
            })
        ]);

        const mapear = (t, esOrigen) => {
            const totalItems            = (t.items || []).reduce((s, i) => s + (parseInt(i.cantidad) || 0), 0);
            const segundosTranscurridos = Math.floor((ahora - new Date(t.fechaEnvio).getTime()) / 1000);
            const fraccion              = Math.min(segundosTranscurridos / maxTime, 1);
            const nivel                 = fraccion < 1 / 3 ? 'verde' : fraccion < 2 / 3 ? 'naranja' : 'rojo';
            const contraparte           = esOrigen
                ? (t.destino?.nombreComercial || '—')
                : (t.origen?.nombreComercial  || '—');
            return { idTraslado: t.idTraslado, codigo: t.codigoTraslado, contraparte, fechaEnvio: t.fechaEnvio, segundosTranscurridos, totalItems, nivel, esOrigen };
        };

        const traslados = [
            ...entrantes.map(t => mapear(t, false)),
            ...salientes.map(t => mapear(t, true))
        ];

        return res.json({ success: true, traslados, maxTime });
    } catch (e) {
        console.error('getTrasladosAlertaJSON:', e);
        return res.status(500).json({ success: false });
    }
};

export {
    getTraslados,
    getPendientesJSON,
    getHistorialJSON,
    getDetalleTrasladoJSON,
    aceptarTrasladoAPI,
    getDestinosJSON,
    trasladarDesdeStoreAPI,
    resolverControversiaAPI,
    crearTrasladoSueltos,
    getAvisosTraslado,
    marcarAvisoTrasladoVisto,
    verificarTrasladosExpirados,
    validarEmpleadoTraslado,
    trasladarDesdePerfil,
    getTrasladosAlertaJSON
};
