// Departamentos y municipios para los formularios del panel (tiendas, empleados, proveedores).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { Departamentos, Municipios } from '../models/index.js';

// Calcula ventas y desglose de pagos de un PDV en un rango. Retorna { ventas, pagos, totalFacturas }.
// "ventas" es solo lo facturado en el rango (no cambia); "pagos" sí suma los abonos a
// crédito de cliente recibidos en el rango vía helpers/abonosCredito.js — la factura que
// pagan puede ser de otro día, así que no se puede encontrar filtrando solo por
// FACTURA_CLIENTES.createdAt (mismo helper que usa el cuadre de caja de tienda en
// storeControllers.js `_calcularTransaccionesCaja`, para no repetir esta consulta).

//PRINCIPAL ADMINISTRADOR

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
