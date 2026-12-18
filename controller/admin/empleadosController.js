// Personal: alta, edición, estado, documentos, permisos y estadísticas del vendedor.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { Upload } from '@aws-sdk/lib-storage';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import s3Client from '../../config/r2.js';
import db from '../../config/bd.js';
import { Departamentos, Municipios, PuntosDeVenta, Documentacion, Empleados, Usuarios, PermisosRecursos, PermisosAcciones, UserPermisos } from '../../models/index.js';
import { CATALOGO_TIPOS_DOCUMENTO, normalizarNumeroDocumento } from '../../helpers/tiposDocumento.js';
import { avisarCambioDePermisos } from '../../helpers/permisosEnVivo.js';
import { CONTRATOS_LABORALES as contratosLaborales } from '../../helpers/catalogos.js';
import { montoNoNegativo, offsetDePagina, paginaPedida } from '../../helpers/helpers.js';
import { mailWelcomeEmployer } from '../../helpers/mailNewEmployer.js';
import { CODIGOS_TIPO_DOCUMENTO_EMPLEADO, validarDatosEmpleado, buscarConflictosEmpleado, responderErroresEmpleado, leerPermisosJSON, verificarPermisosAsignables, rolDeCargo } from '../../helpers/empleados.js';
import { sincronizarContrasenaInicial } from '../../helpers/contrasena.js';
import { Sequelize, Op } from 'sequelize';
import { subirComprobantes, borrarComprobantes } from '../../helpers/comprobantesMovimiento.js';
import { imagenAWebpSegura } from '../../helpers/imagenSegura.js';
import { obtenerDatosSelectores } from '../../helpers/selectoresUbicacion.js';

// Tamaños de las imágenes que no son documentos (helpers/imagenSegura.js, `caja`).
const FOTO_PERFIL     = { ancho: 500,  alto: 500,  ajuste: 'cover' };

//HOME
const dashboardEmployees = async (req, res) => {
    try {
        const inicioMes = new Date(); inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);
        const r2 = process.env.R2_PUBLIC_URL || '';

        // Top 3 vendedores del mes (solo usuarios con rol STORE)
        const topVendedores = await db.query(`
            SELECT
                e.idEmpleado,
                e.PrimerNombre,
                e.PrimerApellido,
                e.imagen,
                SUM(df.total)                       AS totalVendido,
                COUNT(DISTINCT fc.idFacturaCliente) AS nroFacturas
            FROM FACTURA_CLIENTES fc
            INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
            INNER JOIN EMPLEADOS e          ON e.idEmpleado = fc.idEmpleado
            INNER JOIN USUARIOS u           ON u.idUsuario  = e.idUsuario
            WHERE fc.createdAt >= :inicioMes
              AND fc.idEmpleado IS NOT NULL
              AND e.deletedAt  IS NULL
              AND u.permisos   = 'STORE'
            GROUP BY e.idEmpleado, e.PrimerNombre, e.PrimerApellido, e.imagen
            ORDER BY totalVendido DESC
            LIMIT 3
        `, { replacements: { inicioMes }, type: Sequelize.QueryTypes.SELECT });

        // Top productos del vendedor #1
        let topProductos = [];
        if (topVendedores.length > 0) {
            topProductos = await db.query(`
                SELECT
                    p.nombreProducto,
                    SUM(df.cantidad) AS unidades
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                INNER JOIN PRODUCTOS p          ON p.idProducto = df.idProducto
                WHERE fc.createdAt  >= :inicioMes
                  AND fc.idEmpleado  = :idEmpleado
                GROUP BY p.idProducto, p.nombreProducto
                ORDER BY unidades DESC
                LIMIT 3
            `, { replacements: { inicioMes, idEmpleado: topVendedores[0].idEmpleado }, type: Sequelize.QueryTypes.SELECT });
        }

        // Construir URLs de imagen
        const vendedores = topVendedores.map(v => ({
            ...v,
            totalVendido: Math.round(parseFloat(v.totalVendido || 0)),
            fotoUrl: v.imagen ? `${r2}/${v.imagen}` : null,
        }));

        return res.render('./administrador/employeers/homeEmployees', {
            pagina: 'Empleados',
            subPagina: 'Dashboard Empleados',
            subPath: 'dashboard',
            currentPath: req.path,
            vendedores,
            topProductos,
        });
    } catch (e) {
        console.error('dashboardEmployees:', e);
        return res.render('./administrador/employeers/homeEmployees', {
            pagina: 'Empleados',
            subPagina: 'Dashboard Empleados',
            subPath: 'dashboard',
            currentPath: req.path,
            vendedores: [],
            topProductos: [],
        });
    }
}

