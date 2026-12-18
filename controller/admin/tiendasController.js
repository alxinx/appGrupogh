// Tiendas: alta, edición, perfil y sus pestañas (inventario, personal, documentos, traslados).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { validationResult } from 'express-validator';
import db from '../../config/bd.js';
import { Departamentos, PuntosDeVenta, RegimenFacturacion, Imagenes, Documentacion, Empleados, CajaTienda, Traslados, DetalleTraslados } from '../../models/index.js';
import { RESPONSABILIDADES_FISCALES as responsabiliidadFiscal, TIPOS_PERSONA_JURIDICA as tipoPersonaJuridica, TIPOS_FACTURA as tipoFacturas } from '../../helpers/catalogos.js';
import { getAvailability, paginaPedida, offsetDePagina } from '../../helpers/helpers.js';
import { Sequelize, Op } from 'sequelize';
import { subirComprobantes, borrarComprobantes, urlComprobante } from '../../helpers/comprobantesMovimiento.js';
import { tiendasConEstadoCaja } from '../../helpers/tiendasEstadoCaja.js';
import { obtenerDatosSelectores } from '../../helpers/selectoresUbicacion.js';

const dashboardStores = async (req, res) => {

    const tiendas = await tiendasConEstadoCaja();

    return res.status(201).render('./administrador/stores/homeStores', {
        pagina: "Tiendas",
        subPagina: "Gestión Tiendas",
        currentPath: req.path,
        listaPuntosDeVenta: tiendas
    });
}

//
const newStore = async (req, res) => {

    const dptos = await Departamentos.findAll({
        raw: true,
        attributes: ['id', 'nombre']
    })
    responsabiliidadFiscal
    return res.status(201).render('./administrador/stores/new', {

        pagina: "Tiendas",
        subPagina: "Nueva Tienda",
        currentPath: '/tiendas',
        responsabiliidadFiscal: responsabiliidadFiscal,
        tipoPersonaJuridica: tipoPersonaJuridica,
        tipoFacturas: tipoFacturas,
        departamentos: dptos,
        btn: "Crear Nuevo Punto De Venta"
    })
}

//GUARDO DATOS BÁSICOS DE LA TIENDA.

