// Clientes de la tienda: listado, detalle y alta desde el POS.
// (Salió de controller/storeControllers.js, 2026-12-18.)
import { Clientes, ClientesTributario, ClientesUbicacion, Municipios, Documentacion, CreditoDisponibleCliente } from '../../models/index.js';
import db from '../../config/bd.js';
import { subirComprobantes, borrarComprobantes } from '../../helpers/comprobantesMovimiento.js';
import { creditoClienteResumen, SQL_SALDO_VIGENTE_FACTURA } from '../../helpers/abonosCredito.js';
import { round2 as _round2 } from '../../helpers/formatMoney.js';
import { TIPOS_DOC_CLIENTE, resolverUbicacionDane, toPascal, normalizarResponsabilidades } from '../../helpers/clientes.js';

// ─── MIS CLIENTES (crédito pendiente en esta tienda) ─────────────────────────
// Página nueva del menú de tienda — protegida igual que Pedidos Web / Caja y ventas: el
// gate real está en storeMiddleware.cargarPuntoDeVenta (folder '/clientes' en
// PERMISOS_RECURSOS, ver seed/migracionPermisoMisClientes.js), que corre antes de
// llegar acá para toda ruta GET bajo /store que no tenga "/json/", "/api/", "/pdf/" o
// "/sse/" como segmento de ruta — por eso ninguna de las dos rutas de abajo usa esos
// segmentos: quedar afuera de ese patrón las dejaría sin el chequeo de permiso fino.
//
// Todo se filtra por req.idPuntoDeVenta (la tienda del empleado logueado, nunca un
// parámetro de la URL): un vendedor solo puede ver clientes con deuda en SU tienda, no
// en las demás — ni por casualidad, ni cambiando el id en la barra de direcciones.
const misClientesPage = async (req, res) => {
    try {
        const idPuntoDeVenta = req.idPuntoDeVenta;
        if (!idPuntoDeVenta) {
            return res.render('./tienda/clientes/lista', {
                pagina: 'Mis Clientes', currentPath: req.path,
                clientes: [], totalRegistros: 0
            });
        }

        const rows = await db.query(`
            SELECT c.idCliente, c.tipo_persona, c.razon_social,
                   c.primer_nombre, c.segundo_nombre, c.primer_apellido, c.segundo_apellido,
                   c.tipoDocumento, c.numero_doc, c.telefono,
                   COUNT(fc.idFacturaCliente)                              AS facturasPendientes,
                   SUM(COALESCE(ult.valorPorPagar, fc.total))              AS deudaTotal,
                   MAX(DATEDIFF(CURDATE(), fc.fechaEmision))               AS diasMaxTranscurridos
            FROM FACTURA_CLIENTES fc
            INNER JOIN CLIENTES c ON c.idCliente = fc.idCliente
            LEFT JOIN (${SQL_SALDO_VIGENTE_FACTURA}) ult ON ult.idFacturaCliente = fc.idFacturaCliente
            WHERE fc.credito = 1 AND fc.estado = 'pendiente' AND fc.idPuntoDeVenta = :idPuntoDeVenta
            GROUP BY c.idCliente
            ORDER BY deudaTotal DESC
        `, { replacements: { idPuntoDeVenta }, type: db.QueryTypes.SELECT });

        const idsClientes = rows.map(r => r.idCliente);
        const tiemposCredito = idsClientes.length
            ? await CreditoDisponibleCliente.findAll({
                where: { idCliente: idsClientes, tipo: 'Credito' },
                attributes: ['idCliente', 'tiempoCredito'],
                raw: true
            })
            : [];
        const tiempoPorCliente = new Map(tiemposCredito.map(t => [t.idCliente, t.tiempoCredito]));

        const clientes = rows.map(r => {
            const nombre = r.tipo_persona === 'J'
                ? (r.razon_social || '')
                : [r.primer_nombre, r.segundo_nombre, r.primer_apellido, r.segundo_apellido].filter(Boolean).join(' ');
            const tiempoCredito = tiempoPorCliente.get(r.idCliente) ?? null;
            const diasMax = parseInt(r.diasMaxTranscurridos) || 0;
            const enMora = tiempoCredito != null && diasMax > tiempoCredito;
            return {
                idCliente: r.idCliente,
                nombre: nombre || 'Cliente',
                documento: `${r.tipoDocumento || 'CC'} ${r.numero_doc || ''}`.trim(),
                telefono: r.telefono,
                facturasPendientes: parseInt(r.facturasPendientes) || 0,
                deudaTotal: parseFloat(r.deudaTotal) || 0,
                diasMaxTranscurridos: diasMax,
                enMora
            };
        });

        return res.render('./tienda/clientes/lista', {
            pagina: 'Mis Clientes',
            currentPath: req.path,
            clientes,
            totalRegistros: clientes.length
        });
    } catch (e) {
        console.error('misClientesPage:', e);
        return res.render('./tienda/clientes/lista', {
            pagina: 'Mis Clientes', currentPath: req.path,
            clientes: [], totalRegistros: 0
        });
    }
};

