// Proveedores: alta, edición, estado, documentos y cuentas.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../../config/bd.js';
import { Departamentos, PuntosDeVenta, CategoriasDeProvedores, ProvedoresCuentasBancarias, Documentacion, Provedores, FacturaProveedores, CuentasPorPagar, ProvedorEstado } from '../../models/index.js';
import { resolverUbicacionDane } from '../../helpers/clientes.js';
import { TIPOS_DOCUMENTO_PROVEEDOR, normalizarNumeroDocumento } from '../../helpers/tiposDocumento.js';
import { validarCuentasBancarias } from '../../helpers/cuentasBancariasProveedor.js';
import { buscarProveedorPorDocumento, validarDocumentoProveedor, crearProveedorCompleto, cuentasDelPanel, conservarVerificacion, PROVEEDOR_ACTIVO, MOTIVO_ESTADO_MAX, cambiarEstadoProveedor } from '../../helpers/proveedores.js';
import { actorDelPanel } from '../../helpers/inventarioInsumos.js';
import { validarCoordenadas, columnasCoordenadasFormulario } from '../../helpers/geolocalizacion.js';
import { Sequelize } from 'sequelize';
import { subirComprobantes, borrarComprobantes } from '../../helpers/comprobantesMovimiento.js';
import { urlDocumento, esKeyPrivada } from '../../helpers/almacenamientoDocumentos.js';
import { obtenerDatosSelectores } from '../../helpers/selectoresUbicacion.js';
import { ubicacionDeTaller, reubicarTallerPorDireccion } from '../../helpers/ubicacionTalleres.js';
import { GEOCODIFICACION_DISPONIBLE } from '../../helpers/geocodificacion.js';
import { archivosApp } from '../../helpers/appsReact.js';
import { paginaPedida, offsetDePagina } from '../../helpers/helpers.js';


const dashboardSupplier = async (req, res) => {

    const hoySQL       = new Date().toISOString().split('T')[0];
    const en3DiasSQL   = new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0];

    const [categorias, totalProvedores, [[statsCP]], [[statsVencer]], [[statsVencidas]]] = await Promise.all([
        CategoriasDeProvedores.findAll(),
        Provedores.count(),
        db.query(`
            SELECT
                COUNT(*) AS totalFacturas,
                COALESCE(SUM(
                    COALESCE(
                        (SELECT valorPorPagar FROM CUENTAS_POR_PAGAR
                         WHERE idFacturaPro = fp.idFacturaPro
                         ORDER BY createdAt DESC LIMIT 1),
                        fp.valorTotal
                    )
                ), 0) AS totalPorPagar
            FROM FACTURA_PROVEEDORES fp
            WHERE fp.estado = 'Pendiente'
        `),
        db.query(`
            SELECT COUNT(*) AS total
            FROM FACTURA_PROVEEDORES
            WHERE estado = 'Pendiente'
              AND fechaVencimiento IS NOT NULL
              AND fechaVencimiento >= :hoy
              AND fechaVencimiento <= :en3Dias
        `, { replacements: { hoy: hoySQL, en3Dias: en3DiasSQL } }),
        db.query(`
            SELECT COUNT(*) AS total
            FROM FACTURA_PROVEEDORES
            WHERE estado = 'Pendiente'
              AND fechaVencimiento IS NOT NULL
              AND fechaVencimiento < :hoy
        `, { replacements: { hoy: hoySQL } })
    ]);

    const fmtCOP = v => '$' + new Intl.NumberFormat('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);

    return res.status(201).render('./administrador/supplier/homeSupplier', {
        pagina: "Provedores",
        subPagina: "Gestión Provedores",
        currentPath: req.path,
        categorias,
        totalProvedores,
        cuentasPorPagar: {
            total: parseInt(statsCP.totalFacturas)    || 0,
            monto: fmtCOP(parseFloat(statsCP.totalPorPagar) || 0)
        },
        facturasPorVencer: parseInt(statsVencer.total)  || 0,
        facturasVencidas:  parseInt(statsVencidas.total) || 0
    })

}

