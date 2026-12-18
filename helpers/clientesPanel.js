// Datos del cliente que comparten su perfil y su crédito en el panel, y quién puede tocar el crédito.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import db from '../config/bd.js';
import { PermisosRecursos, PermisosAcciones, UserPermisos } from '../models/index.js';
import { Op } from 'sequelize';

// Dos datos que muestran el perfil del cliente y su página de crédito (una sola copia).
/** Ubicación principal del cliente: [{ direccion, nombreMunicipio, nombreDepartamento }] o []. */
const ubicacionPrincipalCliente = (idCliente) => db.query(`
    SELECT direccion, nombreMunicipio, nombreDepartamento
    FROM CLIENTES_UBICACION WHERE idCliente = :idCliente AND es_principal = 1 LIMIT 1
`, { replacements: { idCliente }, type: db.QueryTypes.SELECT });

/** El vendedor de su última factura: [{ vendedor }] o []. */
const ultimoVendedorCliente = (idCliente) => db.query(`
    SELECT TRIM(CONCAT(COALESCE(e.PrimerNombre,''), ' ', COALESCE(e.PrimerApellido,''))) AS vendedor
    FROM FACTURA_CLIENTES fc
    LEFT JOIN EMPLEADOS e ON e.idEmpleado = fc.idEmpleado
    WHERE fc.idCliente = :idCliente AND fc.idEmpleado IS NOT NULL
    ORDER BY fc.createdAt DESC LIMIT 1
`, { replacements: { idCliente }, type: db.QueryTypes.SELECT });

// ─── HELPER PERMISO CRÉDITO ──────────────────────────────────────────────────
const tienePermisoCredito = async (usuario) => {
    if (!usuario) return false;

    const [recurso, acciones] = await Promise.all([
        PermisosRecursos.findOne({
            where: { nombreRecurso: 'Autorizacion de creditos' },
            raw: true
        }),
        PermisosAcciones.findAll({
            where: { nombreAccion: { [Op.in]: ['CREATE', 'EDIT'] } },
            attributes: ['idAccion'],
            raw: true
        })
    ]);

    if (!recurso || !acciones.length) return false;

    const accionIds = acciones.map(a => a.idAccion);
    const permiso = await UserPermisos.findOne({
        where: {
            idUsuario: usuario.idUsuario,
            idRecurso: recurso.idRecurso,
            idAccion:  { [Op.in]: accionIds }
        }
    });
    return !!permiso;
};

export {
    ubicacionPrincipalCliente,
    ultimoVendedorCliente,
    tienePermisoCredito
};
