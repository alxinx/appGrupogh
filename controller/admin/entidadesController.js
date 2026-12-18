// Entidades financieras (métodos de pago) y sus transacciones.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { Entidades, CajasYBancos, MovimientosCajasBancos } from '../../models/index.js';
import { resumenPendientes } from '../../helpers/trasladosPendientes.js';
import { entidadFinancieraPorNombre } from '../../helpers/catalogos.js';
import { Sequelize, fn, col, literal } from 'sequelize';
import { offsetDePagina, paginaPedida } from '../../helpers/helpers.js';

// ─── ENTIDADES BANCARIAS ──────────────────────────────────────────────────────
const listarEntidades = async (req, res) => {
    try {
        // Las dos consultas son independientes: van en paralelo, no una tras otra.
        const [entidades, cajasYBancos] = await Promise.all([
            Entidades.findAll({
                attributes: [
                    'idEntidad', 'nombreEntidad', 'tipoEntidad', 'recibirPagosPos',
                    // Estado del QR de pago web. qrObjectKey NO se envía a la vista:
                    // la ruta del objeto en R2 no sale del backend.
                    'qrEnabled', 'qrStatus', 'qrUploadedAt'
                ],
                order: [['recibirPagosPos', 'DESC'], ['nombreEntidad', 'ASC']],
                raw: true
            }),
            CajasYBancos.findAll({
                attributes: ['idCajaBanco', 'nombreCajaBanco', 'tipo', 'referencia', 'estado'],
                // Activas primero; el id desempata para que el orden sea total y dos
                // registros con el mismo nombre no bailen entre recargas.
                order: [['estado', 'DESC'], ['nombreCajaBanco', 'ASC'], ['idCajaBanco', 'ASC']],
                raw: true
            })
        ]);

        // Saldo de cada cuenta: no hay columna de saldo, se calcula sumando sus
        // movimientos. Así el saldo nunca puede contradecir al libro que lo respalda.
        //
        // Es UNA sola consulta agrupada para todas las cuentas, no una por fila: con un
        // findAll por caja dentro del map, el número de consultas crecería con el número
        // de cuentas.
        //
        // La suma la hace MySQL sobre DECIMAL y devuelve DECIMAL: no se encadenan sumas
        // de Number en JS, que es donde aparecen los centavos fantasma.
        const saldos = await MovimientosCajasBancos.findAll({
            attributes: [
                'idCajaBanco',
                [fn('SUM', literal("CASE WHEN tipo = 'ingreso' THEN valor ELSE -valor END")), 'saldo'],
                [fn('COUNT', col('idMovimiento')), 'movimientos']
            ],
            group: ['idCajaBanco'],
            raw: true
        });
        const mapaSaldo = Object.fromEntries(saldos.map(s => [s.idCajaBanco, s]));

        // Traslados de efectivo que esta cuenta todavía no aceptó: plata que salió del
        // cajón de una tienda y no está asentada en ningún saldo. Una sola consulta
        // agrupada para todas las cuentas, no una por fila.
        const { porCuenta: trasladosPorCuenta } = await resumenPendientes();

        const conSaldo = (c) => ({
            ...c,
            saldo:       mapaSaldo[c.idCajaBanco]?.saldo ?? '0.00',
            movimientos: parseInt(mapaSaldo[c.idCajaBanco]?.movimientos) || 0,
            trasladosPendientes: trasladosPorCuenta[c.idCajaBanco] || 0
        });

        // La vista arma dos tablas distintas: efectivo por un lado, cuentas por el otro.
        const cajas  = cajasYBancos.filter(c => c.tipo === 'caja').map(conSaldo);
        const bancos = cajasYBancos.filter(c => c.tipo !== 'caja').map(conSaldo);

        return res.render('./administrador/bankentities/listado', {
            pagina: 'Cajas, bancos y métodos de pago',
            currentPath: req.path,
            entidades,
            cajas,
            bancos,
        });
    } catch (e) {
        console.error('listarEntidades:', e);
        return res.status(500).send('Error al cargar entidades');
    }
};

// Un banco o una billetera se elige del catálogo (helpers/catalogos.js): el nombre tiene que
// ser uno de los suyos y del mismo tipo, para que "Bancolombia" no aparezca escrito de tres
// formas. Las entidades crediticias y las tarjetas siguen con nombre libre. `nombreActual`
// deja pasar, al editar, un nombre guardado antes del catálogo (Wompi, por ejemplo).
const TIPOS_ENTIDAD_CON_CATALOGO = ['Banco', 'Billetera Virtual'];

const MENSAJE_ENTIDAD_CATALOGO = 'Elige el banco o la billetera de la lista.';

const nombreEntidadValido = (nombre, tipo, nombreActual = null) =>
    !TIPOS_ENTIDAD_CON_CATALOGO.includes(tipo)
    || Boolean(entidadFinancieraPorNombre(nombre, tipo))
    || (nombreActual !== null && nombre === nombreActual);