const newSupplier = async (req, res) => {

    //Importo las categorias de los provedores;
    const categoriasProvedores = await CategoriasDeProvedores.findAll()
    const { departamentos, ciudades } = await obtenerDatosSelectores(req.body?.departamento);

    return res.status(201).render('./administrador/supplier/new', {
        pagina: "Provedores",
        subPagina: "Nuevo Provedor",
        subPath: "nuevo provedor",
        currentPath: req.path,
        btnName: 'Guardar',

        categoriasProvedores,
        departamentos,
        ciudades,
        tiposDocumento: TIPOS_DOCUMENTO_PROVEEDOR
    })

}

//Verifico nits de provedores. 
const verProveedor = async (req, res) => {
    const { idProveedor } = req.params;
    try {
        const [proveedor, categoriasProvedores, departamentos, documentosRaw] = await Promise.all([
            Provedores.findOne({
                where: { idProveedor },
                include: [
                    { model: CategoriasDeProvedores, as: 'categorias', through: { attributes: [] } },
                    { model: ProvedoresCuentasBancarias, as: 'cuentasBancarias', separate: true, order: [['principal', 'DESC'], ['createdAt', 'ASC']] }
                ]
            }),
            CategoriasDeProvedores.findAll(),
            Departamentos.findAll({ raw: true }),
            Documentacion.findAll({
                where: { idPropietario: idProveedor, pertenece: 'provedor' },
                attributes: ['idDocumento', 'nombreDocumento', 'formato', 'keyName', 'createdAt'],
                order: [['createdAt', 'DESC']],
                raw: true
            })
        ]);
        if (!proveedor) return res.redirect('/admin/provedores/');

        // Sin la ruta del objeto: la vista enlaza a verDocumentoProveedor, que firma el enlace
        // en el momento. `privado` solo decide el candado que se muestra.
        const documentos = documentosRaw.map(d => ({
            idDocumento:     d.idDocumento,
            nombreDocumento: d.nombreDocumento,
            formato:         d.formato,
            fecha:           new Date(d.createdAt).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Bogota' }),
            privado:         esKeyPrivada(d.keyName)
        }));

        const historialEstado = await ProvedorEstado.findAll({
            where: { idProveedor },
            attributes: ['accion', 'motivo', 'nombreUsuario', 'createdAt'],
            order: [['createdAt', 'DESC'], ['idRegistro', 'DESC']],
            limit: 20,
            raw: true
        });

        const facturasRaw = await FacturaProveedores.findAll({
            where: { idProveedor },
            include: [
                { model: PuntosDeVenta, as: 'destino', attributes: ['nombreComercial'] },
                { model: CuentasPorPagar, as: 'cuentasPorPagar', attributes: ['valorPorPagar', 'createdAt'], separate: true, order: [['createdAt', 'DESC']] }
            ],
            order: [['fechaFactura', 'DESC']]
        });

        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        const en3Dias = new Date(hoy); en3Dias.setDate(en3Dias.getDate() + 3);
        const fmtCOP = v => '$' + new Intl.NumberFormat('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(parseFloat(v) || 0);
        const fmtFecha = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) : null;

        const facturas = facturasRaw.map(f => {
            const abonos = f.cuentasPorPagar || [];
            const saldo = abonos.length > 0 ? parseFloat(abonos[0].valorPorPagar) : parseFloat(f.valorTotal);
            const fv = f.fechaVencimiento ? new Date(f.fechaVencimiento + 'T00:00:00') : null;
            let vencState = 'normal';
            if (fv && f.estado === 'Pendiente') {
                if (fv < hoy) vencState = 'vencida';
                else if (fv <= en3Dias) vencState = 'proxima';
            }
            return {
                idFacturaPro:     f.idFacturaPro,
                nroFactura:       f.nroFactura,
                fechaFactura:     fmtFecha(f.fechaFactura),
                fechaVencimiento: fmtFecha(f.fechaVencimiento),
                valorTotal:       fmtCOP(f.valorTotal),
                saldoPendiente:   f.estado === 'Pendiente' ? fmtCOP(saldo) : null,
                estado:           f.estado,
                esCredito:        f.esCredito,
                destino:          f.destino?.nombreComercial || '—',
                nroAbonos:        abonos.length,
                vencState
            };
        });

        return res.render('./administrador/supplier/ver', {
            pagina: 'Proveedor',
            subPagina: proveedor.razonSocial,
            proveedor: proveedor.toJSON(),
            categoriasActivas: proveedor.categorias.map(c => c.idCategoria),
            categoriasProvedores,
            departamentos,
            facturas,
            documentos,
            tiposDocumento: TIPOS_DOCUMENTO_PROVEEDOR,
            historialEstado: historialEstado.map(h => ({
                ...h,
                fecha: new Date(h.createdAt).toLocaleString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' })
            })),
            motivoEstadoMax: MOTIVO_ESTADO_MAX,
            // Tarjeta "Ubicación del taller" (solo confeccionistas): app de React ubicacionProveedor.
            ubicacionTaller: await ubicacionDeTaller(idProveedor),
            appUbicacion: archivosApp('ubicacionProveedor'),
            claveMapa: process.env.GOOGLE_MAPS_BROWSER_KEY || '',
            geocodificacion: GEOCODIFICACION_DISPONIBLE,
            currentPath: req.path
        });
    } catch (error) {
        console.error('verProveedor:', error);
        return res.status(500).send('Error al cargar el proveedor.');
    }
};