const saveStoreBasic = async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        const errorMessages = errors.array().map(err => `• ${err.msg}`).join('<br>');
        return res.status(400).json({ success: false, mensaje: errorMessages });
    }

    const {
        idPuntoDeVenta, razonSocial, nombreComercial, tipo, direccionPrincipal,
        departamento, ciudad, telefono, activa,
        taxId, DV, prefijo, resolucionFacturacion, emailRut, footerBill,
        responsabilidades, tipo_organizacion, tipoFactura,
        fechaEmision, fechaVencimiento, nroInicio, nroFin
    } = req.body;

    // 1. LIMPIEZA DE DATOS: Convertir strings vacíos en null para que Sequelize no valide
    const nitLimpio = (taxId && taxId.trim() !== "") ? taxId.trim() : null;
    const dvLimpio = (DV && DV.trim() !== "") ? DV.trim() : null;

    const t = await db.transaction();

    try {
        let sede;

        // --- LÓGICA PASO 1: DATOS BÁSICOS ---
        const datosSede = {
            razonSocial,
            nombreComercial,
            tipo,
            direccionPrincipal,
            departamento,
            ciudad,
            telefono,
            activa: activa === 'on' || activa === true,
            // IMPORTANTE: El nombre de la propiedad debe ser igual al del modelo (taxId y DV)
            taxId: nitLimpio,
            DV: dvLimpio,
            prefijo,
            resolucionFacturacion,
            emailRut,
            footerBill
        };

        if (idPuntoDeVenta && idPuntoDeVenta !== "" && idPuntoDeVenta !== "undefined") {
            sede = await PuntosDeVenta.findByPk(idPuntoDeVenta, { transaction: t });
            if (!sede) {
                await t.rollback();
                return res.status(404).json({ success: false, mensaje: 'La sede no existe' });
            }
            await sede.update(datosSede, { transaction: t });
        } else {
            sede = await PuntosDeVenta.create(datosSede, { transaction: t });
        }

        // --- LÓGICA PASO 2: RÉGIMEN TRIBUTARIO (Solo si hay NIT) ---
        if (nitLimpio) {
            const [regimen, created] = await RegimenFacturacion.findOrCreate({
                where: { idPuntoDeVenta: sede.idPuntoDeVenta, activa: true },
                defaults: {
                    idPuntoDeVenta: sede.idPuntoDeVenta,
                    razonSocial,
                    taxId: nitLimpio,
                    DV: dvLimpio,
                    prefijo,
                    resolucionFacturacion, responsabilidades,
                    tipo_organizacion, tipoFactura,
                    fechaEmision: fechaEmision || null,
                    fechaVencimiento: fechaVencimiento || null,
                    nroInicio: nroInicio || 0,
                    nroFin: nroFin || 1000000
                },
                transaction: t
            });

            if (!created) {
                await regimen.update({
                    razonSocial,
                    taxId: nitLimpio,
                    DV: dvLimpio,
                    prefijo,
                    resolucionFacturacion, responsabilidades,
                    tipo_organizacion, tipoFactura,
                    fechaEmision: fechaEmision || null,
                    fechaVencimiento: fechaVencimiento || null,
                    nroInicio: nroInicio || 0,
                    nroFin: nroFin || 1000000
                }, { transaction: t });
            }
        }

        await t.commit();
        return res.json({
            success: true,
            idPuntoDeVenta: sede.idPuntoDeVenta,
            mensaje: 'Información guardada correctamente'
        });

    } catch (error) {
        await t.rollback();
        if (error.name === 'SequelizeValidationError' || error.name === 'SequelizeUniqueConstraintError') {
            const erroresSequelize = error.errors.map(err => `• ${err.message}`).join('<br>');
            return res.status(400).json({ success: false, mensaje: erroresSequelize });
        }
        console.error("ERROR EN SAVE_STORE_BASIC:", error);
        return res.status(500).json({ success: false, mensaje: 'Error interno en el servidor' });
    }
};

const storeInventory = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    return res.render('./administrador/stores/partials/inventoryList', {
        idPuntoDeVenta,
    });
}

