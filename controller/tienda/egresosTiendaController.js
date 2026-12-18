// Egresos de la tienda: registrar, listar, totales del día y comprobante.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { PuntosDeVenta, Empleados, Egresos, CajaTienda, CajasYBancos } from '../../models/index.js';
import { Op, literal } from 'sequelize';
import { inicioDeFechaBogota, finDeFechaBogota } from '../../helpers/fechas.js';
import { validarDescripcionEgreso } from '../../helpers/descripcionEgreso.js';
import { listarSubcuentasPuc, subcuentaPucValida, MENSAJE_PUC_REQUERIDA, INCLUDE_PUC } from '../../helpers/pucEgresos.js';
import PDFDocument from 'pdfkit';
import db from '../../config/bd.js';
import { broadcast } from '../../helpers/sseManager.js';
import { LOGO_ARCHIVO as LOGO_PATH } from '../../config/marca.js';
import { ESTADOS_CAJA_VIVA, efectivoDisponibleParaTraslado } from '../../helpers/cajaTienda.js';
import { filaEgreso, referenciaAutomatica, totalesEgresosHoy } from '../../helpers/egresosTienda.js';

// ─── EGRESOS ──────────────────────────────────────────────────────────────────

const getExpensesPage = async (req, res) => {
    // Destinos posibles de una transferencia: las cuentas propias del negocio que estén
    // activas. No son las ENTIDADES —ésas son los medios con los que la tienda COBRA—,
    // sino a dónde se consigna la plata del cajón.
    //
    // Una cuenta inactiva no aparece: el perfil de la cuenta ya bloquea sus movimientos,
    // así que ofrecerla acá sería ofrecer un destino que después rechaza el asiento.
    const [cuentas, gruposPuc] = await Promise.all([
        CajasYBancos.findAll({
            where: { estado: true },
            attributes: ['idCajaBanco', 'nombreCajaBanco', 'tipo', 'referencia'],
            // Cajas primero: consignar de un cajón a otro es lo más frecuente y lo más
            // inmediato. Un ORDER BY alfabético dejaba 'banco' arriba de 'caja'.
            order: [[literal("FIELD(tipo, 'caja', 'banco', 'billetera')"), 'ASC'], ['nombreCajaBanco', 'ASC']],
            raw: true
        }),
        // Subcuentas del PUC para clasificar el gasto.
        listarSubcuentasPuc()
    ]);

    return res.render('./tienda/storebehivors/expenses', {
        pagina: 'Egresos',
        currentPath: '/storebehivors/expenses',
        cuentas,
        gruposPuc
    });
};