// POST /admin/provedores/:idProveedor/estado — { accion: 'suspender' | 'reactivar', motivo }.
// Permiso Proveedores EDIT. Las reglas y la constancia viven en helpers/proveedores.js.
const cambiarEstadoProveedorHandler = async (req, res) => {
    const accion = String(req.body?.accion ?? '');
    if (!['suspender', 'reactivar'].includes(accion)) return res.status(422).json({ success: false, mensaje: 'Acción no válida.' });
    try {
        await db.transaction((transaction) => cambiarEstadoProveedor({
            idProveedor: req.params.idProveedor,
            suspender: accion === 'suspender',
            motivo: req.body?.motivo,
            usuario: { idUsuario: req.usuario.idUsuario, nombre: actorDelPanel(req).nombreUsuario }
        }, transaction));
        return res.json({ success: true, mensaje: accion === 'suspender' ? 'Proveedor suspendido.' : 'Proveedor reactivado.' });
    } catch (e) {
        if (e?.publico) return res.status(e.status || 400).json({ success: false, mensaje: e.message });
        console.error('cambiarEstadoProveedor:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo cambiar el estado del proveedor.' });
    }
};

const actualizarProveedor = async (req, res) => {
    const { idProveedor } = req.params;
    try {
        const {
            razonSocial, taxIdSupplier, emailProvedor, telefonoProvedor, telefonoContacto,
            nombreContacto, direccionProvedor, ciudad, departamento, categorias, latitud, longitud
        } = req.body;

        const proveedor = await Provedores.findOne({ where: { idProveedor } });
        if (!proveedor) return res.status(404).json({ success: false, mensaje: 'Proveedor no encontrado.' });

        // Tipo y número: formato y que no lo tenga OTRO proveedor (él mismo queda excluido).
        const documento = await validarDocumentoProveedor(req.body.tipoDocumento, taxIdSupplier, idProveedor);
        if (documento.error) return res.status(400).json({ success: false, mensaje: documento.error });

        // Departamento y ciudad del catálogo DANE: se guardan los códigos, como en el alta.
        const ubicacion = await resolverUbicacionDane(departamento, ciudad);
        if (!ubicacion.ok) return res.status(400).json({ success: false, mensaje: ubicacion.mensaje });
        const coordenadas = latitud !== undefined || longitud !== undefined
            ? validarCoordenadas(latitud, longitud)
            : null;
        if (coordenadas && !coordenadas.ok) return res.status(400).json({ success: false, mensaje: coordenadas.mensaje });

        // Cuentas bancarias: solo se tocan si el formulario las mandó.
        const reemplazarCuentas = req.body.cuentasBancarias !== undefined;
        const cuentasBancarias = reemplazarCuentas ? validarCuentasBancarias(req.body.cuentasBancarias) : { cuentas: [] };
        if (cuentasBancarias.error) return res.status(400).json({ success: false, mensaje: cuentasBancarias.error });

        // ¿Cambió dónde queda? Se compara antes de escribir: un taller se vuelve a ubicar después.
        const cambioDireccion = (direccionProvedor?.trim() || proveedor.direccionProvedor) !== proveedor.direccionProvedor
            || String(ubicacion.idMunicipio ?? '') !== String(proveedor.ciudad ?? '');

        // Proveedor, categorías y cuentas se escriben juntos: si una parte falla, no queda
        // el proveedor actualizado con sus cuentas a medias.
        await db.transaction(async (t) => {

            await proveedor.update({
                tipoDocumento:     documento.tipoDocumento,
                taxIdSupplier:     documento.numero,
                razonSocial:       razonSocial?.trim()       || proveedor.razonSocial,
                emailProvedor:     emailProvedor?.trim()     || proveedor.emailProvedor,
                telefonoProvedor:  telefonoProvedor?.trim()  || proveedor.telefonoProvedor,
                telefonoContacto:  telefonoContacto?.trim()  || proveedor.telefonoContacto,
                nombreContacto:    nombreContacto?.trim()    || proveedor.nombreContacto,
                direccionProvedor: direccionProvedor?.trim() || proveedor.direccionProvedor,
                ...columnasCoordenadasFormulario(proveedor, coordenadas, direccionProvedor?.trim()),
                ciudad:            ubicacion.idMunicipio,
                departamento:      ubicacion.idDepartamento,
            }, { transaction: t });

            // Actualizar categorías
            const cats = Array.isArray(categorias) ? categorias : (categorias ? [categorias] : []);
            const catObjs = cats.length > 0
                ? await CategoriasDeProvedores.findAll({ where: { idCategoria: cats }, transaction: t })
                : [];
            await proveedor.setCategorias(catObjs, { transaction: t });

            // Cuentas: las anteriores quedan borradas lógicamente (paranoid) y se crean las
            // nuevas. Así se conserva a qué cuenta se le pagaba antes.
            // Una cuenta que ya estaba conserva su verificación (helpers/proveedores.js): guardar
            // el formulario no da por verificada una cuenta del registro web que nadie revisó.
            if (reemplazarCuentas) {
                const anteriores = await ProvedoresCuentasBancarias.findAll({ where: { idProveedor }, raw: true, transaction: t });
                await ProvedoresCuentasBancarias.destroy({ where: { idProveedor }, transaction: t });
                if (cuentasBancarias.cuentas.length) {
                    await ProvedoresCuentasBancarias.bulkCreate(
                        conservarVerificacion(cuentasBancarias.cuentas, anteriores, req.usuario?.idUsuario)
                            .map(c => ({ ...c, idProveedor })),
                        { transaction: t }
                    );
                }
            }
        });

        // Después del commit, en su propio try (CLAUDE.md §9): ubicar con Google nunca tumba la edición.
        let ubicacionTaller = null;
        if (cambioDireccion) {
            try { ubicacionTaller = await reubicarTallerPorDireccion(idProveedor); }
            catch (e) { console.error('actualizarProveedor(ubicación):', e); }
        }
        return res.json({
            success: true,
            mensaje: ubicacionTaller ? 'Proveedor actualizado. Cambió la dirección: revisa la ubicación del taller en el mapa.' : 'Proveedor actualizado correctamente.',
            ubicacionTaller
        });
    } catch (error) {
        console.error('actualizarProveedor:', error);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar el proveedor.' });
    }
};