const newEmployer = async (req, res) => {

    const { departamentos, ciudades } = await obtenerDatosSelectores(req.body?.departamento);

    // Obtener puntos de venta y bodegas para el select condicional
    const puntosDeVenta = await PuntosDeVenta.findAll({
        where: {
            tipo: { [Op.in]: ['Punto de venta', 'Bodega'] }
        },
        raw: true
    });

    return res.status(201).render('./administrador/employeers/new', {
        pagina: "Empleados",
        subPagina: 'Nuevo Empleado',
        subPath: 'newEmployer',
        currentPath: req.path,
        departamentos: departamentos,
        ciudades: ciudades,
        tipoIdentificacion,
        contratosLaborales,
        puntosDeVenta,
        btnName: 'Guardar Empleado'
    })
}

// Verificaciones en vivo del formulario de empleado. Usan las mismas reglas que el
// guardado (helpers/empleados.js `buscarConflictosEmpleado`): antes buscaban solo entre
// los empleados activos y solo en EMPLEADOS, así que decían "libre" a un documento de un
// empleado borrado o a un correo que ya era usuario de otra persona, y el guardado
// reventaba después.
const checkDocumentoPersonal = async (req, res) => {
    const { numero } = req.params;
    const { exclude } = req.query;
    try {
        // El índice único es por número, no por tipo + número.
        const errores = await buscarConflictosEmpleado({
            NumeroDocumento: normalizarNumeroDocumento(numero), conUsuario: false, idEmpleado: exclude || null
        });
        return res.json({ exists: !!errores.NumeroDocumento, mensaje: errores.NumeroDocumento || null });
    } catch (error) {
        console.error("Error en checkDocumentoPersonal:", error);
        return res.status(500).json({ success: false });
    }
}

const checkEmailPersonal = async (req, res) => {
    const email = String(req.params.email || '').trim().toLowerCase();
    const { exclude } = req.query;
    try {
        // Al editar, el correo del propio usuario del empleado no cuenta como ocupado.
        const propio = exclude
            ? await Empleados.findByPk(exclude, { attributes: ['idUsuario'] })
            : null;
        const [empleado, errores] = await Promise.all([
            Empleados.findOne({
                where: { emailEmpleado: email, ...(exclude && { idEmpleado: { [Op.ne]: exclude } }) },
                attributes: ['idEmpleado']
            }),
            buscarConflictosEmpleado({ emailEmpleado: email, conUsuario: true, idUsuario: propio?.idUsuario || null })
        ]);
        return res.json({ exists: !!empleado || !!errores.emailEmpleado });
    } catch (error) {
        console.error("Error en checkEmailPersonal:", error);
        return res.status(500).json({ success: false });
    }
}

const filterEmployeeListJson = async (req, res) => {
    try {
        const { busqueda, pagina = 1 } = req.query;
        const limite = parseInt(process.env.LIMIT_PER_PAGE) || 10;
        const offset = offsetDePagina(pagina, limite);

        let condiciones = {};
        if (busqueda && busqueda.trim() !== '') {
            const term = `%${busqueda.trim()}%`;
            condiciones[Op.or] = [
                { PrimerNombre: { [Op.like]: term } },
                { PrimerApellido: { [Op.like]: term } },
                { NumeroDocumento: { [Op.like]: term } },
                { emailEmpleado: { [Op.like]: term } },
                { codigoEmpleado: { [Op.like]: term } },
            ];
        }

        const { count, rows: empleados } = await Empleados.findAndCountAll({
            where: condiciones,
            include: [{ model: PuntosDeVenta, as: 'sede', attributes: ['idPuntoDeVenta', 'nombreComercial'] }],
            order: [['createdAt', 'DESC'], ['idEmpleado', 'ASC']],
            limit: limite,
            offset,
            distinct: true,
        });

        return res.json({
            success: true,
            empleados,
            totalPaginas: Math.ceil(count / limite),
            paginaActual: paginaPedida(pagina),
            totalRegistros: count,
        });
    } catch (error) {
        console.error('Error en filterEmployeeListJson:', error);
        return res.status(500).json({ success: false, mensaje: 'Error al cargar empleados' });
    }
}