const crearEntidad = async (req, res) => {
    try {
        const { nombreEntidad, tipoEntidad, recibirPagosPos } = req.body;
        const tiposValidos = ['Banco', 'Billetera Virtual', 'Entidad Crediticia', 'Tarjeta Credito'];
        if (!nombreEntidad?.trim() || !tiposValidos.includes(tipoEntidad))
            return res.status(422).json({ success: false, mensaje: 'Datos inválidos.' });
        if (!nombreEntidadValido(nombreEntidad.trim(), tipoEntidad))
            return res.status(422).json({ success: false, mensaje: MENSAJE_ENTIDAD_CATALOGO });

        const entidad = await Entidades.create({
            nombreEntidad: nombreEntidad.trim(),
            tipoEntidad,
            recibirPagosPos: recibirPagosPos === true || recibirPagosPos === 'true',
        });
        return res.json({ success: true, entidad: entidad.toJSON() });
    } catch (e) {
        console.error('crearEntidad:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al crear la entidad.' });
    }
};

const verDetallesEntidad = async (req, res) => {
    try {
        const { idEntidad } = req.params;
        const entidadInst = await Entidades.findByPk(idEntidad);
        if (!entidadInst) return res.status(404).send('Entidad no encontrada');
        const entidad = entidadInst.toJSON();
        return res.render('./administrador/bankentities/detallesEntidad', {
            pagina: entidad.nombreEntidad,
            currentPath: req.path,
            entidad,
        });
    } catch (e) {
        console.error('verDetallesEntidad:', e);
        return res.status(500).send('Error al cargar entidad');
    }
};

const editarEntidad = async (req, res) => {
    try {
        const { idEntidad } = req.params;
        const { nombreEntidad, tipoEntidad, recibirPagosPos } = req.body;
        const tiposValidos = ['Banco', 'Billetera Virtual', 'Entidad Crediticia', 'Tarjeta Credito'];
        if (!nombreEntidad?.trim() || !tiposValidos.includes(tipoEntidad))
            return res.status(422).json({ success: false, mensaje: 'Datos inválidos.' });

        const actual = await Entidades.findByPk(idEntidad, { attributes: ['nombreEntidad'], raw: true });
        if (!actual) return res.status(404).json({ success: false, mensaje: 'Entidad no encontrada.' });
        if (!nombreEntidadValido(nombreEntidad.trim(), tipoEntidad, actual.nombreEntidad))
            return res.status(422).json({ success: false, mensaje: MENSAJE_ENTIDAD_CATALOGO });

        // La existencia ya se comprobó arriba. No se mira el número de filas afectadas: MySQL
        // devuelve 0 cuando los valores no cambian, y eso respondía "no encontrada" al
        // guardar sin modificar nada.
        await Entidades.update(
            {
                nombreEntidad: nombreEntidad.trim(),
                tipoEntidad,
                recibirPagosPos: recibirPagosPos === true || recibirPagosPos === 'true',
            },
            { where: { idEntidad } }
        );
        return res.json({ success: true, mensaje: 'Entidad actualizada correctamente.' });
    } catch (e) {
        console.error('editarEntidad:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar la entidad.' });
    }
};

const getTransaccionesEntidad = async (req, res) => {
    try {
        const { idEntidad } = req.params;
        const { pagina = 1, exportar, desde, hasta, referencia } = req.query;
        const limit = parseInt(process.env.LIMIT_PER_PAGE) || 10;
        const offset = offsetDePagina(pagina, limit);

        let dateFilter = '';
        const replacements = { idEntidad };

        if (desde) { dateFilter += ' AND fc.fechaEmision >= :desde'; replacements.desde = desde; }
        if (hasta) { dateFilter += ' AND fc.fechaEmision <= :hasta'; replacements.hasta = hasta; }
        if (referencia) { dateFilter += ' AND dpf.nroReferencia LIKE :referencia'; replacements.referencia = `%${referencia}%`; }

        const countSql = `
            SELECT COUNT(*) as total
            FROM DETALLES_PAGOS_FACTURA dpf
            INNER JOIN FACTURA_CLIENTES fc ON dpf.idFacturaCliente = fc.idFacturaCliente
            WHERE dpf.idEntidad = :idEntidad${dateFilter}
        `;

        const dataSql = `
            SELECT
                CONCAT(COALESCE(fc.prefijo,''), fc.numeroFactura) AS nroFactura,
                pdv.nombreComercial AS tienda,
                fc.fechaEmision,
                fc.horaEmision,
                dpf.valor,
                dpf.nroReferencia
            FROM DETALLES_PAGOS_FACTURA dpf
            INNER JOIN FACTURA_CLIENTES fc ON dpf.idFacturaCliente = fc.idFacturaCliente
            INNER JOIN PUNTO_DE_VENTA pdv ON fc.idPuntoDeVenta = pdv.idPuntoDeVenta
            WHERE dpf.idEntidad = :idEntidad${dateFilter}
            ORDER BY fc.fechaEmision DESC, fc.horaEmision DESC
            ${exportar === '1' ? '' : 'LIMIT :limit OFFSET :offset'}
        `;

        const countResult = await db.query(countSql, { replacements, type: Sequelize.QueryTypes.SELECT });
        const total = countResult[0]?.total || 0;

        if (exportar !== '1') { replacements.limit = limit; replacements.offset = offset; }
        const transacciones = await db.query(dataSql, { replacements, type: Sequelize.QueryTypes.SELECT });

        return res.json({
            success: true,
            transacciones,
            total,
            totalPaginas: Math.ceil(total / limit),
            paginaActual: paginaPedida(pagina),
        });
    } catch (e) {
        console.error('getTransaccionesEntidad:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al obtener transacciones.' });
    }
};

export {
    listarEntidades,
    crearEntidad,
    verDetallesEntidad,
    editarEntidad,
    getTransaccionesEntidad
};
