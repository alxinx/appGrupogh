// El handler de login, una sola copia para las dos puertas de ingreso: la del panel y la tienda
// (controller/loginControllers.js) y la del portal del operador (controller/operadorController.js).
// Salió de loginControllers.js para que ningún controlador importe de otro.
import { validationResult } from 'express-validator';
import { Usuarios } from '../models/index.js';
import { igualarTiempoBcrypt, iniciarSesion } from './genToken.js';
import { registrarFalloLogin, limpiarIntentosLogin, intentosRestantes } from '../middlewares/loginRateLimit.js';

/**
 * Arma un handler de login. Lo usan el ingreso del portal (`loginUser`) y el del portal del
 * operador (controller/operadorController.js): una sola copia del limitador, del mensaje
 * único para "no existe" / "contraseña mala" y del tiempo igualado de bcrypt.
 *
 * - `vista`: la plantilla que se repinta con el error.
 * - `datosVista(req)`: datos extra para esa plantilla (títulos, enlaces).
 * - `destino(usuario, req)`: a dónde va una sesión correcta, o null si ese usuario no entra
 *   por esta puerta.
 * - `mensajeOtraPuerta`: si se da, un usuario con la contraseña correcta pero sin entrada
 *   por esta puerta ve ese mensaje (no cuenta como intento fallido: la contraseña era
 *   correcta). Sin él, se trata como credenciales inválidas.
 * - `json`: responde JSON en vez de pintar `vista` (apps de React): `{ ok, mensaje, errores }`
 *   o, al entrar, `{ ok: true, destino }`. Mismas reglas, mismos códigos de estado.
 */
export const crearLogin = ({ vista, datosVista = () => ({}), destino, mensajeOtraPuerta = null, json = false }) => async (req, res)=>{
    // Una sola salida para los dos formatos: la plantilla con sus datos, o el JSON con el
    // primer mensaje a mostrar y el detalle por campo.
    // En JSON, `errores` lleva solo los de cada campo; el general (`msg`) va en `mensaje`.
    const pintar = (status, { errores = {}, usuario } = {}) => {
        if (!json) return res.status(status).render(vista, { ...datosVista(req), titulo: 'Login', errores, usuario });
        const { msg, ...porCampo } = errores;
        return res.status(status).json({ ok: false, mensaje: msg || Object.values(porCampo)[0] || 'No se pudo ingresar.', errores: porCampo });
    };


    //Validacion de los campos de texto.
    const erroresValidacion = validationResult(req);
    const errores = erroresValidacion.array()
    const errsPorCampo = {};
    errores.forEach(err => 
        {
            if (!errsPorCampo[err.path]) {
                errsPorCampo[err.path] = err.msg;
            }
    });


    const {emailUsuario, password}= req.body
    //Valido que todos los campos esten llenos. 
     if (!erroresValidacion.isEmpty()) {
        // 200 en la plantilla (así se pintaba siempre); 400 en JSON, que es un error de datos.
        return pintar(json ? 400 : 200, { errores: errsPorCampo, usuario: { emailUsuario } })
     }


     // Un solo mensaje para "no existe" y "contraseña incorrecta". Distinguirlos permitía
     // enumerar qué correos tienen cuenta, que es el paso previo a un ataque de fuerza bruta.
     const credencialesInvalidas = (motivo) => {
        registrarFalloLogin(req);
        const restantes = intentosRestantes(req);
        console.warn(`[login] intento fallido · ip=${req.ip} · correo=${String(emailUsuario || '').trim().toLowerCase()} · motivo=${motivo} · restantes=${restantes}`);

        return pintar(401, {
            errores: {
                msg : restantes <= 2 && restantes > 0
                    ? `Correo o contraseña incorrectos. Te queda${restantes !== 1 ? 'n' : ''} ${restantes} intento${restantes !== 1 ? 's' : ''}.`
                    : 'Correo o contraseña incorrectos.'
            },
            usuario: { emailUsuario }
        })
     }

     //Verifico que exista el usuario
     const usuario = await Usuarios.findOne({
        where : {emailUsuario}
     })
     // Un correo inexistente también paga una comparación de bcrypt. Sin esto, la respuesta
     // de "no existe" llegaba en ~2 ms y la de "contraseña mala" en ~250 ms (costo 12): el
     // mensaje era el mismo, pero el cronómetro delataba qué correos tienen cuenta.
     if(!usuario) {
        await igualarTiempoBcrypt(password);
        return credencialesInvalidas('usuario inexistente');
     }

     //Verifico que el usuario si tenga la contraseña correcta.
     if(!(await usuario.checkPassword(password))) return credencialesInvalidas('contraseña incorrecta');

     // Un rol sin área (no debería existir: es un ENUM) no puede terminar en redirect(null).
     const urlRedireccion = destino(usuario, req);
     if (!urlRedireccion) {
        if (!mensajeOtraPuerta) return credencialesInvalidas(`rol sin área: ${usuario.permisos}`);
        console.warn(`[login] usuario por otra puerta · ip=${req.ip} · correo=${usuario.emailUsuario} · rol=${usuario.permisos}`);
        return pintar(403, { errores: { msg: mensajeOtraPuerta }, usuario: { emailUsuario: usuario.emailUsuario } });
     }

     // Credenciales correctas: se limpian los contadores para que un error anterior
     // no siga penalizando a este usuario ni a su IP.
     limpiarIntentosLogin(req);
     console.info(`[login] sesión iniciada · ip=${req.ip} · correo=${usuario.emailUsuario} · rol=${usuario.permisos}`);


     iniciarSesion(res, usuario);
     return json ? res.json({ ok: true, destino: urlRedireccion }) : res.redirect(urlRedireccion);


}