const saveEmployee = async (req, res) => {
    // Se llena si el alta crea permisos; el aviso sale recién después del commit.
    let avisarAlTerminar = null;
    // Igual el correo de bienvenida: si se mandaba dentro de la transacción y después
    // fallaba la foto o un documento, la persona recibía un usuario y un código que no existen.
    let bienvenidaPendiente = null;
    const {
        fechaNacimiento, direccionResidencia,
        departamentoSelect, ciudadSelect, telefonoContacto,
        contactoEmergencia, telefonoEmergencia, fechaIngreso, tipoContrato,
        salarioBase, comisiones
    } = req.body;

    // ── Validación en el servidor (helpers/empleados.js) ─────────────────────────
    // Antes el alta confiaba en el formulario: un POST directo podía crear un empleado sin
    // correo válido o con una sede inexistente.
    const { errores, datos } = await validarDatosEmpleado(req.body);
    if (errores) return responderErroresEmpleado(res, errores);
    // El documento ya viene normalizado (sin espacios ni puntos): es la contraseña inicial.
    const { NumeroDocumento, PrimerNombre, PrimerApellido, emailEmpleado, cargo, areaOperativa } = datos;
    const rol = rolDeCargo(cargo, areaOperativa);

    // Un salario negativo se rechaza, no se guarda como 0: `limpiarPrecio` le borraba el
    // signo y lo convertía en positivo (ver helpers/helpers.js `montoNoNegativo`).
    const salarioBaseLimpio = montoNoNegativo(salarioBase);
    if (salarioBaseLimpio === null) return responderErroresEmpleado(res, { salarioBase: 'El salario base no puede ser negativo.' });

    const conflictos = await buscarConflictosEmpleado({ NumeroDocumento, emailEmpleado, conUsuario: !!rol });
    if (Object.keys(conflictos).length) return responderErroresEmpleado(res, conflictos, 409);

    // Permisos: se validan antes de abrir la transacción (solo lecturas).
    let permisos = [];
    try {
        if (rol) {
            permisos = await verificarPermisosAsignables({
                permisos: leerPermisosJSON(req.body.permisosJSON),
                cargo, quienAsigna: req.usuario
            });
        }
    } catch (e) {
        if (e.publico) return res.status(e.status || 400).json({ success: false, mensaje: e.message });
        console.error('saveEmployee — permisos:', e);
        return res.status(500).json({ success: false, mensaje: 'No se pudieron verificar los permisos.' });
    }

    const t = await db.transaction();
    const uploadedFiles = [];

    try {
        // 1. Código de empleado aleatorio de 5 dígitos. Incluye a los borrados
        // (`paranoid: false`): el índice único de la base también los cuenta.
        let codigoEmpleado;
        do {
            codigoEmpleado = Math.floor(10000 + Math.random() * 90000).toString();
        } while (await Empleados.findOne({ where: { codigoEmpleado }, attributes: ['idEmpleado'], paranoid: false }));

        // 2. Crear registro de empleado (lista explícita de campos, CLAUDE.md §12)
        const empleado = await Empleados.create({
            ...datos,
            telefonoContacto,
            fechaIngreso,
            fechaNacimiento,
            departamento: departamentoSelect,
            ciudad: ciudadSelect,
            direccionResidencia,
            contactoEmergencia,
            telefonoEmergencia,
            tipoContrato,
            salarioBase: salarioBaseLimpio,
            comisiones: comisiones === 'on',
            codigoEmpleado,
            estado: 'activo'
        }, { transaction: t });

        // 3. Crear Usuario si el cargo tiene acceso
        let usuarioCreado = null;
        if (rol) {
            usuarioCreado = await Usuarios.create({
                nombreUsuario: PrimerNombre,
                apellidoUsuario: PrimerApellido,
                emailUsuario: emailEmpleado,
                password: NumeroDocumento,
                permisos: rol
            }, { transaction: t });

            await empleado.update({ idUsuario: usuarioCreado.idUsuario }, { transaction: t });

            // 4. El correo sale después del commit (ver bienvenidaPendiente).
            bienvenidaPendiente = { emailEmpleado, PrimerNombre, codigoEmpleado, rol };
        }

        // 5. Procesar Foto (perfil/)
        if (req.files && req.files.fotoEmpleado) {
            const file = req.files.fotoEmpleado[0];
            const namePhoto = `perfil-${NumeroDocumento}-${Date.now()}.webp`;
            const keyPhoto = `documentacion/empleados/perfil/${namePhoto}`;

            // Imagen verificada por su contenido y recortada a 500×500 (helpers/imagenSegura.js).
            const foto = await imagenAWebpSegura(file.buffer, { caja: FOTO_PERFIL });
            if (!foto.ok) throw Object.assign(new Error(`Foto: ${foto.mensaje}`), { publico: true });
            const buffer = foto.buffer;

            const upload = new Upload({
                client: s3Client,
                params: {
                    Bucket: process.env.R2_BUCKET_NAME,
                    Key: keyPhoto,
                    Body: buffer,
                    ContentType: 'image/webp'
                }
            });

            await upload.done();
            uploadedFiles.push(keyPhoto);
            await empleado.update({ imagen: keyPhoto }, { transaction: t });
        }

        // 6. Guardar permisos en USER_PERMISOS (ya verificados arriba)
        if (usuarioCreado && permisos.length) {
            await UserPermisos.bulkCreate(
                permisos.map(({ idRecurso, idAccion }) => ({ idUsuario: usuarioCreado.idUsuario, idRecurso, idAccion })),
                { transaction: t }
            );
            // El aviso va después del commit, más abajo: acá todavía estamos dentro de
            // la transacción y los permisos no existen para nadie más.
            avisarAlTerminar = usuarioCreado.idUsuario;
        }

        // 7. Procesar Documentos (empleados/)
        if (req.files && req.files.documentos) {
            // Antes subían tal cual llegaban; ahora pasan el filtro de todos los documentos.
            const { docs, subidos } = await subirComprobantes({
                archivos: req.files.documentos, idPropietario: empleado.idEmpleado, pertenece: 'empleado',
                prefijo: 'doc', carpeta: 'empleados', permitirOffice: true
            });
            uploadedFiles.push(...subidos);
            await Documentacion.bulkCreate(docs, { transaction: t });
        }

        await t.commit();
        // Después del commit y fuera del try de la transacción (CLAUDE.md §9): un aviso que
        // falle no puede dejar la petición colgada sobre una transacción ya cerrada.
        avisarCambioDePermisos(avisarAlTerminar);
        // enviarCorreoSes nunca lanza (CLAUDE.md §2); el catch es por si eso cambia.
        if (bienvenidaPendiente) mailWelcomeEmployer(bienvenidaPendiente).catch(() => {});
        res.json({ success: true, mensaje: 'Empleado registrado con éxito. Código: ' + codigoEmpleado });

    } catch (error) {
        if (!t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(uploadedFiles);
        if (error.publico) return res.status(400).json({ success: false, mensaje: error.message });
        // Dos altas simultáneas con el mismo documento o correo: las dos pasan la consulta
        // previa y la segunda choca con el índice único.
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ success: false, mensaje: 'Ya existe un empleado o un usuario con ese documento o correo.' });
        }
        console.error("ERROR SAVE_EMPLOYEE:", error);
        res.status(500).json({ success: false, mensaje: 'No se pudo registrar el empleado. Intenta de nuevo.' });
    }
}