const storeEmployers = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    try {
        const empleados = await Empleados.findAll({
            where: { idPuntoDeVenta },
            attributes: ['idEmpleado', 'PrimerNombre', 'PrimerApellido', 'emailEmpleado', 'NumeroDocumento', 'telefonoContacto', 'codigoEmpleado', 'estado'],
            include: [{ model: PuntosDeVenta, as: 'sede', attributes: ['nombreComercial'] }],
            order: [['PrimerNombre', 'ASC']],
        });

        const estadoBadge = (estado) => {
            const map = {
                activo:     'bg-emerald-100 text-emerald-700',
                suspendido: 'bg-yellow-100 text-yellow-700',
                despedido:  'bg-red-100 text-red-700',
                vacaciones: 'bg-blue-100 text-blue-700',
                enfermedad: 'bg-orange-100 text-orange-700',
                licencia:   'bg-purple-100 text-purple-700',
                otro:       'bg-gray-100 text-gray-600',
            };
            const cls = map[estado] || map.otro;
            return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${cls}">${estado}</span>`;
        };

        const filas = empleados.length === 0
            ? `<tr><td colspan="6" class="px-6 py-10 text-center text-slate-400 text-sm">
                   <i class="fi-rr-user-slash text-2xl block mb-2"></i>
                   No hay empleados asignados a esta tienda.
               </td></tr>`
            : empleados.map(e => {
                const sede = e.sede ? e.sede.nombreComercial : '<span class="text-gray-400 italic text-xs">Sin sede</span>';
                return `
                <tr class="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    <td class="px-6 py-4">
                        <p class="font-bold text-slate-800">${e.PrimerNombre} ${e.PrimerApellido}</p>
                        <p class="text-xs text-slate-400">${e.emailEmpleado || ''}</p>
                        <p class="mt-0.5">${estadoBadge(e.estado)}</p>
                    </td>
                    <td class="px-4 py-4 text-center text-sm text-slate-600">${e.NumeroDocumento || '--'}</td>
                    <td class="px-4 py-4 text-center text-sm text-slate-600">${e.telefonoContacto || '--'}</td>
                    <td class="px-4 py-4 text-center">
                        <span
                            class="codigo-empleado font-mono text-xs bg-slate-100 px-2 py-1 rounded cursor-pointer select-none"
                            style="filter:blur(5px); transition:filter 0.25s ease;"
                            title="Doble clic para revelar"
                        >${e.codigoEmpleado}</span>
                    </td>
                    <td class="px-4 py-4 text-center text-sm text-slate-600">${sede}</td>
                    <td class="px-6 py-4 text-center">
                        <a href="/admin/personal/ver/${e.idEmpleado}" class="btn btn-secondary text-xs">
                            <i class="fi-rr-eye text-xs"></i> Ver más
                        </a>
                    </td>
                </tr>`;
            }).join('');

        res.send(`
            <div class="bg-gray-50 rounded-t-2xl p-3 shadow-sm border border-slate-100 overflow-hidden">
                <h2 class="h2 text-gh-primaryHover">
                    <i class="fi-rr-users-alt"></i> Personal Asignado
                </h2>
                <p class="text-sm text-slate-400">Empleados vinculados a este punto de venta</p>
                <div class="overflow-x-auto pt-4">
                    <table class="w-full text-left text-2xs border-collapse">
                        <thead>
                            <tr class="border-b border-gh-primaryHover text-sm transition-colors">
                                <th class="px-6 py-4 text-gray-600">Empleado</th>
                                <th class="px-4 py-4 text-center text-gray-600">Documento</th>
                                <th class="px-4 py-4 text-center text-gray-600">Teléfono</th>
                                <th class="px-4 py-4 text-center text-gray-600">Código</th>
                                <th class="px-4 py-4 text-center text-gray-600">Sede Asignada</th>
                                <th class="px-6 py-4 text-center text-gray-600"></th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">${filas}</tbody>
                    </table>
                </div>
                <div class="px-4 py-4 bg-slate-50/30 border-t border-slate-100">
                    <p class="text-xs text-slate-400">${empleados.length} empleado${empleados.length !== 1 ? 's' : ''} en esta tienda</p>
                </div>
            </div>
        `);
    } catch (error) {
        console.error('Error en storeEmployers:', error);
        return res.status(500).send(`<div class="p-6 text-center text-red-500">Error al cargar empleados.</div>`);
    }
}

const storeDocuments = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    return res.render('./administrador/stores/views/documentacionTienda', {
        idPuntoDeVenta,
    });
};

// ── TRASLADOS TIENDA: renderiza el partial ────────────────────────────────────
const storeTrasladosTienda = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    return res.render('./administrador/stores/views/trasladosTienda', { idPuntoDeVenta });
};

// ── API: traslados de un PDV (como origen o destino) ─────────────────────────
const getTrasladosTiendaJSON = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const { estado, pagina = 1 } = req.query;
    try {
        const limite = parseInt(process.env.LIMIT_PER_PAGE) || 15;
        const offset = offsetDePagina(pagina, limite);

        const where = { [Op.or]: [{ idOrigen: idPuntoDeVenta }, { idDestino: idPuntoDeVenta }] };
        if (estado) where.estado = estado;

        const { count, rows } = await Traslados.findAndCountAll({
            where,
            include: [
                { model: PuntosDeVenta,    as: 'origen',  attributes: ['nombreComercial'] },
                { model: PuntosDeVenta,    as: 'destino', attributes: ['nombreComercial'] },
                { model: DetalleTraslados, as: 'items',   attributes: ['idDetalleTraslado'] }
            ],
            order: [['fechaEnvio', 'DESC']],
            limit: limite, offset, distinct: true
        });

        return res.json({
            success: true,
            traslados: rows.map(t => ({
                idTraslado:     t.idTraslado,
                codigoTraslado: t.codigoTraslado,
                origen:         t.origen?.nombreComercial  || '—',
                destino:        t.destino?.nombreComercial || '—',
                fechaEnvio:     t.fechaEnvio,
                fechaRecepcion: t.fechaRecepcion,
                estado:         t.estado,
                nroItems:       t.items?.length || 0,
                esOrigen:       t.idOrigen === idPuntoDeVenta
            })),
            totalPaginas: Math.ceil(count / limite),
            paginaActual: paginaPedida(pagina), total: count
        });
    } catch (e) {
        console.error('getTrasladosTiendaJSON:', e);
        return res.status(500).json({ success: false });
    }
};