// GET /admin/provedores/documentos/:idDocumento — abre un documento de un proveedor.
// Los nuevos viven en el bucket privado: nunca se publica su ruta, se firma un enlace de
// cinco minutos en el momento de abrirlo (helpers/almacenamientoDocumentos.js) y se
// redirige. Pasa por pPro('READ'): sin permiso sobre proveedores no hay enlace.
const verDocumentoProveedor = async (req, res) => {
    try {
        const doc = await Documentacion.findOne({
            where: { idDocumento: req.params.idDocumento, pertenece: 'provedor' },
            attributes: ['keyName', 'nombreDocumento', 'formato'],
            raw: true
        });
        if (!doc) return res.status(404).send('Documento no encontrado.');
        const extension = String(doc.formato || '').toLowerCase();
        const nombre = /\.[a-z0-9]{2,5}$/i.test(doc.nombreDocumento) ? doc.nombreDocumento : `${doc.nombreDocumento}.${extension}`;
        res.set('Cache-Control', 'no-store');
        return res.redirect(302, await urlDocumento(doc.keyName, { nombre }));
    } catch (error) {
        console.error('verDocumentoProveedor:', error);
        return res.status(500).send('No se pudo abrir el documento.');
    }
};

// POST /admin/provedores/:idProveedor/cuentas/:idCuentaBancaria/verificar
// Confirma una cuenta que dio el proveedor (registro web) después de revisarla contra la
// certificación bancaria. Update condicionado a que siga sin verificar: dos clics o dos
// pestañas no registran dos verificaciones.
const verificarCuentaProveedor = async (req, res) => {
    const { idProveedor, idCuentaBancaria } = req.params;
    try {
        const [filas] = await ProvedoresCuentasBancarias.update(
            { verificada: true, idUsuarioVerifico: req.usuario?.idUsuario ?? null, fechaVerificacion: new Date() },
            { where: { idCuentaBancaria, idProveedor, verificada: false } }
        );
        if (!filas) {
            const cuenta = await ProvedoresCuentasBancarias.findOne({ where: { idCuentaBancaria, idProveedor }, attributes: ['verificada'] });
            if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Esa cuenta ya no existe: recarga la página.' });
            return res.json({ success: true, mensaje: 'La cuenta ya estaba verificada.' });
        }
        return res.json({ success: true, mensaje: 'Cuenta verificada.' });
    } catch (error) {
        console.error('verificarCuentaProveedor:', error);
        return res.status(500).json({ success: false, mensaje: 'No se pudo verificar la cuenta.' });
    }
};