// Tipos de documento de un empleado: el catálogo del proyecto acotado a lo que acepta la
// columna EMPLEADOS.TipoDocumento (su ENUM no tiene PEP). Se lee del modelo para que el
// formulario nunca ofrezca un tipo que la base rechazaría al guardar.
const tipoIdentificacion = CATALOGO_TIPOS_DOCUMENTO.filter(t => CODIGOS_TIPO_DOCUMENTO_EMPLEADO.includes(t.codigo));

const verEmpleado = async (req, res) => {
    const { idEmpleado } = req.params;
    try {
        const [empleado, documentos, departamentos, puntosDeVenta] = await Promise.all([
            Empleados.findByPk(idEmpleado, { raw: true }),
            Documentacion.findAll({
                where: { idPropietario: idEmpleado, pertenece: 'empleado' },
                order: [['createdAt', 'DESC']],
                raw: true
            }),
            Departamentos.findAll({ raw: true }),
            PuntosDeVenta.findAll({
                where: { tipo: { [Op.in]: ['Punto de venta', 'Bodega'] } },
                raw: true
            })
        ]);

        if (!empleado) return res.redirect('/admin/personal');

        const [ciudades, permisosEmpleado] = await Promise.all([
            Municipios.findAll({ where: { departamento_id: empleado.departamento }, raw: true }),
            empleado.idUsuario
                ? UserPermisos.findAll({ where: { idUsuario: empleado.idUsuario }, attributes: ['idRecurso', 'idAccion'], raw: true })
                : []
        ]);

        return res.render('./administrador/employeers/ver', {
            pagina: 'Empleados',
            subPagina: `${empleado.PrimerNombre} ${empleado.PrimerApellido}`,
            currentPath: req.path,
            empleado,
            documentos,
            departamentos,
            ciudades,
            tipoIdentificacion,
            contratosLaborales,
            puntosDeVenta,
            permisosEmpleado,
            btnName: 'Actualizar Empleado',
            r2PublicUrl: process.env.R2_PUBLIC_URL
        });
    } catch (error) {
        console.error('verEmpleado:', error);
        res.redirect('/admin/personal');
    }
};