const verTienda = async (req, res) => {

    const { idPuntoDeVenta } = req.params
    const [puntoVenta, cajaEnCuadre] = await Promise.all([
        PuntosDeVenta.findOne({ where: { idPuntoDeVenta } }),
        // La caja trabada en 'auditoria', si la hay. Con eso el encabezado puede ofrecer
        // el botón de destrabar sin que nadie tenga que entrar a la base a mirarlo.
        CajaTienda.findOne({
            where: { idPuntoDeVenta, estado: 'auditoria', fechaCierre: null },
            attributes: ['idCajaTienda', 'codigo', 'cuadreDesde'],
            raw: true
        })
    ])

    return res.status(201).render('./administrador/stores/viewStore', {
        pagina: req.path,
        subPagina: "Estado de la tienda ",
        currentPath: '/tiendas',
        subPath: process.env.R2_PUBLIC_URL,

        dato: puntoVenta,
        cajaEnCuadre
    })
}

const editarTienda = async (req, res) => {

    const { idPuntoDeVenta } = req.params
    const puntoVenta = await PuntosDeVenta.findOne({
        where: { idPuntoDeVenta: idPuntoDeVenta }
    })

    const datosRegimenFacturacion = await RegimenFacturacion.findOne({
        where: { idPuntoDeVenta: idPuntoDeVenta },
        order: [['createdAt', 'DESC']]
    })

    const { departamentos, ciudades } = await obtenerDatosSelectores(puntoVenta?.departamento);

    //Formateo Fechas:
    // El símbolo ?. detiene la ejecución si el objeto es null y devuelve undefined en lugar de romper la app
    const fechaEmisionFormateada = datosRegimenFacturacion?.fechaEmision
        ? new Date(datosRegimenFacturacion.fechaEmision).toISOString().split('T')[0]
        : "";

    const fechaFinalizacionFormateada = datosRegimenFacturacion?.fechaVencimiento
        ? new Date(datosRegimenFacturacion.fechaVencimiento).toISOString().split('T')[0]
        : "";

    return res.status(201).render('./administrador/stores/new', {
        pagina: req.path,
        subPagina: "Editar Tienda",
        currentPath: '/tiendas',
        dato: puntoVenta,
        datosRegimenFacturacion: datosRegimenFacturacion,
        fechaEmisionFormateada: fechaEmisionFormateada,
        fechaFinalizacionFormateada: fechaFinalizacionFormateada,
        responsabiliidadFiscal: responsabiliidadFiscal,
        tipoPersonaJuridica: tipoPersonaJuridica,
        tipoFacturas: tipoFacturas,
        departamentos: departamentos,
        ciudades: ciudades,
        btn: "Editar Tienda"

    })
}

