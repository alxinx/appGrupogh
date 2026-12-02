import express from 'express';
import { rutaProtegida, verificarRol } from '../middlewares/authMiddleware.js';
import { loginValidation } from '../middlewares/fieldValidations.js';
import loginRateLimit from '../middlewares/loginRateLimit.js';
import { ingresoOperador, loginOperador, inicioOperador, salirOperador } from '../controller/operadorController.js';

// Portal del operador (controller/operadorController.js). Montado en `/operador`; en
// producción también responde en operador.grupogh.co (middlewares/hostOperador.js).
const routes = express.Router();

routes.get('/', ingresoOperador);
// Mismo freno que el login del portal (comparten contadores por IP y por correo), y antes
// del validador: un bloqueo activo no gasta ni una comparación de bcrypt.
routes.post('/', loginRateLimit, loginValidation, loginOperador);

routes.get('/inicio', rutaProtegida, verificarRol('OPERADOR'), inicioOperador);
routes.post('/salir', salirOperador);

export default routes;