const actualizarEmpleado = async (req, res) => {
    const { idEmpleado } = req.params;

    // ── 1. EXTRAER CAMPOS ────────────────────────────────────────────────────────
    const {
        fechaNacimiento, direccionResidencia,
        departamentoSelect, ciudadSelect, telefonoContacto,
        contactoEmergencia, telefonoEmergencia, fechaIngreso, tipoContrato,
        salarioBase, comisiones
    } = req.body;

    // ── 2. ESTADO ACTUAL DEL EMPLEADO (la validación necesita su documento vigente) ─
    const empleadoActual = await Empleados.findByPk(idEmpleado, { raw: true });
    if (!empleadoActual) return res.status(404).json({ success: false, mensaje: 'Empleado no encontrado' });

    // ── 3. VALIDACIÓN (la misma del alta, helpers/empleados.js) ──────────────────
    const { errores, datos } = await validarDatosEmpleado(req.body, { documentoVigente: empleadoActual });
    // Un salario negativo se rechaza, no se guarda como 0: `limpiarPrecio` le borraba el
    // signo y lo convertía en positivo (ver helpers/helpers.js `montoNoNegativo`).
    const salarioBaseLimpio = montoNoNegativo(salarioBase);
    if (errores || salarioBaseLimpio === null) {
        return responderErroresEmpleado(res, {
            ...errores,
            ...(salarioBaseLimpio === null && { salarioBase: 'El salario base no puede ser negativo' })
        });
    }
    const { NumeroDocumento, PrimerNombre, PrimerApellido, emailEmpleado, cargo, areaOperativa } = datos;

    // El rol depende del cargo y, en un operario, de su área (solo corte tiene acceso).
    const rolNuevo = rolDeCargo(cargo, areaOperativa);
    const teniRol  = !!rolDeCargo(empleadoActual.cargo, empleadoActual.areaOperativa);   // tenía cuenta de acceso
    const tieneRol = !!rolNuevo;                                                         // necesita cuenta de acceso

    // Documento y correo libres, sin contar al propio empleado ni a su usuario.
    const conflictos = await buscarConflictosEmpleado({
        NumeroDocumento, emailEmpleado, conUsuario: tieneRol,
        idEmpleado, idUsuario: empleadoActual.idUsuario
    });
    if (Object.keys(conflictos).length) return responderErroresEmpleado(res, conflictos, 409);

    // ── 4. PERMISOS: leer y verificar antes de abrir la transacción ──────────────
    // Al editar se verifica solo lo que se AGREGA (paso 5.4): los permisos que el empleado
    // ya tenía no se le exigen a quien edita.
    let permisosDeseados = null;   // null = el formulario no mandó permisos
    try {
        if (tieneRol && req.body.permisosJSON !== undefined) permisosDeseados = leerPermisosJSON(req.body.permisosJSON);
    } catch (e) {
        return res.status(e.status || 400).json({ success: false, mensaje: e.message });
    }

    // ── 5. TRANSACCIÓN PRINCIPAL ─────────────────────────────────────────────────
    const t = await db.transaction();
    const uploadedFiles = [];
    let bienvenidaPendiente = null;
    let usuarioNuevo = null;   // se llena en el CASO A (sin rol → con rol)

    try {
        const empleado = await Empleados.findByPk(idEmpleado, { transaction: t });

        // 5.1 FOTO: subir primero a R2, actualizar DB, borrar la vieja DESPUÉS del commit
        let nuevaFotoKey = null;
        if (req.files?.fotoEmpleado?.[0]) {
            const file = req.files.fotoEmpleado[0];
            // Tipo por contenido, peso y dimensiones (helpers/imagenSegura.js), recortada a 500×500.
            const foto = await imagenAWebpSegura(file.buffer, { caja: FOTO_PERFIL });
            if (!foto.ok) throw Object.assign(new Error(`Foto: ${foto.mensaje}`), { publico: true });

            const keyPhoto = `documentacion/empleados/perfil/perfil-${NumeroDocumento}-${Date.now()}.webp`;
            const buffer   = foto.buffer;
            await new Upload({ client: s3Client, params: { Bucket: process.env.R2_BUCKET_NAME, Key: keyPhoto, Body: buffer, ContentType: 'image/webp' } }).done();
            uploadedFiles.push(keyPhoto);
            nuevaFotoKey = keyPhoto;
        }

        // 5.2 DOCUMENTOS: validar, subir a R2
        let docsData = [];
        if (req.files?.documentos?.length) {
            // Mismo filtro de todos los documentos (helpers/comprobantesMovimiento.js).
            const { docs, subidos } = await subirComprobantes({
                archivos: req.files.documentos, idPropietario: idEmpleado, pertenece: 'empleado',
                prefijo: 'doc', carpeta: 'empleados', permitirOffice: true
            });
            uploadedFiles.push(...subidos);
            docsData = docs;
        }

        // 5.3 ACTUALIZAR TABLA EMPLEADOS (sede, documento, nombres, correo y cargo ya
        // vienen validados y normalizados en `datos`)
        const updatePayload = {
            ...datos,
            telefonoContacto,
            fechaIngreso, fechaNacimiento,
            departamento: departamentoSelect, ciudad: ciudadSelect,
            direccionResidencia, contactoEmergencia, telefonoEmergencia,
            tipoContrato,
            salarioBase: salarioBaseLimpio,
            comisiones: comisiones === 'on',
        };
        if (nuevaFotoKey) updatePayload.imagen = nuevaFotoKey;

        await empleado.update(updatePayload, { transaction: t });

        // 5.4 LÓGICA DE CARGO / USUARIO ──────────────────────────────────────────

        if (!teniRol && tieneRol) {
            // CASO A: sin rol → con rol. El usuario se crea DENTRO de la transacción: antes
            // salía de un findOrCreate previo, que dejaba un usuario huérfano si el resto
            // fallaba y, si el correo ya tenía cuenta, ataba al empleado a la cuenta de otra
            // persona (el correo libre ya se verificó en el paso 3).
            usuarioNuevo = await Usuarios.create({
                nombreUsuario:   PrimerNombre,
                apellidoUsuario: PrimerApellido,
                emailUsuario:    emailEmpleado,
                password:        NumeroDocumento,
                permisos:        rolNuevo,
            }, { transaction: t });
            await empleado.update({ idUsuario: usuarioNuevo.idUsuario }, { transaction: t });

            const permisos = await verificarPermisosAsignables({
                permisos: permisosDeseados || [], cargo, quienAsigna: req.usuario, transaction: t
            });
            if (permisos.length) {
                await UserPermisos.bulkCreate(
                    permisos.map(({ idRecurso, idAccion }) => ({ idUsuario: usuarioNuevo.idUsuario, idRecurso, idAccion })),
                    { transaction: t }
                );
            }

            // El correo de bienvenida sale después del commit: si la transacción se
            // revierte, el acceso que anuncia no existiría.
            bienvenidaPendiente = { emailEmpleado: emailEmpleado.trim(), PrimerNombre: PrimerNombre.trim(), codigoEmpleado: empleadoActual.codigoEmpleado, rol: rolNuevo };

        } else if (teniRol && !tieneRol) {
            // CASO B: con rol → sin rol  → eliminar permisos y usuario
            if (empleadoActual.idUsuario) {
                await UserPermisos.destroy({ where: { idUsuario: empleadoActual.idUsuario }, transaction: t });
                await Usuarios.destroy({ where: { idUsuario: empleadoActual.idUsuario }, transaction: t });
                await empleado.update({ idUsuario: null }, { transaction: t });
            }

        } else if (teniRol && tieneRol && empleadoActual.idUsuario) {
            // CASO C: mantiene (o cambia) rol → sincronizar usuario + diff de permisos
            const usuario = await Usuarios.findByPk(empleadoActual.idUsuario, { transaction: t });
            if (usuario) {
                await usuario.update({
                    permisos:        rolNuevo,
                    emailUsuario:    emailEmpleado,
                    nombreUsuario:   PrimerNombre,
                    apellidoUsuario: PrimerApellido,
                }, { transaction: t });
            }

            // Si se corrigió el documento y la persona nunca cambió su contraseña inicial,
            // la contraseña pasa al documento nuevo (helpers/contrasena.js). Antes quedaba
            // esperando el documento mal escrito y la persona no podía entrar.
            await sincronizarContrasenaInicial({
                idUsuario: empleadoActual.idUsuario,
                documentoAnterior: empleadoActual.NumeroDocumento,
                documentoNuevo: NumeroDocumento,
                transaction: t
            });

            if (permisosDeseados) {
                const deseados = permisosDeseados;
                const actuales = await UserPermisos.findAll({
                    where: { idUsuario: empleadoActual.idUsuario },
                    raw: true,
                    transaction: t,
                });

                const actualSet   = new Set(actuales.map(p => `${p.idRecurso}:${p.idAccion}`));
                const deseadoSet  = new Set(deseados.map(p => `${p.idRecurso}:${p.idAccion}`));
                // Solo lo que se agrega pasa por la verificación: tipo del cargo y, para el
                // panel de administrador, que quien edita tenga ese permiso.
                const porAgregar  = await verificarPermisosAsignables({
                    permisos: deseados.filter(p => !actualSet.has(`${p.idRecurso}:${p.idAccion}`)),
                    cargo, quienAsigna: req.usuario, transaction: t
                });
                const porEliminar = actuales.filter(p => !deseadoSet.has(`${p.idRecurso}:${p.idAccion}`));

                if (porAgregar.length) {
                    await UserPermisos.bulkCreate(
                        porAgregar.map(({ idRecurso, idAccion }) => ({ idUsuario: empleadoActual.idUsuario, idRecurso, idAccion })),
                        { transaction: t }
                    );
                }
                for (const p of porEliminar) {
                    await UserPermisos.destroy({
                        where: { idUsuario: empleadoActual.idUsuario, idRecurso: p.idRecurso, idAccion: p.idAccion },
                        transaction: t,
                    });
                }
            }
        }

        // 5.5 INSERTAR REGISTROS DE DOCUMENTOS EN DB
        if (docsData.length) await Documentacion.bulkCreate(docsData, { transaction: t });

        // ── 6. COMMIT ────────────────────────────────────────────────────────────
        await t.commit();

        // ── 7. SSE: notificar cambio de permisos al usuario afectado ─────────────
        const idUsuarioCambiado =
            (!teniRol && tieneRol)  ? usuarioNuevo?.idUsuario :
            (teniRol)               ? empleadoActual?.idUsuario : null;

        // El aviso sale por el usuario que de verdad cambió: el que acaba de recibir rol, el
        // que ya lo tenía y le movieron los permisos, o el del empleado editado. Antes solo
        // se disparaba si el ROL cambiaba, así que tocar solo las casillas de permisos no
        // avisaba a nadie: la persona seguía con la pantalla como estaba.
        const idUsuarioAvisar = idUsuarioCambiado || empleadoActual?.idUsuario || usuarioNuevo?.idUsuario;
        avisarCambioDePermisos(idUsuarioAvisar);
        if (bienvenidaPendiente) mailWelcomeEmployer(bienvenidaPendiente).catch(() => {});

        // ── 8. BORRAR FOTO ANTERIOR DE R2 (post-commit, best-effort) ─────────────
        if (nuevaFotoKey && empleadoActual.imagen) {
            s3Client.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: empleadoActual.imagen })).catch(() => {});
        }

        res.json({ success: true, mensaje: 'Empleado actualizado con éxito.' });

    } catch (error) {
        if (!t.finished) await t.rollback().catch(() => {});
        await borrarComprobantes(uploadedFiles);
        if (error.publico) return res.status(error.status || 400).json({ success: false, mensaje: error.message });
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).json({ success: false, mensaje: 'Ya existe un empleado o un usuario con ese documento o correo.' });
        }
        console.error('actualizarEmpleado:', error);
        res.status(500).json({ success: false, mensaje: 'No se pudo actualizar el empleado. Intenta de nuevo.' });
    }
};