const filterStoreInventoryJson = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const { busqueda, pagina } = req.query;
    const limit = parseInt(process.env.LIMIT_PER_PAGE) || 5;
    const offset = offsetDePagina(pagina, limit);

    try {
        const searchPattern = `%${busqueda || ''}%`;

        // 1. Get total count for pagination (using UNION)
        const countQuery = `
            SELECT COUNT(*) as total FROM (
                SELECT s.idStock
                FROM STOCKS s
                LEFT JOIN PRODUCTOS p ON s.idProducto = p.idProducto
                LEFT JOIN PACKS pk ON s.idPack = pk.idPack
                WHERE s.idPuntoVenta = :idPuntoDeVenta 
                AND s.idPack IS NOT NULL
                AND (p.nombreProducto LIKE :search OR p.sku LIKE :search OR pk.codigoEtiqueta LIKE :search)
                
                UNION ALL
                
                SELECT s.idProducto
                FROM STOCKS s
                LEFT JOIN PRODUCTOS p ON s.idProducto = p.idProducto
                WHERE s.idPuntoVenta = :idPuntoDeVenta 
                AND s.idPack IS NULL
                AND (p.nombreProducto LIKE :search OR p.sku LIKE :search)
                GROUP BY s.idProducto
            ) as combined`;

        const [countResult] = await db.query(countQuery, {
            replacements: { idPuntoDeVenta, search: searchPattern },
            type: Sequelize.QueryTypes.SELECT
        });

        const totalItems = countResult.total;
        const totalPaginas = Math.ceil(totalItems / limit);

        // 2. Get the paginated data
        const dataQuery = `
            SELECT 
                s.idStock, 
                s.idPack, 
                s.idProducto, 
                s.cantidadExistente as cantidad,
                p.nombreProducto,
                p.sku,
                pk.codigoEtiqueta,
                'pack' as tipoRecord
            FROM STOCKS s
            LEFT JOIN PRODUCTOS p ON s.idProducto = p.idProducto
            LEFT JOIN PACKS pk ON s.idPack = pk.idPack
            WHERE s.idPuntoVenta = :idPuntoDeVenta 
            AND s.idPack IS NOT NULL
            AND (p.nombreProducto LIKE :search OR p.sku LIKE :search OR pk.codigoEtiqueta LIKE :search)
            
            UNION ALL
            
            SELECT 
                NULL as idStock,
                NULL as idPack,
                s.idProducto,
                SUM(s.cantidadExistente) as cantidad,
                p.nombreProducto,
                p.sku,
                NULL as codigoEtiqueta,
                'loose' as tipoRecord
            FROM STOCKS s
            LEFT JOIN PRODUCTOS p ON s.idProducto = p.idProducto
            WHERE s.idPuntoVenta = :idPuntoDeVenta 
            AND s.idPack IS NULL
            AND (p.nombreProducto LIKE :search OR p.sku LIKE :search)
            GROUP BY s.idProducto

            ORDER BY CASE WHEN cantidad <= 0 THEN 1 ELSE 0 END ASC, nombreProducto ASC
            LIMIT :limit OFFSET :offset`;

        const inventory = await db.query(dataQuery, {
            replacements: { idPuntoDeVenta, search: searchPattern, limit, offset },
            type: Sequelize.QueryTypes.SELECT
        });

        // 3. Get images and availability for each item — una sola consulta para toda la
        // página (no una por fila): con LIMIT_PER_PAGE alto esto era una query de imagen
        // por producto suelto en la página, N+1 clásico sobre un listado paginado.
        const idsSueltos = [...new Set(
            inventory
                .filter(item => item.tipoRecord === 'loose' || !item.idPack)
                .map(item => item.idProducto)
        )];
        const imagenesSueltas = idsSueltos.length
            ? await Imagenes.findAll({
                  where: { idProducto: { [Op.in]: idsSueltos }, tipo: 'principal' },
                  attributes: ['idProducto', 'nombreImagen'],
                  raw: true
              })
            : [];
        const mapaImagen = Object.fromEntries(imagenesSueltas.map(img => [img.idProducto, img.nombreImagen]));

        const processedInventory = inventory.map((item) => {
            let imagenUrl = '/img/avatars/bag.webp';
            let displayProducto = item.codigoEtiqueta || item.nombreProducto;
            let displaySku = item.codigoEtiqueta ? '' : item.sku;

            if (item.tipoRecord === 'loose' || !item.idPack) {
                const nombreImagen = mapaImagen[item.idProducto];
                imagenUrl = nombreImagen ? `${process.env.R2_PUBLIC_URL}/productos/${nombreImagen}` : '/img/image-default.webp';
                displayProducto = item.nombreProducto;
                displaySku = item.sku;
            }

            const availability = getAvailability(item.cantidad);

            return {
                ...item,
                imagenUrl,
                displayProducto,
                displaySku,
                availability
            };
        });

        res.json({
            success: true,
            inventory: processedInventory,
            totalPaginas,
            paginaActual: paginaPedida(pagina)
        });

    } catch (error) {
        console.error("ERROR EN filterStoreInventoryJson:", error);
        res.status(500).json({ success: false, mensaje: 'Error al cargar el inventario' });
    }
}