// Documento de un proveedor: buscarProveedorPorDocumento / validarDocumentoProveedor viven en
// helpers/proveedores.js, compartidos con el registro web.

// GET /admin/api/check-nit/:nit?excluir=<idProveedor> — consulta en vivo del formulario.
const checkNitSupplier = async (req, res) => {
    const numero = normalizarNumeroDocumento(req.params.nit);
    const excluir = typeof req.query.excluir === 'string' && req.query.excluir ? req.query.excluir : null;
    if (!numero) return res.json({ exists: false });
    try {
        const otro = await buscarProveedorPorDocumento(numero, excluir);
        return res.json({
            exists:      Boolean(otro),
            razonSocial: otro?.razonSocial ?? null,
            eliminado:   Boolean(otro?.deletedAt)
        });
    } catch (error) {
        console.error('checkNitSupplier:', error);
        return res.status(500).json({ error: 'Error al verificar el documento' });
    }
};

// Nombre legible de cada columna de PROVEDORES, para decir qué dato falta o está mal.
const CAMPOS_PROVEEDOR = {
    razonSocial: 'razón social', taxIdSupplier: 'número de identificación', nombreContacto: 'nombre del contacto',
    direccionProvedor: 'dirección', emailProvedor: 'email (válido)', telefonoContacto: 'teléfono (máx. 10 dígitos)',
    ciudad: 'ciudad', departamento: 'departamento'
};