const eliminarDocumentoEmpleado = async (req, res) => {
    const { idDocumento } = req.params;
    try {
        const doc = await Documentacion.findByPk(idDocumento);
        if (!doc) return res.status(404).json({ success: false, mensaje: 'Documento no encontrado' });
        await borrarComprobantes([doc.keyName]);   // cada documento en su bucket
        await doc.destroy();
        res.json({ success: true });
    } catch (error) {
        console.error('eliminarDocumentoEmpleado:', error);
        res.status(500).json({ success: false, mensaje: 'Error al eliminar el documento' });
    }
};

const cambiarEstadoEmpleado = async (req, res) => {
    const { idEmpleado } = req.params;
    const { estado } = req.body;

    const estadosValidos = ['activo', 'suspendido', 'despedido', 'vacaciones', 'enfermedad', 'licencia', 'otro'];
    if (!estado || !estadosValidos.includes(estado))
        return res.status(422).json({ success: false, mensaje: 'Estado inválido.' });

    try {
        const empleado = await Empleados.findByPk(idEmpleado, { raw: true });
        if (!empleado) return res.status(404).json({ success: false, mensaje: 'Empleado no encontrado.' });

        const t = await db.transaction();
        try {
            await Empleados.update({ estado }, { where: { idEmpleado }, transaction: t });

            if (empleado.idUsuario) {
                if (estado === 'activo') {
                    // Restaurar acceso: hashear NumeroDocumento como nueva contraseña
                    const usuario = await Usuarios.findByPk(empleado.idUsuario, { transaction: t });
                    if (usuario) {
                        usuario.password = empleado.NumeroDocumento;
                        await usuario.save({ transaction: t });
                    }
                } else {
                    // Bloquear acceso: poner password = '0' via query raw (bypass hooks)
                    await db.query(
                        // passwordCambiadoEn cierra también las sesiones que tenía abiertas (authMiddleware). UTC como guarda Sequelize.
                        "UPDATE USUARIOS SET password = '0', passwordCambiadoEn = UTC_TIMESTAMP() WHERE idUsuario = :idUsuario",
                        { replacements: { idUsuario: empleado.idUsuario }, transaction: t }
                    );
                }
            }

            await t.commit();
            res.json({ success: true, mensaje: `Estado actualizado a "${estado}".` });
        } catch (err) {
            await t.rollback().catch(() => {});
            throw err;
        }
    } catch (error) {
        console.error('cambiarEstadoEmpleado:', error);
        res.status(500).json({ success: false, mensaje: 'Error al cambiar el estado: ' + error.message });
    }
};

