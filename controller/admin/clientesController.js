// Clientes: alta, edición, perfil, documentos, historial y listado.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { Departamentos, Municipios, Documentacion, Clientes, ClientesTributario, ClientesUbicacion, CreditoDisponibleCliente } from '../../models/index.js';
import { crearClienteCompleto, toPascal, TIPOS_DOC_CLIENTE_NATURAL, resolverUbicacionDane } from '../../helpers/clientes.js';
import { Op } from 'sequelize';
import { subirComprobantes, borrarComprobantes } from '../../helpers/comprobantesMovimiento.js';
import { tienePermisoCredito, ubicacionPrincipalCliente, ultimoVendedorCliente } from '../../helpers/clientesPanel.js';
import { offsetDePagina, paginaPedida } from '../../helpers/helpers.js';

const dashboardCustomers = async (req, res) => {
    return res.status(201).render('./administrador/customers', {
        pagina: "Clientes",
        currentPath: req.path
    });
};

// ─── NUEVO CLIENTE — FORMULARIO ───────────────────────────────────────────────
const newCliente = async (req, res) => {
    try {
        const departamentos = await Departamentos.findAll({ raw: true, order: [['nombre', 'ASC']] });
        return res.render('./administrador/customers/new', {
            pagina: 'Clientes',
            subPagina: 'Nuevo Cliente',
            currentPath: req.path,
            departamentos
        });
    } catch (e) {
        console.error('newCliente:', e);
        return res.redirect('/admin/clientes');
    }
};

// ─── NUEVO / EDITAR CLIENTE — piezas compartidas ─────────────────────────────
// El alta y la edición del panel leen el mismo formulario, con las mismas reglas: una
// sola copia de la validación, de los datos de las tres tablas y de los documentos.

/** Valida el body del formulario de cliente. @returns {{ error }} | { numeroDoc, cliente, tributario, ubicacion, idDepartamento, idMunicipio } */
const leerFormularioCliente = (body) => {
    const {
        tipo_persona, tipoDocumento, numero_doc, digito_verif,
        primer_nombre, segundo_nombre, primer_apellido, segundo_apellido,
        razon_social, email, telefono, genero,
        regimen_fiscal, condicion_tributaria,
        ciiu, descripcion_ciiu, fecha_rut,
        idDepartamento, idMunicipio, direccion, codigo_postal
    } = body;

    // NIT queda fuera del tipo de documento de una persona natural (esEmpresa lo fuerza a
    // NIT), así el 400 explica qué pasó en vez de dejar que lo rechace el ENUM.
    const esEmpresa = tipo_persona === 'J';
    if (esEmpresa && !razon_social?.trim()) return { error: 'La razón social es requerida.' };
    if (!esEmpresa && !primer_nombre?.trim()) return { error: 'El primer nombre es requerido.' };
    if (!numero_doc?.trim()) return { error: 'El número de documento es requerido.' };
    if (!esEmpresa && tipoDocumento && !TIPOS_DOC_CLIENTE_NATURAL.includes(tipoDocumento))
        return { error: 'Tipo de documento inválido.' };

    const numeroDoc = numero_doc.trim();
    return {
        numeroDoc, idDepartamento, idMunicipio,
        cliente: {
            tipo_persona:     tipo_persona || 'N',
            tipoDocumento:    esEmpresa ? 'NIT' : (tipoDocumento || 'CC'),
            numero_doc:       numeroDoc,
            digito_verif:     esEmpresa ? (digito_verif?.trim() || null) : null,
            razon_social:     esEmpresa ? toPascal(razon_social) : null,
            primer_nombre:    !esEmpresa ? toPascal(primer_nombre) : null,
            segundo_nombre:   !esEmpresa ? toPascal(segundo_nombre) : null,
            primer_apellido:  !esEmpresa ? toPascal(primer_apellido) : null,
            segundo_apellido: !esEmpresa ? toPascal(segundo_apellido) : null,
            email:            email?.trim().toLowerCase() || null,
            telefono:         telefono?.trim() || null,
            genero:           !esEmpresa ? (genero || null) : null
        },
        tributario: {
            regimen_fiscal:     regimen_fiscal || '49',
            gran_contribuyente: condicion_tributaria === 'gran_contribuyente',
            autorretenedor:     condicion_tributaria === 'autorretenedor',
            agente_retencion:   condicion_tributaria === 'agente_retencion',
            obligado_aduanero:  condicion_tributaria === 'obligado_aduanero',
            ciiu:               ciiu?.trim() || null,
            descripcion_ciiu:   toPascal(descripcion_ciiu),
            fecha_rut:          fecha_rut || null
        },
        ubicacion: { direccion: toPascal(direccion), codigo_postal: codigo_postal?.trim() || null }
    };
};

