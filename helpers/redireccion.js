
const redireccion = (rol)=>{
    if(rol === 'ADMIN'){
        return '/admin'
    }else if(rol === 'STORE'){
        return '/store'

    }else if(rol === 'EMPLOYER'){
        // Bodega trabaja desde el área de tienda; /admin solo admite ADMIN (index.js).
        return '/store'

    }else if(rol === 'OPERADOR'){
        // Personal de corte: su portal (routes/operadorRoutes.js). En producción también
        // tiene subdominio propio, operador.grupogh.co (config/marca.js OPERADOR_URL).
        return '/operador/inicio'
    }
    return null
}

export {
    redireccion
}