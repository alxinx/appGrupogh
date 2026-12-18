// Departamentos y municipios para los formularios del panel (tiendas, empleados, proveedores).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { Departamentos, Municipios } from '../models/index.js';

// Departamentos y, si ya hay uno elegido, sus municipios: lo que necesitan los selectores
// de ubicación de los formularios de tienda, proveedor y empleado. Estaba copiada adentro
// de cada controlador que pinta uno de esos formularios.
const obtenerDatosSelectores = async (idDepartamento) => {
    const [departamentos, ciudades] = await Promise.all([
        Departamentos.findAll({ raw: true }),
        idDepartamento
            ? Municipios.findAll({ where: { departamento_id: idDepartamento }, raw: true })
            : Promise.resolve([])
    ]);
    return { departamentos, ciudades };
};

export {
    obtenerDatosSelectores
};