/**
 * Lo que se revisa contra la base antes de abrir la transacción: documento libre (salvo el
 * del propio cliente al editar) y departamento + ciudad del DANE.
 * @returns {{ status, mensaje }} | {{ ubicacion }} con los datos de CLIENTES_UBICACION.
 */
const revisarClienteEnBase = async (form, { idClienteExcluido = null, contexto }) => {
    try {
        const where = { numero_doc: form.numeroDoc };
        if (idClienteExcluido) where.idCliente = { [Op.ne]: idClienteExcluido };
        if (await Clientes.findOne({ where }))
            return { status: 400, mensaje: `El documento ${form.numeroDoc} ya está registrado para otro cliente.` };
    } catch (e) {
        console.error(`${contexto} – check unicidad:`, e);
        return { status: 500, mensaje: 'Error al validar el documento.' };
    }
    // Departamento y ciudad son obligatorios y se validan contra el DANE (helpers/clientes.js).
    let dane;
    try {
        dane = await resolverUbicacionDane(form.idDepartamento, form.idMunicipio);
    } catch (e) {
        console.error(`${contexto} – ubicación:`, e);
        return { status: 500, mensaje: 'Error al validar la ubicación.' };
    }
    if (!dane.ok) return { status: 400, mensaje: dane.mensaje };
    return {
        ubicacion: {
            idDepartamento:     dane.idDepartamento,
            nombreDepartamento: dane.nombreDepartamento,
            idMunicipio:        dane.idMunicipio,
            nombreMunicipio:    dane.nombreMunicipio,
            ...form.ubicacion
        }
    };
};

/** Sube los documentos del formulario (si vienen) dentro de la transacción; anota las rutas en `subidos`. */
const guardarDocumentosCliente = async (req, idCliente, subidos, transaction) => {
    const archivos = req.files?.documentos || [];
    if (!archivos.length) return;
    // Mismo filtro de todos los documentos (helpers/comprobantesMovimiento.js).
    const { docs, subidos: rutas } = await subirComprobantes({
        archivos, idPropietario: idCliente, pertenece: 'cliente',
        prefijo: 'cli', carpeta: 'clientes', permitirOffice: true, anchoMaximo: 1500
    });
    subidos.push(...rutas);
    await Documentacion.bulkCreate(docs, { transaction });
};