const crearEgreso = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false, mensaje: 'Sin punto de venta asignado.' });

    const { valorEgreso, referencia, descripcion, metodoPago, idCajaBanco } = req.body;
    if (!valorEgreso) {
        return res.status(400).json({ success: false, mensaje: 'Valor requerido.' });
    }

    const empleado = req.empleadoVerificado;

    const valor = parseFloat(valorEgreso);
    if (!Number.isFinite(valor) || valor <= 0) {
        return res.status(400).json({ success: false, mensaje: 'Valor inválido.' });
    }

    // El formulario ya la exige, pero eso es del navegador. Un egreso sin motivo es plata
    // que sale sin dejar dicho en qué se usó, y el cuadre no puede reconstruirlo después.
    const desc = validarDescripcionEgreso(descripcion);
    if (!desc.ok) {
        return res.status(400).json({ success: false, mensaje: desc.mensaje });
    }

    // Una transferencia mueve el efectivo del cajón a una cuenta propia.
    const metodo = metodoPago === 'Electronico' ? 'Electronico' : 'Efectivo';
    let cuentaDestino = null;

    // Un gasto se clasifica en una subcuenta del PUC, y es obligatoria. Una transferencia
    // no la lleva: la plata no se gastó, cambió de cuenta.
    let puc = null;
    if (metodo === 'Efectivo') {
        puc = await subcuentaPucValida(req.body.idPucEgreso);
        if (!puc) return res.status(422).json({ success: false, mensaje: MENSAJE_PUC_REQUERIDA });
    }

    if (metodo === 'Electronico') {
        if (!idCajaBanco) {
            return res.status(400).json({ success: false, mensaje: 'Indicá a qué cuenta se transfiere.' });
        }
        // Se valida contra la base, y que siga ACTIVA: el formulario solo muestra las
        // activas, pero eso es comodidad del navegador. Una cuenta pudo desactivarse
        // mientras el formulario estaba abierto.
        cuentaDestino = await CajasYBancos.findOne({
            where: { idCajaBanco, estado: true },
            attributes: ['idCajaBanco', 'nombreCajaBanco', 'referencia']
        });
        if (!cuentaDestino) {
            return res.status(422).json({ success: false, mensaje: 'La cuenta indicada no existe o está inactiva.' });
        }

        // El tope se recalcula acá con los mismos números del cuadre. El aviso del
        // formulario es una cortesía; esto es lo que impide consignar plata que no está
        // en el cajón, aunque la petición no venga del formulario.
        const efectivo = await efectivoDisponibleParaTraslado(idPdv);
        if (!efectivo.hayCaja) {
            return res.status(422).json({ success: false, mensaje: 'No hay una caja abierta: no se puede transferir efectivo.' });
        }
        if (valor > efectivo.disponible) {
            return res.status(422).json({
                success: false,
                mensaje: `La transferencia no puede superar el efectivo disponible en caja ($${Math.round(efectivo.disponible).toLocaleString('es-CO')}).`,
                disponible: efectivo.disponible
            });
        }
    }

    try {
        const cajaActiva = await CajaTienda.findOne({
            where: { idPuntoDeVenta: idPdv, estado: { [Op.in]: ESTADOS_CAJA_VIVA } },
            attributes: ['idCajaTienda']
        });

        // Una transferencia saca el efectivo del cajón y lo consigna en una cuenta del
        // propio negocio: esa plata no se gastó, cambió de lugar. Sin escribir el tipo,
        // todo caía en el default 'Egreso' y consignar la venta del día aparecía en los
        // reportes como si el negocio hubiera gastado esa plata, que es exactamente lo
        // que la columna existe para evitar.
        const tipoEgreso = metodo === 'Electronico' ? 'Traslado' : 'Egreso';

        // La transacción existe por la referencia: el número se reserva en SECUENCIAS y
        // tiene que confirmarse junto con la fila que lo usa. Si el INSERT falla, el
        // contador vuelve atrás y ese número queda libre para el próximo egreso.
        const egreso = await db.transaction(async (t) => Egresos.create({
            idPuntoDeVenta: idPdv,
            idEmpleado: empleado.idEmpleado,
            idCajaTienda: cajaActiva?.idCajaTienda || null,
            valorEgreso: valor,
            referencia: referencia?.trim() || await referenciaAutomatica(tipoEgreso, t),
            descripcion: desc.valor,
            metodoPago: metodo,
            idCajaBanco: cuentaDestino?.idCajaBanco || null,
            idPucEgreso: puc?.id ?? null,
            tipo: tipoEgreso,
            estado: 'pendiente'
        }, { transaction: t }));

        const totales = await totalesEgresosHoy(idPdv);

        // La fila viaja con la misma forma que la del listado (`filaEgreso`): la que
        // aparece sola arriba de la tabla tiene que verse igual que después de recargar.
        // El empleado y la cuenta destino ya están resueltos acá, así que se pasan
        // armados en vez de volver a consultarlos.
        broadcast(idPdv, 'new_egreso', {
            egreso: filaEgreso({
                ...egreso.get({ plain: true }),
                empleado: { PrimerNombre: empleado.nombre },
                cajaBancoDestino: cuentaDestino
                    ? { nombreCajaBanco: cuentaDestino.nombreCajaBanco, referencia: cuentaDestino.referencia }
                    : null,
                pucEgreso: puc
            }),
            egresosHoy:   totales.egresos,
            trasladosHoy: totales.traslados
        });

        // Al admin sigue yendo TODO lo que salió del cajón, gastos y traslados juntos: su
        // tablero suma los egresos de cada tienda sin separar por tipo, y mandarle acá un
        // número con otro criterio dejaría la tarjeta en vivo peleada con la que se pinta
        // al recargar esa misma pantalla.
        broadcast('__ADMIN__', 'store_stats', { idPuntoDeVenta: idPdv, egresosHoy: totales.total });

        return res.json({
            success: true,
            idEgreso: egreso.idEgreso,
            nombreEmpleado: empleado.nombre
        });
    } catch (e) {
        console.error('crearEgreso:', e);
        return res.status(500).json({ success: false, mensaje: 'Error interno.' });
    }
};

