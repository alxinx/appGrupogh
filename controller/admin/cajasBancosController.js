// Cajas y bancos: alta, edición, perfil con su libro de movimientos y movimientos manuales.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { validationResult } from 'express-validator';
import { uuidV7 } from '../../helpers/uuidV7.js';
import db from '../../config/bd.js';
import { RegimenFacturacion, Documentacion, Empleados, CajasYBancos, MovimientosCajasBancos } from '../../models/index.js';
import { listarPendientesDeCuenta } from '../../helpers/trasladosPendientes.js';
import { buscarEntidadFinanciera, TIPO_CUENTA_POR_TIPO_ENTIDAD } from '../../helpers/catalogos.js';
import { montoPositivo } from '../../helpers/helpers.js';
import { Op, fn, col } from 'sequelize';
import { subirComprobantes, borrarComprobantes, urlComprobante } from '../../helpers/comprobantesMovimiento.js';
import { listarSubcuentasPuc, subcuentaPucValida, MENSAJE_PUC_REQUERIDA, INCLUDE_PUC, etiquetaPuc } from '../../helpers/pucEgresos.js';
import { crearTirilla, fmtCOP, fmtFecha, fmtHora } from '../../helpers/tirilla.js';
import { SUMA_CON_SIGNO, despuesDe, filtrosLibro } from '../../helpers/libroCuenta.js';