// Detalle de un cliente puntual — solo si tiene deuda de crédito EN ESTA TIENDA. Sin ese
// filtro, cambiar el id en la URL dejaría ver la deuda de cualquier cliente del sistema
// completo, así fuera de otra sede; con él, un 404 genérico es lo único que se puede
// sacar probando ids al azar (no dice "existe pero no es de tu tienda" vs "no existe").
const misClienteDetallePage = async (req, res) => {
    const { idCliente } = req.params;
    try {
        const idPuntoDeVenta = req.idPuntoDeVenta;
        const cliente = await Clientes.findByPk(idCliente, { raw: true });
        if (!cliente || !idPuntoDeVenta) return res.redirect('/store/clientes');

        const facturas = await db.query(`
            SELECT fc.idFacturaCliente, fc.prefijo, fc.numeroFactura, fc.fechaEmision, fc.total,
                   DATEDIFF(CURDATE(), fc.fechaEmision) AS diasTranscurridos,
                   ult.valorPorPagar AS deudaUltima
            FROM FACTURA_CLIENTES fc
            LEFT JOIN (${SQL_SALDO_VIGENTE_FACTURA}) ult ON ult.idFacturaCliente = fc.idFacturaCliente
            WHERE fc.idCliente = :idCliente AND fc.idPuntoDeVenta = :idPuntoDeVenta
                  AND fc.credito = 1 AND fc.estado = 'pendiente'
            ORDER BY fc.fechaEmision ASC
        `, { replacements: { idCliente, idPuntoDeVenta }, type: db.QueryTypes.SELECT });

        // Ningún resultado: o el cliente no tiene deuda, o la tiene en otra tienda — en
        // los dos casos, acá no hay nada que este vendedor deba ver.
        if (!facturas.length) return res.redirect('/store/clientes');

        const creditoDisponible = await CreditoDisponibleCliente.findOne({
            where: { idCliente, tipo: 'Credito' }, raw: true
        });
        const tiempoCredito = creditoDisponible?.tiempoCredito ?? null;

        // Cupo y consumido son globales al cliente (todas las tiendas), no solo esta — el
        // cupo lo asigna administración una sola vez para el cliente, no por sede (helpers/
        // abonosCredito.js `creditoClienteResumen`, misma consulta que ya usaba el panel de
        // admin).
        const { cupoTotal: valorTotalCredito, consumido: valorConsumido } = await creditoClienteResumen(idCliente);
        const pctConsumido = valorTotalCredito > 0 ? Math.min(100, _round2((valorConsumido / valorTotalCredito) * 100)) : 0;

        const nombre = cliente.tipo_persona === 'J'
            ? (cliente.razon_social || '')
            : [cliente.primer_nombre, cliente.segundo_nombre, cliente.primer_apellido, cliente.segundo_apellido].filter(Boolean).join(' ');

        const facturasVista = facturas.map(f => {
            const total = parseFloat(f.total);
            const deudaActual = f.deudaUltima != null ? parseFloat(f.deudaUltima) : total;
            const diasTranscurridos = parseInt(f.diasTranscurridos);
            const enMora = tiempoCredito != null && diasTranscurridos > tiempoCredito;
            return {
                idFacturaCliente: f.idFacturaCliente,
                nroFactura: `${f.prefijo || ''}${f.numeroFactura}`,
                fechaEmision: f.fechaEmision,
                diasTranscurridos,
                valorOriginal: total,
                abonado: _round2(total - deudaActual),
                deudaActual,
                enMora
            };
        });

        return res.render('./tienda/clientes/detalle', {
            pagina: 'Mis Clientes',
            currentPath: '/clientes',
            cliente: { idCliente: cliente.idCliente, nombre: nombre || 'Cliente', documento: `${cliente.tipoDocumento || 'CC'} ${cliente.numero_doc || ''}`.trim(), telefono: cliente.telefono },
            facturas: facturasVista,
            deudaTotal: _round2(facturasVista.reduce((s, f) => s + f.deudaActual, 0)),
            valorTotalCredito,
            valorConsumido,
            pctConsumido
        });
    } catch (e) {
        console.error('misClienteDetallePage:', e);
        return res.redirect('/store/clientes');
    }
};