// ─── LISTADO DE EGRESOS ──────────────────────────────────────────────────────
// El libro de egresos de una tienda crece sin techo: una fila por cada gasto y cada
// consignación, todos los días, para siempre. Por eso se pagina por cursor (keyset) y
// no por OFFSET.
//
// Con OFFSET la base tiene que leer y descartar todas las filas anteriores para llegar
// a la página pedida, así que la página 500 cuesta mucho más que la 1, y el COUNT(*)
// del total recorre la tabla entera en cada petición. Peor todavía: entre que alguien
// ve una página y pide la siguiente puede registrarse un egreso nuevo —que entra
// arriba, porque el orden es descendente—, el OFFSET se corre una fila y esa fila se
// repite o se saltea. Con cursor la página siguiente se pide "desde este registro hacia
// atrás", que no se mueve aunque entren filas nuevas.
const EGRESOS_POR_PAGINA = 15;

// El orden es (createdAt DESC, idEgreso DESC) y no solo createdAt: `createdAt` es un
// DATETIME de segundos, y dos egresos registrados en el mismo segundo empatan. Sin un
// desempate único MySQL no garantiza en qué orden salen las filas empatadas entre dos
// consultas, y una misma fila puede aparecer en dos páginas. El id autoincremental es
// ese desempate.
const ORDEN_EGRESOS = [['createdAt', 'DESC'], ['idEgreso', 'DESC']];

const armarCursorEgreso = (e) => `${new Date(e.createdAt).getTime()}.${e.idEgreso}`;

const leerCursorEgreso = (cursor) => {
    if (!cursor) return null;
    const corte = String(cursor).indexOf('.');
    if (corte < 1) return null;
    const ms = Number(String(cursor).slice(0, corte));
    const id = Number(String(cursor).slice(corte + 1));
    if (!Number.isFinite(ms) || !Number.isInteger(id)) return null;
    return { createdAt: new Date(ms), idEgreso: id };
};

// "Estrictamente antes que el cursor" en ese orden. Escrito como OR de dos ramas y no
// como comparación de tuplas porque Sequelize no la emite y MySQL no aprovecharía el
// índice con ella.
const egresoAntesDe = ({ createdAt, idEgreso }) => ({
    [Op.or]: [
        { createdAt: { [Op.lt]: createdAt } },
        { createdAt, idEgreso: { [Op.lt]: idEgreso } }
    ]
});

const ISO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

// Los mismos filtros para el listado y para cualquier consulta que después necesite el
// mismo recorte: un solo criterio, un solo lugar.
const filtrosEgresos = (idPdv, { fechaA, fechaB, estado, tipo } = {}) => {
    const where = { idPuntoDeVenta: idPdv };

    const desde = ISO_FECHA.test(fechaA || '') ? inicioDeFechaBogota(fechaA) : null;
    const hasta = ISO_FECHA.test(fechaB || '') ? finDeFechaBogota(fechaB)    : null;
    if (desde && hasta)      where.createdAt = { [Op.between]: [desde, hasta] };
    else if (desde)          where.createdAt = { [Op.gte]: desde };
    else if (hasta)          where.createdAt = { [Op.lte]: hasta };

    if (['pendiente', 'liquidada'].includes(estado)) where.estado = estado;
    if (['Egreso', 'Traslado'].includes(tipo))       where.tipo   = tipo;

    return where;
};