const saveSupplier = async (req, res) => {
    // 1. Validación básica de campos requeridos (backend backup)
    const { razonSocial, nit, nombreContacto, telefonoContacto, emailProvedor, direccionProvedor,
        departamentoSelect, ciudadSelect, latitud, longitud, "categorias[]": categorias } = req.body;

    // Categorias puede venir como string único o array de strings
    let categoriasArray = [];
    if (Array.isArray(categorias)) {
        categoriasArray = categorias;
    } else if (categorias) {
        categoriasArray = [categorias];
    } else if (req.body.categorias) {
        // Si viene como "categorias" en lugar de "categorias[]" (depende de como lo envíe el frontend)
        if (Array.isArray(req.body.categorias)) categoriasArray = req.body.categorias;
        else categoriasArray = [req.body.categorias];
    }

    if (!razonSocial || !nit || categoriasArray.length === 0) {
        return res.status(400).json({ success: false, mensaje: 'Faltan datos obligatorios (razón social, número de identificación o categorías).' });
    }

    // Tipo y número de documento: formato y que no lo tenga otro proveedor.
    let documento;
    try {
        documento = await validarDocumentoProveedor(req.body.tipoDocumento, nit);
    } catch (e) {
        console.error('saveSupplier – documento:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo verificar el número de identificación.' });
    }
    if (documento.error) return res.status(400).json({ success: false, mensaje: documento.error });

    // Departamento y ciudad del catálogo DANE, con la ciudad dentro del departamento.
    let ubicacion;
    try {
        ubicacion = await resolverUbicacionDane(departamentoSelect, ciudadSelect);
    } catch (e) {
        console.error('saveSupplier – ubicación:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudo validar la ubicación.' });
    }
    if (!ubicacion.ok) return res.status(400).json({ success: false, mensaje: ubicacion.mensaje });
    const coordenadas = validarCoordenadas(latitud, longitud);
    if (!coordenadas.ok) return res.status(400).json({ success: false, mensaje: coordenadas.mensaje });

    // Cuentas bancarias (opcionales): banco del catálogo, tipo y número válidos, una principal.
    const cuentasBancarias = validarCuentasBancarias(req.body.cuentasBancarias);
    if (cuentasBancarias.error) return res.status(400).json({ success: false, mensaje: cuentasBancarias.error });

    const t = await db.transaction();
    const uploadedFiles = []; // Track uploaded files for rollback

    try {
        // 2-3. Proveedor, categorías y cuentas (helpers/proveedores.js, compartido con el
        //      registro web). Las cuentas que carga el panel quedan verificadas por quien las cargó.
        const nuevoProvedor = await crearProveedorCompleto({
            datos: {
                razonSocial,
                tipoDocumento: documento.tipoDocumento,
                taxIdSupplier: documento.numero,
                nombreContacto,
                telefonoContacto,
                emailProvedor,
                direccionProvedor,
                departamento: ubicacion.idDepartamento,
                ciudad: ubicacion.idMunicipio,
                ...columnasCoordenadasFormulario(null, coordenadas, direccionProvedor),
                estado: true
            },
            categorias: categoriasArray,
            cuentas:    cuentasDelPanel(cuentasBancarias.cuentas, req.usuario?.idUsuario)
        }, t);

        const idProveedor = nuevoProvedor.idProveedor;

        // 4. Documentos → bucket PRIVADO, carpeta provedores/{idProveedor}/ (cédulas, RUT,
        //    certificaciones: helpers/almacenamientoDocumentos.js). Pasan el mismo filtro que
        //    los del registro web: tipo real, PDF y Office revisados, imágenes a WebP.
        if (req.files && req.files.length > 0) {
            const { docs, subidos } = await subirComprobantes({
                archivos: req.files, idPropietario: idProveedor, pertenece: 'provedor',
                prefijo: 'doc', carpeta: 'provedores', permitirOffice: true, anchoMaximo: 1500
            });
            uploadedFiles.push(...subidos);
            await Documentacion.bulkCreate(docs, { transaction: t });
        }

        await t.commit();
        res.json({ success: true, mensaje: 'Provedor guardado con éxito', idProveedor: nuevoProvedor.idProveedor, razonSocial: nuevoProvedor.razonSocial });

    } catch (error) {
        if (!t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(uploadedFiles);
        if (error.publico) return res.status(400).json({ success: false, mensaje: error.message });
        console.error("Error en saveSupplier:", error);

        if (error.name === 'SequelizeUniqueConstraintError') {
            return res.status(400).json({ success: false, mensaje: 'Ese número de identificación ya está registrado para otro proveedor.' });
        }
        // Un campo obligatorio vacío o un correo inválido lo detecta el modelo: antes salía
        // como "error interno" (500) y el operador no sabía qué faltaba.
        if (error.name === 'SequelizeValidationError') {
            const faltan = [...new Set(error.errors.map(e => CAMPOS_PROVEEDOR[e.path] || e.path))];
            return res.status(400).json({ success: false, mensaje: `Revisa estos datos del proveedor: ${faltan.join(', ')}.` });
        }
        res.status(500).json({ success: false, mensaje: 'Error interno del servidor al guardar proveedor' });
    }
};