const getMunicipiosStoreJSON = async (req, res) => {
    const { deptoId } = req.params;
    try {
        const municipios = await Municipios.findAll({
            where: { departamento_id: deptoId },
            attributes: ['id', 'nombre'],
            order: [['nombre', 'ASC']],
            raw: true
        });
        return res.json(municipios);
    } catch (e) {
        return res.status(500).json([]);
    }
};

const guardarCliente = async (req, res) => {
    const {
        tipo_persona: tipo_personaRaw,
        tipoDocumento, numero_doc, digito_verif,
        razon_social, primer_nombre, segundo_nombre, primer_apellido, segundo_apellido,
        email, telefono,
        regimen_fiscal, responsabilidad_fiscal,
        gran_contribuyente, autorretenedor, agente_retencion, obligado_aduanero,
        ciiu, descripcion_ciiu, fecha_rut,
        idDepartamento, idMunicipio, direccion
    } = req.body;

    if (!tipoDocumento || !numero_doc) {
        return res.status(400).json({ success: false, mensaje: 'Tipo y número de documento son requeridos.' });
    }
    if (!TIPOS_DOC_CLIENTE.includes(tipoDocumento)) {
        return res.status(400).json({ success: false, mensaje: 'Tipo de documento inválido.' });
    }

    // Departamento y ciudad son obligatorios y se validan contra el DANE ANTES de abrir la
    // transacción: un cliente sin ellos no se registra. Los nombres salen del catálogo, no
    // del texto del select que manda el navegador.
    let ubicacion;
    try {
        ubicacion = await resolverUbicacionDane(idDepartamento, idMunicipio);
    } catch (e) {
        console.error('guardarCliente – ubicación:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al validar la ubicación.' });
    }
    if (!ubicacion.ok) return res.status(400).json({ success: false, mensaje: ubicacion.mensaje });

    // Si el documento ya existe, la tienda EDITA; si no, CREA. Se resuelve antes de abrir
    // la transacción porque de eso depende qué campos se aceptan.
    let existente;
    try {
        existente = await Clientes.findOne({ where: { numero_doc: numero_doc.trim() } });
    } catch (e) {
        console.error('guardarCliente – búsqueda:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al buscar el cliente.' });
    }

    // El Cliente Genérico es el de las ventas sin factura: no se renombra desde una caja.
    if (existente?.idCliente === '0') {
        return res.status(400).json({ success: false, mensaje: 'El Cliente Genérico no se puede modificar.' });
    }

    // La edición desde la tienda solo toca nombre, email, ciudad y dirección. El resto
    // (tipo y número de documento, teléfono, datos tributarios, RUT) es del administrador:
    // se ignora aunque venga en el body, porque el bloqueo del modal es solo comodidad.
    // Qué campos son "el nombre" lo decide el cliente guardado, no la pestaña del modal, y
    // con la misma regla con la que el modal elige la pestaña: un NIT lleva razón social
    // aunque sea de una persona natural (así se importaron, con los nombres en null).
    const esEmpresaGuardada = existente?.tipo_persona === 'J' || existente?.tipoDocumento === 'NIT';
    if (existente) {
        const nombreVacio = esEmpresaGuardada
            ? !razon_social?.trim()
            : (!primer_nombre?.trim() || !primer_apellido?.trim());
        if (nombreVacio) {
            return res.status(400).json({
                success: false,
                mensaje: esEmpresaGuardada ? 'La razón social es requerida.' : 'El primer nombre y el primer apellido son requeridos.'
            });
        }
    }

    const tipo_persona = tipo_personaRaw || (tipoDocumento === 'NIT' ? 'J' : 'N');
    const esEmpresa    = tipo_persona === 'J';
    const toBool       = (v) => v === 'true' || v === true;

    const t = await db.transaction();
    const rutSubido = [];   // rutas en R2, para borrarlas si la transacción falla
    let idCliente;
    let guardado;

    try {
        if (existente) {
            const editables = esEmpresaGuardada
                ? { razon_social: toPascal(razon_social) }
                : {
                    primer_nombre:    toPascal(primer_nombre),
                    segundo_nombre:   toPascal(segundo_nombre),
                    primer_apellido:  toPascal(primer_apellido),
                    segundo_apellido: toPascal(segundo_apellido)
                };
            editables.email = email?.trim().toLowerCase() || null;
            await existente.update(editables, { transaction: t });
            idCliente = existente.idCliente;
            guardado  = existente;
        } else {
            guardado = await Clientes.create({
                tipo_persona,
                tipoDocumento,
                numero_doc:       numero_doc.trim(),
                digito_verif:     digito_verif || null,
                razon_social:     toPascal(razon_social),
                primer_nombre:    toPascal(primer_nombre),
                segundo_nombre:   toPascal(segundo_nombre),
                primer_apellido:  toPascal(primer_apellido),
                segundo_apellido: toPascal(segundo_apellido),
                email:            email?.trim().toLowerCase() || null,
                telefono:         telefono?.trim() || null,
                activo:           true
            }, { transaction: t });
            idCliente = guardado.idCliente;
        }

        // Tributario (solo al crear, y solo si es empresa)
        if (!existente && esEmpresa && regimen_fiscal) {
            const tribExist = await ClientesTributario.findOne({ where: { idCliente }, transaction: t });
            const tribData = {
                regimen_fiscal,
                // Filtrada contra la lista DIAN; nula si no se declaró ninguna.
                responsabilidad_fiscal: normalizarResponsabilidades(responsabilidad_fiscal),
                gran_contribuyente: toBool(gran_contribuyente),
                autorretenedor:     toBool(autorretenedor),
                agente_retencion:   toBool(agente_retencion),
                obligado_aduanero:  toBool(obligado_aduanero),
                ciiu:               ciiu || null,
                descripcion_ciiu:   toPascal(descripcion_ciiu),
                fecha_rut:          fecha_rut || null
            };
            if (tribExist) {
                await tribExist.update(tribData, { transaction: t });
            } else {
                await ClientesTributario.create({ idCliente, ...tribData }, { transaction: t });
            }
        }

        // Ubicación (ya validada contra el DANE arriba: siempre hay depto y ciudad)
        {
            const ubExist = await ClientesUbicacion.findOne({ where: { idCliente, es_principal: true }, transaction: t });
            const ubData = {
                idDepartamento:     ubicacion.idDepartamento,
                nombreDepartamento: ubicacion.nombreDepartamento,
                idMunicipio:        ubicacion.idMunicipio,
                nombreMunicipio:    ubicacion.nombreMunicipio,
                direccion:          direccion?.trim() || null,
                es_principal:       true
            };
            if (ubExist) {
                await ubExist.update(ubData, { transaction: t });
            } else {
                await ClientesUbicacion.create({ idCliente, ...ubData }, { transaction: t });
            }
        }

        // RUT (solo al crear: sobre un cliente existente lo carga el administrador)
        // Mismo filtro de todos los documentos (helpers/comprobantesMovimiento.js): tipo real,
        // PDF revisado, imagen a WebP.
        if (!existente && req.file) {
            const { docs, subidos } = await subirComprobantes({
                archivos: [req.file], idPropietario: idCliente, pertenece: 'cliente',
                prefijo: 'rut', carpeta: 'clientes', anchoMaximo: 1500
            });
            rutSubido.push(...subidos);
            await Documentacion.bulkCreate(docs.map(d => ({ ...d, nombreDocumento: 'RUT' })), { transaction: t });
        }

        await t.commit();
    } catch (e) {
        if (!t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(rutSubido);
        if (e.publico) return res.status(400).json({ success: false, mensaje: `RUT: ${e.message}` });
        console.error('guardarCliente:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al guardar el cliente.' });
    }

    // Lo que se muestra sale de lo guardado, no del body: en una edición el tipo y el
    // documento son los del cliente, aunque el navegador haya mandado otros.
    const nombreDisplay = (guardado.tipo_persona === 'J' || guardado.tipoDocumento === 'NIT')
        ? (guardado.razon_social || `${guardado.primer_nombre || ''} ${guardado.primer_apellido || ''}`.trim())
        : `${guardado.primer_nombre || ''} ${guardado.primer_apellido || ''}`.trim();

    return res.json({
        success:   true,
        idCliente,
        editado:   Boolean(existente),
        nombre:    nombreDisplay,
        documento: `${guardado.tipoDocumento} ${guardado.numero_doc}`
    });
};

export {
    misClientesPage,
    misClienteDetallePage,
    getMunicipiosStoreJSON,
    guardarCliente
};