const INCLUDES_EGRESO = [
    { model: Empleados,    as: 'empleado',         attributes: ['PrimerNombre', 'PrimerApellido'],       required: false },
    { model: CajasYBancos, as: 'cajaBancoDestino', attributes: ['nombreCajaBanco', 'referencia'],        required: false },
    INCLUDE_PUC
];

const getEgresosJSON = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    const { cursor, fechaA, fechaB, estado, tipo } = req.query;

    try {
        const where = filtrosEgresos(idPdv, { fechaA, fechaB, estado, tipo });
        const posicion = leerCursorEgreso(cursor);

        // Se pide una fila de más: si vuelve, hay página siguiente. Así se sabe si
        // mostrar "Cargar más" sin contar el total de la tabla.
        const filas = await Egresos.findAll({
            where: posicion ? { ...where, ...egresoAntesDe(posicion) } : where,
            include: INCLUDES_EGRESO,
            order: ORDEN_EGRESOS,
            limit: EGRESOS_POR_PAGINA + 1
        });

        const hayMas = filas.length > EGRESOS_POR_PAGINA;
        const pagina = hayMas ? filas.slice(0, EGRESOS_POR_PAGINA) : filas;

        return res.json({
            success: true,
            egresos: pagina.map(filaEgreso),
            cursorSiguiente: hayMas ? armarCursorEgreso(pagina[pagina.length - 1]) : null,
            // Distingue "esta tienda todavía no registró ningún egreso" de "ninguno
            // coincide con estos filtros": son dos pantallas vacías distintas.
            filtrado: !!(fechaA || fechaB || estado || tipo)
        });
    } catch (e) {
        console.error('getEgresosJSON:', e);
        return res.status(500).json({ success: false });
    }
};

const getTotalEgresosHoy = async (req, res) => {
    const idPdv = req.idPuntoDeVenta;
    if (!idPdv) return res.status(403).json({ success: false });

    try {
        // Las tres claves van con nombre propio. Un `total` a secas obligaba a adivinar si
        // incluía los traslados, y esa duda es justamente la que hacía que las dos
        // tarjetas mostraran la misma plata.
        const { egresos, traslados, total } = await totalesEgresosHoy(idPdv);
        return res.json({ success: true, egresos, traslados, total });
    } catch (e) {
        console.error('getTotalEgresosHoy:', e);
        return res.status(500).json({ success: false });
    }
};

