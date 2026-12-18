// Verificación del código de empleado para el crédito de un cliente (otorgar, modificar,
// suspender, abonar). Valida contra el endpoint del crédito, que es el mismo
// verificarCodigoEmpleadoAdmin del POST: mismo código de la sesión y mismo contador de
// intentos. La usan admin/clientes (adminClientes.js) y el panel de crédito
// (adminClienteCredito.js) como `consultar` de activarVerificacionCodigo.
export const consultarCodigoCredito = async (codigo) => {
    const r = await fetch('/admin/api/clientes/verificar-codigo-credito', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigoEmpleado: codigo })
    });
    const data = await r.json();
    return data.success ? { ...data, nombre: data.empleado?.nombre, idEmpleado: data.empleado?.idEmpleado } : data;
};
