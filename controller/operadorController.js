// Portal del operador (personal de corte): por ahora solo el ingreso y una pantalla de
// bienvenida (decidido con el dueño el 2026-12-01; lo que hará el portal se define después).
//
// Se abre en operador.grupogh.co (middlewares/hostOperador.js traduce ese host a `/operador`)
// o, en local, en `/operador`. `baseOperador` es el prefijo de los enlaces de cada caso.

import { crearLogin } from './loginControllers.js';
import { verificarJwt, OPCIONES_COOKIE_SESION } from '../helpers/genToken.js';
import { PORTAL_URL } from '../config/marca.js';

const ROL_OPERADOR = 'OPERADOR';

const baseOperador = (req) => (req.esHostOperador ? '' : '/operador');

/** Datos de la pantalla de ingreso: la misma vista del login, con su texto y sus enlaces. */
const datosIngreso = (req) => ({
    pagina: 'Ingreso de operadores',
    tituloAuth: 'Portal del operador ✂️',
    textoAuth: 'Ingresa con tu correo y tu contraseña.',
    // "Olvidé mi contraseña" vive en el portal; en el subdominio del operador esa ruta no existe.
    enlaceOlvido: `${PORTAL_URL}/forgot`
});

/** GET / — el ingreso. Con una sesión de operador vigente pasa directo al inicio. */
const ingresoOperador = (req, res) => {
    const token = req.cookies?._token;
    if (token) {
        try {
            const { id } = verificarJwt(token);
            // Solo un atajo: el inicio vuelve a verificar la sesión entera (rutaProtegida).
            if (id?.rol === ROL_OPERADOR) return res.redirect(`${baseOperador(req)}/inicio`);
        } catch { /* token vencido o adulterado: se muestra el ingreso */ }
    }
    return res.render('./auth/login', datosIngreso(req));
};

/** POST / — el mismo login del portal, pero solo entra un OPERADOR. */
const loginOperador = crearLogin({
    vista: './auth/login',
    datosVista: datosIngreso,
    destino: (usuario, req) => (usuario.permisos === ROL_OPERADOR ? `${baseOperador(req)}/inicio` : null),
    mensajeOtraPuerta: 'Esta entrada es solo para el personal de corte. Ingresa por el portal de Grupo GH.'
});

/** GET /inicio — pantalla de bienvenida (rutaProtegida + verificarRol('OPERADOR')). */
const inicioOperador = (req, res) => res.render('./operador/inicio', {
    pagina: 'Portal del operador',
    baseOperador: baseOperador(req)
});

/** POST /salir — cierra la sesión y vuelve al ingreso del operador. */
const salirOperador = (req, res) => res.clearCookie('_token', OPCIONES_COOKIE_SESION).redirect(`${baseOperador(req)}/`);

export { ingresoOperador, loginOperador, inicioOperador, salirOperador };