const getEgresoComprobantePDF = async (req, res) => {
    const { idEgreso } = req.params;
    const idPdv = req.idPuntoDeVenta;

    try {
        const egreso = await Egresos.findOne({
            where: { idEgreso, idPuntoDeVenta: idPdv },
            include: [
                { model: Empleados,     as: 'empleado',     attributes: ['PrimerNombre', 'PrimerApellido', 'codigoEmpleado'] },
                { model: PuntosDeVenta, as: 'puntoDeVenta', attributes: ['nombreComercial'] },
                { model: CajaTienda,    as: 'caja',         attributes: ['codigo'] }
            ]
        });
        if (!egreso) return res.status(404).json({ success: false, mensaje: 'Egreso no encontrado.' });

        const W = 227, MARGIN = 10, CW = W - MARGIN * 2, LOGO_H = 55;
        const estH = 450;

        const doc = new PDFDocument({
            size: [W, estH],
            margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
            autoFirstPage: true
        });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        const pdfEnd = new Promise(r => doc.on('end', r));

        const hr = () => {
            doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + CW, doc.y).strokeColor('#BBBBBB').lineWidth(0.5).stroke();
            doc.moveDown(0.4);
        };

        const fila = (label, valor) => {
            const y = doc.y;
            doc.font('Helvetica-Bold').fontSize(6.5).text(label, MARGIN, y, { width: CW * 0.38 });
            doc.font('Helvetica').fontSize(6.5).text(String(valor), MARGIN + CW * 0.38, y, { width: CW * 0.62 });
            doc.y = Math.max(doc.y, y + 11);
            doc.moveDown(0.1);
        };

        // Logo
        const logoX = MARGIN + (CW - LOGO_H) / 2;
        doc.image(LOGO_PATH, logoX, MARGIN, { width: LOGO_H, height: LOGO_H });
        doc.y = MARGIN + LOGO_H + 6;

        // Encabezado
        doc.font('Helvetica-Bold').fontSize(10).text('COMPROBANTE DE EGRESO', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.2);
        if (egreso.puntoDeVenta?.nombreComercial) {
            doc.font('Helvetica').fontSize(7).text(egreso.puntoDeVenta.nombreComercial, MARGIN, doc.y, { width: CW, align: 'center' });
        }
        if (egreso.caja?.codigo) {
            doc.font('Helvetica').fontSize(6.5).text(`Caja: ${egreso.caja.codigo}`, MARGIN, doc.y, { width: CW, align: 'center' });
        }
        doc.moveDown(0.4);
        hr();

        // Fecha y hora en zona Colombia
        const fechaEgreso = new Date(egreso.createdAt);
        const fechaStr = fechaEgreso.toLocaleString('es-CO', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hour12: false, timeZone: 'America/Bogota'
        });

        fila('Egreso N°:', `#${egreso.idEgreso}`);
        fila('Fecha y hora:', fechaStr);
        fila('Estado:', egreso.estado.toUpperCase());

        doc.moveDown(0.2); hr();

        const nombreEmp  = egreso.empleado ? `${egreso.empleado.PrimerNombre} ${egreso.empleado.PrimerApellido}` : 'N/A';

        fila('Responsable:', nombreEmp);

        doc.moveDown(0.2); hr();

        if (egreso.referencia) fila('Referencia:', egreso.referencia);
        if (egreso.descripcion) {
            doc.font('Helvetica-Bold').fontSize(6.5).text('Descripción:', MARGIN, doc.y, { width: CW });
            doc.moveDown(0.1);
            doc.font('Helvetica').fontSize(6.5).text(egreso.descripcion, MARGIN, doc.y, { width: CW });
            doc.moveDown(0.4);
        }

        doc.moveDown(0.2); hr();

        // Valor grande y destacado
        const valorStr = `$${Math.round(parseFloat(egreso.valorEgreso)).toLocaleString('es-CO')}`;
        doc.font('Helvetica').fontSize(6.5).text('VALOR DEL EGRESO', MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.1);
        doc.font('Helvetica-Bold').fontSize(16).text(valorStr, MARGIN, doc.y, { width: CW, align: 'center' });
        doc.moveDown(0.6);

        hr();

        const footerCD = process.env.FOOTER_CODEDREAM || '';
        if (footerCD) {
            doc.font('Helvetica').fontSize(6).text(footerCD, MARGIN, doc.y, { width: CW, align: 'center' });
        }

        doc.end();
        await pdfEnd;

        const buf = Buffer.concat(chunks);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="egreso-${egreso.idEgreso}.pdf"`);
        res.setHeader('Content-Length', buf.length);
        return res.send(buf);

    } catch (e) {
        console.error('getEgresoComprobantePDF:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al generar el comprobante.' });
    }
};

export {
    getExpensesPage,
    crearEgreso,
    getEgresosJSON,
    getTotalEgresosHoy,
    getEgresoComprobantePDF
};