// ─── NUEVO CLIENTE — GUARDAR ──────────────────────────────────────────────────
const saveCliente = async (req, res) => {
    const form = leerFormularioCliente(req.body);
    if (form.error) return res.status(400).json({ success: false, mensaje: form.error });
    const revision = await revisarClienteEnBase(form, { contexto: 'saveCliente' });
    if (revision.mensaje) return res.status(revision.status).json({ success: false, mensaje: revision.mensaje });

    let t = null;
    const uploadedKeys = [];

    try {
        t = await db.transaction();

        // Las tres tablas del alta (cliente + tributario + ubicación) las escribe el helper
        // que comparte con la importación masiva — helpers/clientes.js.
        const idCliente = await crearClienteCompleto({
            ...form.cliente, ...form.tributario, ubicacion: revision.ubicacion
        }, t);

        await guardarDocumentosCliente(req, idCliente, uploadedKeys, t);

        await t.commit();
        return res.json({ success: true, idCliente });

    } catch (e) {
        if (t && !t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(uploadedKeys);
        if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
        console.error('saveCliente:', e.message, e.stack);
        return res.status(500).json({ success: false, mensaje: e.message || 'Error al guardar el cliente.' });
    }
};

// ─── EDITAR CLIENTE — FORMULARIO ─────────────────────────────────────────────
const editarClienteForm = async (req, res) => {
    const { idCliente } = req.params;
    try {
        const [cliente, tributario, ubicacion, departamentos] = await Promise.all([
            Clientes.findByPk(idCliente, { raw: true }),
            ClientesTributario.findOne({ where: { idCliente }, raw: true }),
            ClientesUbicacion.findOne({ where: { idCliente, es_principal: true }, raw: true }),
            Departamentos.findAll({ raw: true, order: [['nombre', 'ASC']] })
        ]);
        if (!cliente) return res.redirect('/admin/clientes');

        let municipios = [];
        if (ubicacion?.idDepartamento) {
            municipios = await Municipios.findAll({ where: { departamento_id: ubicacion.idDepartamento }, order: [['nombre', 'ASC']], raw: true });
        }

        let condicion_tributaria = null;
        if (tributario) {
            if (tributario.gran_contribuyente)  condicion_tributaria = 'gran_contribuyente';
            else if (tributario.autorretenedor)  condicion_tributaria = 'autorretenedor';
            else if (tributario.agente_retencion) condicion_tributaria = 'agente_retencion';
            else if (tributario.obligado_aduanero) condicion_tributaria = 'obligado_aduanero';
        }

        return res.render('./administrador/customers/new', {
            pagina: 'Clientes',
            subPagina: 'Editar Cliente',
            currentPath: req.path,
            modoEdicion: true,
            cliente,
            tributario: tributario || {},
            ubicacion: ubicacion || {},
            municipios,
            condicion_tributaria,
            departamentos
        });
    } catch (e) {
        console.error('editarClienteForm:', e);
        return res.redirect('/admin/clientes');
    }
};

// ─── EDITAR CLIENTE — GUARDAR ─────────────────────────────────────────────────
const updateCliente = async (req, res) => {
    const { idCliente } = req.params;
    const form = leerFormularioCliente(req.body);
    if (form.error) return res.status(400).json({ success: false, mensaje: form.error });
    const revision = await revisarClienteEnBase(form, { idClienteExcluido: idCliente, contexto: 'updateCliente' });
    if (revision.mensaje) return res.status(revision.status).json({ success: false, mensaje: revision.mensaje });

    let t = null;
    const uploadedKeys = [];

    try {
        t = await db.transaction();

        await Clientes.update(form.cliente, { where: { idCliente }, transaction: t });

        const tributarioData = { idCliente, ...form.tributario };
        const trib = await ClientesTributario.findOne({ where: { idCliente }, transaction: t });
        if (trib) await trib.update(tributarioData, { transaction: t });
        else await ClientesTributario.create(tributarioData, { transaction: t });

        // Ubicación ya validada contra el DANE: siempre hay depto y ciudad.
        const ubicData = { idCliente, ...revision.ubicacion, es_principal: true };
        const ubic = await ClientesUbicacion.findOne({ where: { idCliente, es_principal: true }, transaction: t });
        if (ubic) await ubic.update(ubicData, { transaction: t });
        else await ClientesUbicacion.create(ubicData, { transaction: t });

        await guardarDocumentosCliente(req, idCliente, uploadedKeys, t);

        await t.commit();
        return res.json({ success: true, idCliente });

    } catch (e) {
        if (t && !t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(uploadedKeys);
        if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
        console.error('updateCliente:', e.message, e.stack);
        return res.status(500).json({ success: false, mensaje: e.message || 'Error al actualizar el cliente.' });
    }
};

// ─── STATS CLIENTES ───────────────────────────────────────────────────────────
const getClientesStats = async (req, res) => {
    try {
        const ahora  = new Date();
        const hace7  = new Date(ahora); hace7.setDate(ahora.getDate() - 7);   hace7.setHours(0, 0, 0, 0);
        const hace14 = new Date(ahora); hace14.setDate(ahora.getDate() - 14); hace14.setHours(0, 0, 0, 0);
        const hace30 = new Date(ahora); hace30.setDate(ahora.getDate() - 30); hace30.setHours(0, 0, 0, 0);
        const hace60 = new Date(ahora); hace60.setDate(ahora.getDate() - 60); hace60.setHours(0, 0, 0, 0);

        const [
            nuevosActual,
            nuevosAnterior,
            recurrentesRows,
            ticketActualRows,
            ticketAnteriorRows,
            vipRows
        ] = await Promise.all([
            Clientes.count({ where: { idCliente: { [Op.ne]: '0' }, createdAt: { [Op.gte]: hace7 } } }),
            Clientes.count({ where: { idCliente: { [Op.ne]: '0' }, createdAt: { [Op.between]: [hace14, hace7] } } }),

            db.query(`
                SELECT COUNT(*) AS total FROM (
                    SELECT idCliente FROM FACTURA_CLIENTES
                    WHERE createdAt >= :hace14 AND idCliente != '0'
                    GROUP BY idCliente
                    HAVING COUNT(*) > 1
                ) sub
            `, { replacements: { hace14 }, type: db.QueryTypes.SELECT }),

            db.query(`
                SELECT COALESCE(SUM(df.total) / NULLIF(COUNT(DISTINCT fc.idFacturaCliente), 0), 0) AS ticket
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                WHERE fc.createdAt >= :hace30 AND fc.idCliente != '0'
            `, { replacements: { hace30 }, type: db.QueryTypes.SELECT }),

            db.query(`
                SELECT COALESCE(SUM(df.total) / NULLIF(COUNT(DISTINCT fc.idFacturaCliente), 0), 0) AS ticket
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                WHERE fc.createdAt >= :hace60 AND fc.createdAt < :hace30 AND fc.idCliente != '0'
            `, { replacements: { hace60, hace30 }, type: db.QueryTypes.SELECT }),

            db.query(`
                SELECT COUNT(DISTINCT idCliente) AS total FROM (
                    SELECT idCliente FROM FACTURA_CLIENTES
                    WHERE createdAt >= :hace14 AND idCliente != '0'
                    GROUP BY idCliente
                    HAVING COUNT(*) > 5

                    UNION

                    SELECT fc.idCliente
                    FROM FACTURA_CLIENTES fc
                    INNER JOIN (
                        SELECT idFacturaCliente, SUM(total) AS totalFactura
                        FROM DETALLES_FACTURA
                        GROUP BY idFacturaCliente
                    ) df ON df.idFacturaCliente = fc.idFacturaCliente
                    WHERE fc.createdAt >= :hace30 AND df.totalFactura >= 1000000
                          AND fc.idCliente != '0'
                    GROUP BY fc.idCliente
                    HAVING COUNT(*) >= 3
                ) vip
            `, { replacements: { hace14, hace30 }, type: db.QueryTypes.SELECT })
        ]);

        const totalNuevos = nuevosActual || 0;
        const pctNuevos   = nuevosAnterior > 0
            ? Math.round(((totalNuevos - nuevosAnterior) / nuevosAnterior) * 100)
            : null;

        const ticketAct = Math.round(parseFloat(ticketActualRows[0]?.ticket)  || 0);
        const ticketAnt = Math.round(parseFloat(ticketAnteriorRows[0]?.ticket) || 0);
        const pctTicket = ticketAnt > 0
            ? Math.round(((ticketAct - ticketAnt) / ticketAnt) * 100)
            : null;

        return res.json({
            success: true,
            nuevos:      { total: totalNuevos, pct: pctNuevos },
            recurrentes: { total: parseInt(recurrentesRows[0]?.total) || 0 },
            ticket:      { valor: ticketAct, pct: pctTicket },
            vip:         { total: parseInt(vipRows[0]?.total) || 0 }
        });
    } catch (e) {
        console.error('getClientesStats:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── PERFIL CLIENTE ───────────────────────────────────────────────────────────
const getClientePerfil = async (req, res) => {
    const { idCliente } = req.params;
    try {
        const hace14 = new Date(); hace14.setDate(hace14.getDate() - 14); hace14.setHours(0,0,0,0);
        const hace30 = new Date(); hace30.setDate(hace30.getDate() - 30); hace30.setHours(0,0,0,0);

        const [cliente, ubicacion, statsRows, vendedorRows, vip5, vip3, creditoExistente] = await Promise.all([
            Clientes.findOne({
                where: { idCliente },
                raw: true,
                attributes: ['idCliente','tipo_persona','tipoDocumento','numero_doc',
                             'primer_nombre','primer_apellido','razon_social',
                             'email','telefono','genero','activo','credito','createdAt']
            }),

            ubicacionPrincipalCliente(idCliente),

            db.query(`
                SELECT MAX(fc.fechaEmision) AS ultimaCompra,
                       COUNT(DISTINCT fc.idFacturaCliente) AS totalPedidos,
                       COALESCE(SUM(df.total), 0) AS totalComprado,
                       COALESCE(SUM(CASE WHEN fc.estado = 'pendiente' THEN df.total ELSE 0 END), 0) AS cartera,
                       COALESCE(SUM(CASE WHEN fc.estado = 'liquidada' THEN df.total ELSE 0 END), 0) AS totalPagado
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                WHERE fc.idCliente = :idCliente
            `, { replacements: { idCliente }, type: db.QueryTypes.SELECT }),

            ultimoVendedorCliente(idCliente),

            db.query(`
                SELECT COUNT(*) AS cnt FROM FACTURA_CLIENTES
                WHERE idCliente = :idCliente AND createdAt >= :hace14
            `, { replacements: { idCliente, hace14 }, type: db.QueryTypes.SELECT }),

            db.query(`
                SELECT COUNT(*) AS cnt
                FROM FACTURA_CLIENTES fc
                INNER JOIN (SELECT idFacturaCliente, SUM(total) AS totalFactura FROM DETALLES_FACTURA GROUP BY idFacturaCliente) df
                    ON df.idFacturaCliente = fc.idFacturaCliente
                WHERE fc.idCliente = :idCliente AND fc.createdAt >= :hace30 AND df.totalFactura >= 1000000
            `, { replacements: { idCliente, hace30 }, type: db.QueryTypes.SELECT }),

            // La fila tipo='Credito' es única por cliente (nunca se duplica). Si ya existe,
            // el panel debe reactivar/editar esta misma fila en vez de crear otra.
            CreditoDisponibleCliente.findOne({
                where: { idCliente, tipo: 'Credito' },
                attributes: ['idCreditoDisponible', 'valorCreditoCliente', 'creditoDisponible', 'tiempoCredito'],
                raw: true
            })
        ]);

        if (!cliente) return res.status(404).json({ success: false, mensaje: 'Cliente no encontrado' });

        const st  = statsRows[0] || {};
        const ubi = ubicacion[0] || {};
        const esVip = parseInt(vip5[0]?.cnt) > 5 || parseInt(vip3[0]?.cnt) >= 3;
        const puedeActivarCredito = await tienePermisoCredito(req.usuario);

        return res.json({
            success: true,
            cliente,
            ubicacion: ubi,
            stats: {
                ultimaCompra:  st.ultimaCompra || null,
                totalPedidos:  parseInt(st.totalPedidos)    || 0,
                totalComprado: parseFloat(st.totalComprado) || 0,
                cartera:       parseFloat(st.cartera)       || 0,
                totalPagado:   parseFloat(st.totalPagado)   || 0,
                vendedor:      vendedorRows[0]?.vendedor?.trim() || null
            },
            esVip,
            puedeActivarCredito,
            creditoExistente: creditoExistente ? {
                valorCreditoCliente: parseFloat(creditoExistente.valorCreditoCliente),
                creditoDisponible:   parseFloat(creditoExistente.creditoDisponible),
                tiempoCredito:       creditoExistente.tiempoCredito
            } : null
        });
    } catch (e) {
        console.error('getClientePerfil:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── ARCHIVOS DEL CLIENTE ────────────────────────────────────────────────────
const getClienteArchivos = async (req, res) => {
    const { idCliente } = req.params;
    try {
        const docs = await Documentacion.findAll({
            where: { idPropietario: idCliente, pertenece: 'cliente' },
            order: [['createdAt', 'DESC']],
            raw: true
        });
        const r2Base = process.env.R2_PUBLIC_URL;
        const archivos = docs.map(d => ({
            idDocumento:    d.idDocumento,
            nombreDocumento: d.nombreDocumento,
            formato:        d.formato,
            url:            `${r2Base}/${d.keyName}`,
            createdAt:      d.createdAt
        }));
        return res.json({ success: true, archivos });
    } catch (e) {
        console.error('getClienteArchivos:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── ELIMINAR DOCUMENTO DE CLIENTE ───────────────────────────────────────────
const eliminarDocumentoCliente = async (req, res) => {
    const { idDocumento } = req.params;
    try {
        const doc = await Documentacion.findOne({ where: { idDocumento, pertenece: 'cliente' } });
        if (!doc) return res.status(404).json({ success: false, mensaje: 'Documento no encontrado' });
        await borrarComprobantes([doc.keyName]);   // cada documento en su bucket
        await doc.destroy();
        return res.json({ success: true });
    } catch (e) {
        console.error('eliminarDocumentoCliente:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al eliminar el documento' });
    }
};

// ─── HISTORIAL DE COMPRAS DEL CLIENTE ────────────────────────────────────────
const getClienteHistorial = async (req, res) => {
    const { idCliente } = req.params;
    const { pagina = 1 } = req.query;
    const limite = 6;
    const offset = offsetDePagina(pagina, limite);
    try {
        const [rows, countRows] = await Promise.all([
            db.query(`
                SELECT fc.idFacturaCliente, fc.prefijo, fc.numeroFactura,
                       fc.fechaEmision, fc.horaEmision, fc.estado,
                       SUM(df.total) AS total,
                       GROUP_CONCAT(DISTINCT p.nombreProducto ORDER BY p.nombreProducto SEPARATOR ', ') AS concepto,
                       TRIM(CONCAT(COALESCE(e.PrimerNombre,''), ' ', COALESCE(e.PrimerApellido,''))) AS vendedor
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                LEFT JOIN PRODUCTOS p ON p.idProducto = df.idProducto
                LEFT JOIN EMPLEADOS e ON e.idEmpleado = fc.idEmpleado
                WHERE fc.idCliente = :idCliente
                GROUP BY fc.idFacturaCliente, fc.prefijo, fc.numeroFactura,
                         fc.fechaEmision, fc.horaEmision, fc.estado, e.PrimerNombre, e.PrimerApellido
                ORDER BY fc.createdAt DESC
                LIMIT :limite OFFSET :offset
            `, { replacements: { idCliente, limite, offset }, type: db.QueryTypes.SELECT }),

            db.query(`SELECT COUNT(*) AS total FROM FACTURA_CLIENTES WHERE idCliente = :idCliente`,
                { replacements: { idCliente }, type: db.QueryTypes.SELECT })
        ]);

        const total = parseInt(countRows[0]?.total) || 0;
        return res.json({
            success:        true,
            facturas:       rows,
            totalPaginas:   Math.ceil(total / limite),
            paginaActual:   paginaPedida(pagina),
            totalRegistros: total
        });
    } catch (e) {
        console.error('getClienteHistorial:', e);
        return res.status(500).json({ success: false });
    }
};

// ─── CHECK UNICIDAD DOCUMENTO CLIENTE ────────────────────────────────────────
const checkDocumentoCliente = async (req, res) => {
    const { numero } = req.params;
    const { exclude } = req.query;
    try {
        const where = { numero_doc: numero.trim() };
        if (exclude) where.idCliente = { [Op.ne]: exclude };
        const cliente = await Clientes.findOne({ where });
        return res.json({ exists: !!cliente });
    } catch (e) {
        console.error('checkDocumentoCliente:', e);
        return res.status(500).json({ exists: false });
    }
};

// ─── LISTA CLIENTES PAGINADA ──────────────────────────────────────────────────
const filterClientesListJson = async (req, res) => {
    try {
        const { busqueda = '', pagina = 1 } = req.query;
        const limite = parseInt(process.env.LIMIT_PER_PAGE) || 10;
        const offset = offsetDePagina(pagina, limite);
        const term   = busqueda.trim();
        const termLike = term ? `%${term}%` : null;

        const whereClause = termLike
            ? `AND (c.primer_nombre LIKE :term OR c.primer_apellido LIKE :term
                    OR c.razon_social LIKE :term OR c.numero_doc LIKE :term)`
            : '';

        const [rows, countRows] = await Promise.all([
            db.query(`
                SELECT
                    c.idCliente,
                    c.primer_nombre, c.primer_apellido, c.razon_social,
                    c.tipoDocumento, c.numero_doc,
                    uf.fechaEmision AS ultimaCompra,
                    TRIM(CONCAT(COALESCE(e.PrimerNombre,''), ' ', COALESCE(e.PrimerApellido,''))) AS vendedor
                FROM CLIENTES c
                LEFT JOIN (
                    SELECT fc.idCliente,
                           ANY_VALUE(fc.fechaEmision) AS fechaEmision,
                           ANY_VALUE(fc.idEmpleado)   AS idEmpleado
                    FROM FACTURA_CLIENTES fc
                    INNER JOIN (
                        SELECT idCliente, MAX(createdAt) AS maxFecha
                        FROM FACTURA_CLIENTES
                        WHERE idCliente != '0'
                        GROUP BY idCliente
                    ) lf ON lf.idCliente = fc.idCliente AND fc.createdAt = lf.maxFecha
                    GROUP BY fc.idCliente
                ) uf ON uf.idCliente = c.idCliente
                LEFT JOIN EMPLEADOS e ON e.idEmpleado = uf.idEmpleado
                WHERE c.idCliente != '0' ${whereClause}
                ORDER BY c.createdAt DESC
                LIMIT :limite OFFSET :offset
            `, { replacements: { term: termLike, limite, offset }, type: db.QueryTypes.SELECT }),

            db.query(`
                SELECT COUNT(*) AS total
                FROM CLIENTES c
                WHERE c.idCliente != '0' ${whereClause}
            `, { replacements: { term: termLike }, type: db.QueryTypes.SELECT })
        ]);

        const total = parseInt(countRows[0]?.total) || 0;

        return res.json({
            success:        true,
            clientes:       rows,
            totalPaginas:   Math.ceil(total / limite),
            paginaActual:   paginaPedida(pagina),
            totalRegistros: total,
        });
    } catch (e) {
        console.error('filterClientesListJson:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al cargar clientes' });
    }
};

export {
    dashboardCustomers,
    newCliente,
    saveCliente,
    editarClienteForm,
    updateCliente,
    getClientesStats,
    getClientePerfil,
    getClienteArchivos,
    eliminarDocumentoCliente,
    getClienteHistorial,
    checkDocumentoCliente,
    filterClientesListJson
};