const getStatsVendedorMes = async (req, res) => {
    try {
        const { idEmpleado } = req.params;
        const inicioMes = new Date(); inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);

        const [resumen, topProductos] = await Promise.all([
            db.query(`
                SELECT
                    COUNT(DISTINCT fc.idFacturaCliente) AS nroFacturas,
                    COALESCE(SUM(df.total), 0)          AS totalVendido
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                WHERE fc.idEmpleado = :idEmpleado
                  AND fc.createdAt >= :inicioMes
            `, { replacements: { idEmpleado, inicioMes }, type: Sequelize.QueryTypes.SELECT }),

            db.query(`
                SELECT
                    p.nombreProducto,
                    SUM(df.cantidad) AS unidades,
                    SUM(df.total)    AS totalProducto
                FROM FACTURA_CLIENTES fc
                INNER JOIN DETALLES_FACTURA df ON df.idFacturaCliente = fc.idFacturaCliente
                INNER JOIN PRODUCTOS p          ON p.idProducto = df.idProducto
                WHERE fc.idEmpleado = :idEmpleado
                  AND fc.createdAt >= :inicioMes
                GROUP BY p.idProducto, p.nombreProducto
                ORDER BY unidades DESC
                LIMIT 5
            `, { replacements: { idEmpleado, inicioMes }, type: Sequelize.QueryTypes.SELECT }),
        ]);

        const nroFacturas    = parseInt(resumen[0]?.nroFacturas   || 0);
        const totalVendido   = Math.round(parseFloat(resumen[0]?.totalVendido || 0));
        const ticketPromedio = nroFacturas > 0 ? Math.round(totalVendido / nroFacturas) : 0;

        return res.json({
            success: true,
            nroFacturas,
            totalVendido,
            ticketPromedio,
            topProductos: topProductos.map(p => ({
                nombreProducto: p.nombreProducto,
                unidades:       Math.round(parseFloat(p.unidades      || 0)),
                totalProducto:  Math.round(parseFloat(p.totalProducto || 0)),
            })),
        });
    } catch (e) {
        console.error('getStatsVendedorMes:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al calcular estadísticas.' });
    }
};

const jsonPermisosRecursos = async (req, res) => {
    try {
        const { tipo } = req.params;
        const recursos = await PermisosRecursos.findAll({
            where: { tipo },
            attributes: ['idRecurso', 'nombreRecurso'],
            order: [['nombreRecurso', 'ASC']],
        });
        res.json(recursos);
    } catch (e) {
        res.status(500).json({ error: 'Error al obtener recursos' });
    }
};

const jsonPermisosAcciones = async (req, res) => {
    try {
        const acciones = await PermisosAcciones.findAll({
            attributes: ['idAccion', 'nombreAccion'],
            order: [['nombreAccion', 'ASC']],
        });
        res.json(acciones);
    } catch (e) {
        res.status(500).json({ error: 'Error al obtener acciones' });
    }
};

export {
    dashboardEmployees,
    newEmployer,
    checkDocumentoPersonal,
    checkEmailPersonal,
    filterEmployeeListJson,
    saveEmployee,
    verEmpleado,
    actualizarEmpleado,
    eliminarDocumentoEmpleado,
    cambiarEstadoEmpleado,
    getStatsVendedorMes,
    jsonPermisosRecursos,
    jsonPermisosAcciones
};