const filterSupplierListJson = async (req, res) => {
    try {
        const { busqueda, categoria, pagina } = req.query;
        //const limit = 10;
        const limit = parseInt(process.env.LIMIT_PER_PAGE) || 10;
        const offset = offsetDePagina(pagina, limit);

        // Los suspendidos no salen en la búsqueda; solo con el filtro "Suspendidos"
        // (helpers/proveedores.js PROVEEDOR_ACTIVO).
        const whereCondition = req.query.estado === 'suspendidos' ? { estado: false } : { ...PROVEEDOR_ACTIVO };

        // Filtro por búsqueda (Nombre, NIT, Contacto)
        if (busqueda) {
            whereCondition[Sequelize.Op.or] = [
                { razonSocial: { [Sequelize.Op.like]: `%${busqueda}%` } },
                { taxIdSupplier: { [Sequelize.Op.like]: `%${busqueda}%` } },
                { nombreContacto: { [Sequelize.Op.like]: `%${busqueda}%` } }
            ];
        }

        // Configuración de filtro por categoría (requiere include)
        const includeOptions = [
            {
                model: CategoriasDeProvedores,
                as: 'categorias',
                attributes: ['idCategoria', 'nombre'],
                through: { attributes: [] } // No traer atributos de la tabla intermedia
            }
        ];

        // Si hay filtro de categoría, lo aplicamos en el include
        if (categoria) {
            includeOptions[0].where = { idCategoria: categoria };
        }

        const { count, rows } = await Provedores.findAndCountAll({
            where: whereCondition,
            include: includeOptions,
            limit,
            offset,
            order: [['createdAt', 'DESC'], ['idProveedor', 'ASC']],
            distinct: true // Importante para contar correctamente con includes
        });

        res.json({
            success: true,
            provedores: rows,
            totalPaginas: Math.ceil(count / limit),
            paginaActual: paginaPedida(pagina),
            totalRegistros: count
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, mensaje: 'Error al obtener proveedores' });
    }
};

export {
    dashboardSupplier,
    newSupplier,
    verProveedor,
    cambiarEstadoProveedorHandler,
    actualizarProveedor,
    verDocumentoProveedor,
    verificarCuentaProveedor,
    checkNitSupplier,
    saveSupplier,
    filterSupplierListJson
};
