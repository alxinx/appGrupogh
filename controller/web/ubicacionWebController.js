// Datos públicos para los formularios del sitio: departamentos, municipios (DANE) y CIIU.
// (Salió de controller/webApiController.js, 2026-12-18.)
import { descripcionCiiu } from '../../helpers/ciiu.js';
import { Departamentos, Municipios } from '../../models/index.js';

// GET /api/web/departamentos — para el select de departamento del checkout (envío a
// domicilio). Mismo listado que ya usa el admin, expuesto acá sin sesión.
export const getDepartamentosPublico = async (req, res) => {
    try {
        const departamentos = await Departamentos.findAll({
            attributes: ['id', 'nombre'],
            order: [['nombre', 'ASC']]
        });
        return res.json({ departamentos });
    } catch (e) {
        console.error('webApi.getDepartamentosPublico:', e);
        return res.status(500).json({ error: 'Error al obtener departamentos' });
    }
};

// GET /api/web/ciiu/:codigo — actividad económica de un código CIIU: la usa el registro
// público de clientes para llenar la descripción sola al escribir el código.
export const getCiiuPublico = (req, res) => {
    const descripcion = descripcionCiiu(req.params.codigo);
    // El catálogo casi nunca cambia: el navegador y Cloudflare guardan cada código un día y
    // la mayoría de las consultas no llegan a este servidor. Un código inexistente se guarda
    // solo 5 minutos, por si se corrige el catálogo.
    if (!descripcion) {
        res.set('Cache-Control', 'public, max-age=300');
        return res.status(404).json({ success: false, mensaje: 'No encontramos ese código CIIU.' });
    }
    res.set('Cache-Control', 'public, max-age=86400');
    return res.json({ success: true, codigo: req.params.codigo, descripcion });
};

// GET /api/web/municipios/:idDepartamento — cascada del select de municipio en el
// checkout, mismo criterio que /admin/json/municipios/:id pero sin sesión.
export const getMunicipiosPublico = async (req, res) => {
    try {
        const municipios = await Municipios.findAll({
            where: { departamento_id: req.params.idDepartamento },
            attributes: ['id', 'nombre'],
            order: [['nombre', 'ASC']]
        });
        return res.json({ municipios });
    } catch (e) {
        console.error('webApi.getMunicipiosPublico:', e);
        return res.status(500).json({ error: 'Error al obtener municipios' });
    }
};