// ─── COMPROBANTE DE UN MOVIMIENTO DE CAJA O BANCO ────────────────────────────
// GET /admin/bankentities/movimientos/:idMovimiento/tirilla
//
// El papel de la ENTRADA (o salida) de dinero en la cuenta, distinto del comprobante de
// abono: ése documenta lo que el cliente entregó contra su deuda, éste documenta que esa
// plata quedó asentada en el libro de una caja o un banco. Un abono genera los dos.
//
// Sirve para cualquier fila de MOVIMIENTOS_CAJAS_BANCOS, la haya creado un abono o el
// formulario manual del perfil de la cuenta.
const getTirillaMovimientoCuenta = async (req, res) => {
    const { idMovimiento } = req.params;
    try {
        const mov = await MovimientosCajasBancos.findByPk(idMovimiento, {
            include: [
                { model: CajasYBancos, as: 'cajaBanco', attributes: ['nombreCajaBanco', 'tipo', 'referencia'] },
                { model: Empleados, as: 'empleado', attributes: ['PrimerNombre', 'PrimerApellido', 'codigoEmpleado'] }
            ]
        });
        if (!mov) return res.status(404).json({ success: false, mensaje: 'Movimiento no encontrado.' });

        const regimen = await RegimenFacturacion.findOne();
        const esIngreso = mov.tipo === 'ingreso';
        const empleado = mov.empleado
            ? `${mov.empleado.PrimerNombre || ''} ${mov.empleado.PrimerApellido || ''}`.trim()
            : null;

        // La descripción envuelve, así que su alto depende del largo del texto.
        const lineasDesc = Math.ceil((mov.descripcion || '').length / 42) || 1;
        const alto = 275 + lineasDesc * 10 + (empleado ? 11 : 0) + (mov.referencia ? 11 : 0);

        const { doc, CW, MARGEN, hr, rowKV, centrado, cabecera, pieFirma } = crearTirilla({ alto });

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="movimiento-${idMovimiento}.pdf"`);
        doc.pipe(res);

        cabecera({
            regimen,
            titulo: esIngreso ? 'COMPROBANTE DE INGRESO' : 'COMPROBANTE DE EGRESO',
            fecha: mov.fecha
        });

        rowKV('Cuenta:', mov.cajaBanco?.nombreCajaBanco || '—');
        rowKV('Tipo de cuenta:', mov.cajaBanco?.tipo || '—');
        if (mov.cajaBanco?.referencia) rowKV('Nº de cuenta:', mov.cajaBanco.referencia);
        if (mov.referencia) rowKV('Referencia:', mov.referencia);
        if (empleado) rowKV('Registró:', empleado);
        doc.moveDown(0.2); hr();

        // El monto es lo que se busca de un vistazo, así que va grande y en el color del
        // sentido del movimiento: verde entra, rojo sale.
        centrado(esIngreso ? 'ENTRA A LA CUENTA' : 'SALE DE LA CUENTA', { size: 6.5 });
        doc.moveDown(0.2);
        centrado(fmtCOP(parseFloat(mov.valor)), { size: 14, negrita: true, color: esIngreso ? '#12a370' : '#dc2626' });
        doc.moveDown(0.5); hr();

        if (mov.descripcion) {
            doc.font('Helvetica-Bold').fontSize(6.5).text('Concepto:', MARGEN, doc.y);
            doc.font('Helvetica').fontSize(6.5).text(mov.descripcion, MARGEN, doc.y, { width: CW });
            doc.moveDown(0.4); hr();
        }

        // El asiento es dato de auditoría: cuándo se anotó, que no siempre es cuándo pasó.
        centrado(`Asentado el ${fmtFecha(mov.createdAt)} ${fmtHora(mov.createdAt)}`, { size: 5.5 });
        pieFirma({ etiqueta: 'Registra:', quien: 'registra' });

        doc.end();
    } catch (error) {
        console.error('getTirillaMovimientoCuenta:', error);
        if (res.headersSent) return res.end();
        return res.status(500).json({ success: false, mensaje: 'Error al generar el comprobante.' });
    }
};

// ─── PERFIL DE UNA CAJA O BANCO ──────────────────────────────────────────────

// Cuántos movimientos trae cada página del listado.
const MOVIMIENTOS_POR_PAGINA = 15;

/**
 * El libro se ordena y se pagina por `fecha` (cuándo ocurrió el movimiento), no por
 * `createdAt` (cuándo se asentó): un depósito del viernes registrado el lunes tiene que
 * aparecer donde va, y el saldo corrido tiene que acompañarlo.
 *
 * `fecha` admite empates, así que NO es un orden total por sí sola. El desempate es
 * `idMovimiento`, que es único. Sin ese segundo criterio MySQL no garantiza el orden de
 * las filas empatadas entre una consulta y la siguiente, y con paginación por cursor eso
 * significa filas repetidas o saltadas.
 */
const ORDEN_LIBRO = [['fecha', 'DESC'], ['idMovimiento', 'DESC']];

// El cursor es la posición completa en ese orden: "<epoch>.<idMovimiento>". Solo con la
// fecha no alcanzaría para desempatar, y solo con el id no se sabría dónde entrar.
const armarCursor = (m) => `${new Date(m.fecha).getTime()}.${m.idMovimiento}`;

const leerCursor = (cursor) => {
    if (!cursor) return null;
    const corte = String(cursor).indexOf('.');
    if (corte < 1) return null;
    const ms = Number(String(cursor).slice(0, corte));
    const id = String(cursor).slice(corte + 1);
    if (!Number.isFinite(ms) || !id) return null;
    return { fecha: new Date(ms), idMovimiento: id };
};

// "Estrictamente antes que el cursor" en el orden (fecha DESC, id DESC), y su inverso.
// Escrito como OR de dos ramas porque MySQL no aprovecha el índice con una comparación
// de tuplas en Sequelize.
const antesDe = ({ fecha, idMovimiento }) => ({
    [Op.or]: [
        { fecha: { [Op.lt]: fecha } },
        { fecha, idMovimiento: { [Op.lt]: idMovimiento } }
    ]
});

/**
 * Movimientos de una cuenta, paginados por cursor (keyset).
 *
 * No usa OFFSET: este listado crece sin techo y con OFFSET la base tiene que descartar
 * todas las filas anteriores para llegar a la página pedida, así que la página 500 cuesta
 * mucho más que la 1. Además, si entra un movimiento nuevo mientras alguien pagina, el
 * OFFSET se corre y se saltan o repiten filas.
 */
const listarMovimientosCuenta = async (idCajaBanco, { cursor = null, desde = null, hasta = null, tipo = null } = {}) => {
    const where = filtrosLibro(idCajaBanco, { desde, hasta, tipo });

    // Se pide una fila de más para saber si hay página siguiente sin contar el total.
    const posicion = leerCursor(cursor);
    const filtroPagina = posicion ? { ...where, ...antesDe(posicion) } : where;
    const filas = await MovimientosCajasBancos.findAll({
        where: filtroPagina,
        include: [{ model: Empleados, as: 'empleado', attributes: ['PrimerNombre', 'PrimerApellido'], required: false }, INCLUDE_PUC],
        order: ORDEN_LIBRO,
        limit: MOVIMIENTOS_POR_PAGINA + 1
    });

    const hayMas = filas.length > MOVIMIENTOS_POR_PAGINA;
    const pagina = hayMas ? filas.slice(0, MOVIMIENTOS_POR_PAGINA) : filas;

    // Comprobantes de toda la página en UNA consulta, no una por movimiento: con 15 filas
    // por página, hacerlo dentro del map serían 15 idas a la base por cada scroll.
    const adjuntosPorMovimiento = new Map();
    if (pagina.length) {
        const docs = await Documentacion.findAll({
            where: {
                pertenece: 'transacciones_bancarias',
                idPropietario: { [Op.in]: pagina.map(m => m.idMovimiento) }
            },
            attributes: ['idDocumento', 'idPropietario', 'nombreDocumento', 'formato', 'keyName'],
            order: [['idDocumento', 'ASC']],
            raw: true
        });
        for (const d of docs) {
            if (!adjuntosPorMovimiento.has(d.idPropietario)) adjuntosPorMovimiento.set(d.idPropietario, []);
            adjuntosPorMovimiento.get(d.idPropietario).push({
                idDocumento:     d.idDocumento,
                nombreDocumento: d.nombreDocumento,
                formato:         d.formato,
                url:             `${process.env.R2_PUBLIC_URL}/${d.keyName}`
            });
        }
    }

    // Saldo corrido: el saldo después del movimiento más nuevo de esta página es el saldo
    // total menos todo lo que ocurrió después de él. Una sola consulta agregada, no una
    // por fila.
    let saldoCorrido = 0;
    if (pagina.length) {
        const [{ total }] = await MovimientosCajasBancos.findAll({
            where: { idCajaBanco },
            attributes: [[SUMA_CON_SIGNO, 'total']],
            raw: true
        });
        const [{ posteriores }] = await MovimientosCajasBancos.findAll({
            where: { idCajaBanco, ...despuesDe(pagina[0]) },
            attributes: [[SUMA_CON_SIGNO, 'posteriores']],
            raw: true
        });
        saldoCorrido = (parseFloat(total) || 0) - (parseFloat(posteriores) || 0);
    }

    const movimientos = pagina.map((m) => {
        const valor = parseFloat(m.valor) || 0;
        const saldo = saldoCorrido;
        saldoCorrido -= (m.tipo === 'ingreso' ? valor : -valor);   // el saldo del siguiente, más viejo
        const f = new Date(m.fecha);
        return {
            idMovimiento: m.idMovimiento,
            iso:          f.toISOString().slice(0, 10),
            fecha:        f.toLocaleDateString('es-CO'),
            hora:         f.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
            tipo:         m.tipo,
            descripcion:  m.descripcion || 'Movimiento',
            referencia:   m.referencia,
            // Subcuenta del PUC de un egreso; nula en los ingresos y en lo anterior a la
            // clasificación.
            puc:          etiquetaPuc(m.pucEgreso),
            valor,
            saldo,
            usuario:      m.empleado ? `${m.empleado.PrimerNombre} ${m.empleado.PrimerApellido}` : '—',
            adjuntos:     adjuntosPorMovimiento.get(m.idMovimiento) || []
        };
    });

    return { movimientos, cursorSiguiente: hayMas ? armarCursor(pagina[pagina.length - 1]) : null };
};

const verPerfilCajaBanco = async (req, res) => {
    try {
        const cuenta = await CajasYBancos.findByPk(req.params.idCajaBanco, { raw: true });
        if (!cuenta) return res.status(404).send('Cuenta no encontrada.');

        const inicioMes = new Date();
        inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);

        const [totales, delMes, { movimientos, cursorSiguiente }, trasladosPendientes, cajasDestino, gruposPuc] = await Promise.all([
            MovimientosCajasBancos.findAll({
                where: { idCajaBanco: cuenta.idCajaBanco },
                attributes: [[SUMA_CON_SIGNO, 'saldo']],
                raw: true
            }),
            MovimientosCajasBancos.findAll({
                // Por `fecha`, no por `createdAt`: lo del mes es lo que ocurrió este mes,
                // aunque se haya asentado después.
                where: { idCajaBanco: cuenta.idCajaBanco, fecha: { [Op.gte]: inicioMes } },
                attributes: [
                    'tipo',
                    [fn('SUM', col('valor')), 'suma'],
                    [fn('COUNT', col('idMovimiento')), 'cantidad']
                ],
                group: ['tipo'],
                raw: true
            }),
            listarMovimientosCuenta(req.params.idCajaBanco, {}),
            // Van aparte del libro y no paginados: un traslado en tránsito todavía no es
            // un movimiento, y son pocos por definición —lo que espera aceptación—.
            listarPendientesDeCuenta(req.params.idCajaBanco),
            // Cajas a las que se podría redirigir un traslado que llegó acá.
            //
            // SOLO entre cajas. Un traslado a un banco o a una billetera ya se consignó
            // en esa cuenta concreta: la plata está en el extracto de ese banco y
            // apuntarla a otro lado sería declarar un movimiento que no ocurrió. Entre
            // cajas sí: el efectivo es físico y todavía puede terminar en otro cajón del
            // negocio, que es la corrección que esto habilita.
            //
            // Si la cuenta actual no es una caja, ni se consulta: no hay redirección
            // posible y la lista viajaría al navegador para nada.
            cuenta.tipo === 'caja'
                ? CajasYBancos.findAll({
                    where: {
                        tipo: 'caja',
                        estado: true,
                        idCajaBanco: { [Op.ne]: cuenta.idCajaBanco }
                    },
                    attributes: ['idCajaBanco', 'nombreCajaBanco', 'referencia'],
                    order: [['nombreCajaBanco', 'ASC'], ['idCajaBanco', 'ASC']],
                    raw: true
                })
                : [],
            // Subcuentas del PUC para clasificar un egreso manual.
            listarSubcuentasPuc()
        ]);

        const porTipo = Object.fromEntries(delMes.map(r => [r.tipo, r]));
        const resumen = {
            saldo:          parseFloat(totales[0]?.saldo) || 0,
            ingresosMes:    parseFloat(porTipo.ingreso?.suma) || 0,
            egresosMes:     parseFloat(porTipo.egreso?.suma) || 0,
            movimientosMes: (parseInt(porTipo.ingreso?.cantidad) || 0) + (parseInt(porTipo.egreso?.cantidad) || 0)
        };

        const ahora = new Date();
        const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString();

        return res.render('./administrador/bankentities/perfilCajaBanco', {
            pagina: cuenta.nombreCajaBanco,
            currentPath: req.path,
            cuenta,
            resumen,
            movimientos,
            cursorSiguiente,
            trasladosPendientes,
            cajasDestino,
            gruposPuc,
            filtros: { desde: '', hasta: '', ahora: iso(ahora).slice(0, 16) }
        });
    } catch (e) {
        console.error('verPerfilCajaBanco:', e);
        return res.status(500).send('Error al cargar el perfil de la cuenta');
    }
};

// GET /admin/bankentities/cajas/:idCajaBanco/movimientos — página siguiente por cursor
const getMovimientosCuentaJSON = async (req, res) => {
    try {
        const { cursor, desde, hasta, tipo } = req.query;
        const datos = await listarMovimientosCuenta(req.params.idCajaBanco, { cursor, desde, hasta, tipo });
        return res.json({ success: true, ...datos });
    } catch (e) {
        console.error('getMovimientosCuentaJSON:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudieron cargar los movimientos.' });
    }
};

// POST /admin/bankentities/cajas/:idCajaBanco/movimientos
// Registra un ingreso o egreso y, si vienen, adjunta sus comprobantes en R2
// (bucket público `grupo-gh`, prefijo documentacion/transacciones/) más su fila en
// DOCUMENTACION con pertenece='transacciones_bancarias' e idPropietario = idMovimiento.
const crearMovimientoCuenta = async (req, res) => {
    const idCajaBanco = req.params.idCajaBanco;
    const subidos = [];

    try {
        const cuenta = await CajasYBancos.findByPk(idCajaBanco, { attributes: ['idCajaBanco', 'estado'] });
        if (!cuenta) return res.status(404).json({ success: false, mensaje: 'La cuenta no existe.' });
        if (!cuenta.estado) return res.status(422).json({ success: false, mensaje: 'La cuenta está inactiva: no admite movimientos.' });

        // Whitelist explícita: nada de pasarle req.body a create().
        const tipo  = req.body.tipo === 'egreso' ? 'egreso' : 'ingreso';
        // `montoPositivo` y no `limpiarPrecio` a secas: éste borra el signo, así que un
        // '-500' entraba como un movimiento de 500 (ver helpers/helpers.js).
        const valor = montoPositivo(req.body.valor);
        if (valor === null) return res.status(422).json({ success: false, mensaje: 'El monto debe ser mayor que cero.' });

        const descripcion = String(req.body.descripcion || '').trim();
        if (!descripcion) return res.status(422).json({ success: false, mensaje: 'La descripción es obligatoria.' });

        const referencia = String(req.body.referencia || '').trim().slice(0, 50) || null;

        // Cuándo ocurrió el movimiento. Llega del <input type="datetime-local">, o sea en
        // la hora local de quien registra; `new Date` la interpreta en la zona horaria del
        // servidor, igual que el resto de este módulo. Si el servidor no corre en
        // America/Bogota, esto hay que normalizarlo (ver CLAUDE.md §10).
        const fecha = req.body.fecha ? new Date(req.body.fecha) : new Date();
        if (isNaN(fecha.getTime())) {
            return res.status(422).json({ success: false, mensaje: 'La fecha del movimiento no es válida.' });
        }
        // Un movimiento con fecha futura se sentaría arriba de todo y el saldo corrido de
        // las filas de abajo dejaría de coincidir con el saldo real de hoy.
        if (fecha.getTime() > Date.now() + 60_000) {
            return res.status(422).json({ success: false, mensaje: 'La fecha del movimiento no puede ser futura.' });
        }

        // Quién lo registra. El movimiento apunta a un EMPLEADO, no al usuario del panel:
        // es la ficha de la persona, que sobrevive a que se le desactive la cuenta.
        // La resolvió verificarCodigoEmpleadoAdmin a partir del código que escribió, y ese
        // middleware solo acepta el código del usuario con la sesión abierta: nadie asienta
        // a nombre de otro, y un usuario sin ficha no llega hasta acá.
        const empleado = req.empleadoVerificado;

        // Un egreso se clasifica en una subcuenta del PUC, y es obligatoria. Se valida
        // antes de subir los comprobantes: si falta, no se sube nada a R2. Un ingreso no
        // la lleva, aunque la petición traiga una.
        let puc = null;
        if (tipo === 'egreso') {
            puc = await subcuentaPucValida(req.body.idPucEgreso);
            if (!puc) return res.status(422).json({ success: false, mensaje: MENSAJE_PUC_REQUERIDA });
        }

        // El id se genera antes de subir para poder nombrar los archivos con él.
        const idMovimiento = uuidV7();

        // Los archivos se suben ANTES de abrir la transacción: mantenerla abierta
        // mientras viajan bloquea filas por segundos. Si la escritura falla después,
        // se borran los objetos en el catch.
        const { docs, subidos: keysSubidas } = await subirComprobantes({
            archivos:      req.files?.comprobantes || [],
            idPropietario: idMovimiento,          // el movimiento es el dueño del comprobante
            pertenece:     'transacciones_bancarias',
            prefijo:       'mov'
        });
        subidos.push(...keysSubidas);

        const t = await db.transaction();
        try {
            // Lectura con bloqueo compartido sobre la fila de la cuenta. No es por el
            // `estado` —eso ya se miró arriba— sino para serializar contra la edición de
            // la cuenta: `editarCajaBanco` toma esta misma fila en exclusiva antes de
            // decidir si la cuenta todavía no tiene movimientos. Sin este bloqueo, un
            // movimiento podría insertarse justo después de ese conteo y quedaría una
            // cuenta con movimientos a la que igual se le cambió el tipo.
            const cuentaBloqueada = await CajasYBancos.findByPk(idCajaBanco, {
                attributes: ['idCajaBanco', 'estado'],
                transaction: t,
                lock: t.LOCK.SHARE
            });
            if (!cuentaBloqueada) throw Object.assign(new Error('La cuenta no existe.'), { publico: true });
            if (!cuentaBloqueada.estado) throw Object.assign(new Error('La cuenta está inactiva: no admite movimientos.'), { publico: true });

            await MovimientosCajasBancos.create({
                idMovimiento, idCajaBanco, idEmpleado: empleado.idEmpleado,
                fecha, tipo, valor, referencia, descripcion,
                idPucEgreso: puc?.id ?? null
            }, { transaction: t });

            if (docs.length) await Documentacion.bulkCreate(docs, { transaction: t });

            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        return res.json({
            success: true,
            idMovimiento,
            adjuntos: docs.map(d => ({
                nombreDocumento: d.nombreDocumento,
                formato:         d.formato,
                url:             urlComprobante(d.keyName)
            }))
        });
    } catch (e) {
        // La escritura falló: los objetos que alcanzaron a subir no deben quedar sueltos.
        await borrarComprobantes(subidos);
        // Archivo rechazado por su contenido: el motivo le sirve a quien sube, no es
        // información interna.
        if (e.publico) {
            return res.status(422).json({ success: false, mensaje: e.message });
        }
        if (e.name === 'SequelizeValidationError') {
            return res.status(422).json({ success: false, mensaje: e.errors?.[0]?.message || 'Datos inválidos.' });
        }
        console.error('crearMovimientoCuenta:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo registrar el movimiento.' });
    }
};

// ─── EDICIÓN DE UNA CAJA O BANCO ─────────────────────────────────────────────
//
// Qué se puede tocar y qué no:
//
//   · `nombreCajaBanco` y `estado`: siempre. Son datos de presentación y de operación;
//     cambiarlos no altera ningún movimiento ya asentado.
//
//   · `tipo` y `referencia`: SOLO mientras la cuenta no tenga ni un movimiento. Definen
//     qué es la cuenta y contra qué se concilia. Cambiarlas con movimientos adentro
//     reescribiría el significado de un historial que es append-only justamente para que
//     no se pueda reescribir: los movimientos de una "caja" pasarían a leerse como los de
//     un "banco", y la referencia con la que se concilió un extracto dejaría de existir.
//
// La regla se resuelve entera en el servidor. Lo que mande el cliente sobre si puede o no
// editar esos campos es irrelevante: acá se vuelve a contar.

// Lee la cuenta y decide si su estructura todavía es editable.
// `bloquear` toma la fila en exclusiva para que el conteo no se quede viejo entre la
// verificación y la escritura: `crearMovimientoCuenta` pide la misma fila en modo
// compartido antes de insertar, así que las dos operaciones se serializan.
const leerCuentaEditable = async (idCajaBanco, { transaction = null, bloquear = false } = {}) => {
    const cuenta = await CajasYBancos.findByPk(idCajaBanco, {
        transaction,
        ...(bloquear ? { lock: transaction.LOCK.UPDATE } : {})
    });
    if (!cuenta) return null;

    // Basta con saber si hay al menos uno: no hace falta contar el historial entero.
    const primerMovimiento = await MovimientosCajasBancos.findOne({
        where: { idCajaBanco },
        attributes: ['idMovimiento'],
        transaction
    });

    return { cuenta, tieneMovimientos: !!primerMovimiento };
};

// GET /admin/bankentities/cajas/:idCajaBanco/editar
// Datos para abrir el modal. `puedeEditarEstructura` se calcula acá y no en la vista
// porque entre que se cargó la página y se abre el modal pudo entrar un movimiento.
const getCajaBancoEditar = async (req, res) => {
    try {
        const datos = await leerCuentaEditable(req.params.idCajaBanco);
        if (!datos) return res.status(404).json({ success: false, mensaje: 'La cuenta no existe.' });

        const { cuenta, tieneMovimientos } = datos;
        return res.json({
            success: true,
            puedeEditarEstructura: !tieneMovimientos,
            // El banco se puede asignar si todavía no tiene (cuentas anteriores al catálogo)
            // o si no hay movimientos; ver editarCajaBanco.
            puedeCambiarEntidad: !tieneMovimientos || !cuenta.codigoEntidadFinanciera,
            cuenta: {
                idCajaBanco:     cuenta.idCajaBanco,
                nombreCajaBanco: cuenta.nombreCajaBanco,
                tipo:            cuenta.tipo,
                referencia:      cuenta.referencia,
                estado:          cuenta.estado,
                codigoEntidadFinanciera: cuenta.codigoEntidadFinanciera
            }
        });
    } catch (e) {
        console.error('getCajaBancoEditar:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo cargar la cuenta.' });
    }
};

// POST /admin/bankentities/cajas/:idCajaBanco/editar
const editarCajaBanco = async (req, res) => {
    const t = await db.transaction();
    try {
        const errores = validationResult(req);
        if (!errores.isEmpty()) {
            await t.rollback();
            return res.status(422).json({ success: false, mensaje: errores.array()[0].msg });
        }

        const datos = await leerCuentaEditable(req.params.idCajaBanco, { transaction: t, bloquear: true });
        if (!datos) {
            await t.rollback();
            return res.status(404).json({ success: false, mensaje: 'La cuenta no existe.' });
        }

        const { cuenta, tieneMovimientos } = datos;

        // Whitelist: se arma el objeto campo por campo. Nunca `req.body` completo, que
        // dejaría colar cualquier columna del modelo (CLAUDE.md §12).
        const cambios = {
            nombreCajaBanco: String(req.body.nombreCajaBanco || '').trim(),
            estado:          req.body.estado === true || req.body.estado === 'true'
        };

        if (tieneMovimientos) {
            // La cuenta ya tiene historial. El formulario no muestra estos campos, pero eso
            // es comodidad del navegador, no una garantía: si llegan igual, se rechaza.
            // Solo se ignoran en silencio cuando repiten el valor que ya está guardado,
            // que es lo que pasaría si alguien reenvía el formulario entero sin cambiarlos.
            const tipoDistinto = req.body.tipo !== undefined &&
                String(req.body.tipo).trim() !== cuenta.tipo;

            const referenciaEnviada = req.body.referencia === undefined
                ? undefined
                : (String(req.body.referencia).trim() || null);
            const referenciaDistinta = referenciaEnviada !== undefined &&
                referenciaEnviada !== cuenta.referencia;

            if (tipoDistinto || referenciaDistinta) {
                await t.rollback();
                return res.status(409).json({
                    success: false,
                    mensaje: 'Esta cuenta ya tiene movimientos registrados: el tipo y la referencia no se pueden cambiar. Cambiarlos alteraría el significado de un historial que no se puede reescribir.'
                });
            }
        } else {
            // Sin movimientos: la cuenta todavía no significa nada contra qué conciliar.
            if (req.body.tipo !== undefined) cambios.tipo = String(req.body.tipo).trim();
            if (req.body.referencia !== undefined) cambios.referencia = String(req.body.referencia).trim() || null;
        }

        // Los validadores del modelo corren dentro del update: es la barrera que no
        // depende de que la ruta tenga puesto el express-validator correcto.
        // Banco o billetera de la cuenta (catálogo). Se puede asignar si todavía no tiene
        // —cuentas anteriores al catálogo— o si no hay movimientos. Con movimientos y un banco
        // ya asignado queda fijo, igual que el tipo: cambiarlo reescribiría el historial.
        const tipoFinal = cambios.tipo ?? cuenta.tipo;
        if (tipoFinal === 'caja') {
            cambios.codigoEntidadFinanciera = null;
        } else if (req.body.codigoEntidadFinanciera !== undefined) {
            const entidad = entidadFinancieraDeCuenta(tipoFinal, req.body.codigoEntidadFinanciera);
            if (entidad.error) {
                await t.rollback();
                return res.status(422).json({ success: false, mensaje: entidad.error });
            }
            if (tieneMovimientos && cuenta.codigoEntidadFinanciera && entidad.codigo !== cuenta.codigoEntidadFinanciera) {
                await t.rollback();
                return res.status(409).json({ success: false, mensaje: 'El banco de esta cuenta quedó fijo: ya tiene movimientos asentados.' });
            }
            cambios.codigoEntidadFinanciera = entidad.codigo;
        }

        await cuenta.update(cambios, { transaction: t });
        await t.commit();

        return res.json({
            success: true,
            puedeEditarEstructura: !tieneMovimientos,
            cuenta: {
                idCajaBanco:     cuenta.idCajaBanco,
                nombreCajaBanco: cuenta.nombreCajaBanco,
                tipo:            cuenta.tipo,
                referencia:      cuenta.referencia,
                estado:          cuenta.estado
            }
        });
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});

        if (e.name === 'SequelizeUniqueConstraintError') {
            const campo = e.errors?.[0]?.path || '';
            return res.status(409).json({
                success: false,
                mensaje: campo.includes('referencia')
                    ? 'Ya existe otra caja o cuenta con esa referencia.'
                    : 'Ya existe otra caja o cuenta con ese nombre.'
            });
        }
        if (e.name === 'SequelizeValidationError') {
            return res.status(422).json({ success: false, mensaje: e.errors?.[0]?.message || 'Datos inválidos.' });
        }
        console.error('editarCajaBanco:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo guardar. Intentá de nuevo.' });
    }
};

// Banco o billetera de una cuenta de CAJAS_Y_BANCOS (catálogo en helpers/catalogos.js).
// Devuelve { codigo } —null para una caja de efectivo— o { error }.
const entidadFinancieraDeCuenta = (tipoCuenta, codigo) => {
    if (tipoCuenta === 'caja') return { codigo: null };
    const e = buscarEntidadFinanciera(codigo);
    if (!e) return { error: 'Elegí el banco o la billetera de la lista.' };
    if (TIPO_CUENTA_POR_TIPO_ENTIDAD[e.tipo] !== tipoCuenta) {
        return { error: `${e.nombre} es ${e.tipo === 'Banco' ? 'un banco' : 'una billetera'}: no coincide con el tipo de la cuenta.` };
    }
    return { codigo: e.codigo };
};

// ─── CAJAS Y BANCOS ───────────────────────────────────────────────────────────
// POST /admin/bankentities/cajas/crear
const crearCajaBanco = async (req, res) => {
    try {
        // Primera barrera: express-validator (cajaBancoValidation en la ruta).
        const errores = validationResult(req);
        if (!errores.isEmpty()) {
            return res.status(422).json({ success: false, mensaje: errores.array()[0].msg });
        }

        // Whitelist explícita: nada de pasarle req.body a create(). `estado` se lee acá
        // y no se hereda del cliente como objeto suelto.
        const datos = {
            nombreCajaBanco: String(req.body.nombreCajaBanco || '').trim(),
            tipo:            String(req.body.tipo || '').trim(),
            referencia:      req.body.referencia ? String(req.body.referencia).trim() : null,
            estado:          req.body.estado === true || req.body.estado === 'true'
        };

        // Banco o billetera: del catálogo y del mismo tipo que la cuenta. Una caja no lleva.
        const entidad = entidadFinancieraDeCuenta(datos.tipo, req.body.codigoEntidadFinanciera);
        if (entidad.error) return res.status(422).json({ success: false, mensaje: entidad.error });
        datos.codigoEntidadFinanciera = entidad.codigo;

        // Segunda barrera: los validadores del modelo corren igual dentro de create().
        const creada = await CajasYBancos.create(datos);

        return res.json({
            success: true,
            cajaBanco: {
                idCajaBanco:     creada.idCajaBanco,
                nombreCajaBanco: creada.nombreCajaBanco,
                tipo:            creada.tipo,
                referencia:      creada.referencia,
                estado:          creada.estado
            }
        });
    } catch (e) {
        // Nombre o referencia repetidos: el índice único es la última barrera y la única
        // que resiste dos peticiones simultáneas con el mismo nombre.
        if (e.name === 'SequelizeUniqueConstraintError') {
            const campo = e.errors?.[0]?.path || '';
            const mensaje = campo.includes('referencia')
                ? 'Ya existe una caja o cuenta con esa referencia.'
                : 'Ya existe una caja o cuenta con ese nombre.';
            return res.status(409).json({ success: false, mensaje });
        }
        if (e.name === 'SequelizeValidationError') {
            return res.status(422).json({ success: false, mensaje: e.errors?.[0]?.message || 'Datos inválidos.' });
        }
        console.error('crearCajaBanco:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo guardar. Intentá de nuevo.' });
    }
};

export {
    getTirillaMovimientoCuenta,
    verPerfilCajaBanco,
    getMovimientosCuentaJSON,
    crearMovimientoCuenta,
    getCajaBancoEditar,
    editarCajaBanco,
    crearCajaBanco
};