// ─── DOCUMENTOS DE TIENDA ────────────────────────────────────────────────────

const getTiendaDocumentos = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    try {
        const docs = await Documentacion.findAll({
            where: { idPropietario: idPuntoDeVenta, pertenece: 'punto_venta' },
            order: [['createdAt', 'DESC']],
            raw: true
        });
        const r2Base = process.env.R2_PUBLIC_URL;
        const archivos = docs.map(d => ({
            idDocumento:     d.idDocumento,
            nombreDocumento: d.nombreDocumento,
            formato:         d.formato,
            url:             `${r2Base}/${d.keyName}`,
            createdAt:       d.createdAt
        }));
        return res.json({ success: true, archivos });
    } catch (e) {
        console.error('getTiendaDocumentos:', e);
        return res.status(500).json({ success: false });
    }
};

const subirDocumentoTienda = async (req, res) => {
    const { idPuntoDeVenta } = req.params;
    const archivos = req.files || [];
    if (!archivos.length) return res.status(400).json({ success: false, mensaje: 'No se recibió ningún archivo.' });

    const tienda = await PuntosDeVenta.findByPk(idPuntoDeVenta);
    if (!tienda) return res.status(404).json({ success: false, mensaje: 'Tienda no encontrada.' });

    let subidos = [];
    try {
        // Mismo filtro de todos los documentos (helpers/comprobantesMovimiento.js): antes una
        // foto JPG subía tal cual —sin WebP y con sus metadatos— y un PDF sin revisar.
        let docs;
        ({ docs, subidos } = await subirComprobantes({
            archivos, idPropietario: idPuntoDeVenta, pertenece: 'punto_venta',
            prefijo: 'tienda', carpeta: 'tiendas', permitirOffice: true
        }));

        const creados  = await Documentacion.bulkCreate(docs);
        const resultado = creados.map(d => ({
            idDocumento:     d.idDocumento,
            nombreDocumento: d.nombreDocumento,
            formato:         d.formato,
            url:             urlComprobante(d.keyName)
        }));
        return res.json({ success: true, archivos: resultado });

    } catch (e) {
        await borrarComprobantes(subidos);
        if (e.publico) return res.status(400).json({ success: false, mensaje: e.message });
        console.error('subirDocumentoTienda:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al subir el archivo.' });
    }
};

const eliminarDocumentoTienda = async (req, res) => {
    const { idDocumento } = req.params;
    try {
        const doc = await Documentacion.findOne({ where: { idDocumento, pertenece: 'punto_venta' } });
        if (!doc) return res.status(404).json({ success: false, mensaje: 'Documento no encontrado.' });
        await borrarComprobantes([doc.keyName]);   // cada documento en su bucket
        await doc.destroy();
        return res.json({ success: true });
    } catch (e) {
        console.error('eliminarDocumentoTienda:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al eliminar el documento.' });
    }
};

export {
    dashboardStores,
    newStore,
    saveStoreBasic,
    storeInventory,
    storeEmployers,
    storeDocuments,
    storeTrasladosTienda,
    getTrasladosTiendaJSON,
    verTienda,
    editarTienda,
    filterStoreInventoryJson,
    getTiendaDocumentos,
    subirDocumentoTienda,
    eliminarDocumentoTienda
};
