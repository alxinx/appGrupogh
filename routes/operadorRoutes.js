import express from 'express';
import { loginValidation } from '../middlewares/fieldValidations.js';
import { loginRateLimitJson } from '../middlewares/loginRateLimit.js';
import { paginaOperador, sesionOperador, ingresarOperador, salirOperador } from '../controller/operadorController.js';

// Portal del operador (controller/operadorController.js): la app de React y su API JSON.
// Montado en `/operador`; en producción también responde en operador.grupogh.co
// (middlewares/hostOperador.js).
//
// Las rutas nuevas con sesión van con `rutaProtegidaApi, verificarRolApi('OPERADOR')`
// (middlewares/authMiddleware.js): responden 401/403 en JSON, nunca un redirect.
const routes = express.Router();

routes.get('/api/sesion', sesionOperador);
// Mismo freno que el login del portal (comparten contadores por IP y por correo), y antes
// del validador: un bloqueo activo no gasta ni una comparación de bcrypt.
routes.post('/api/ingresar', loginRateLimitJson, loginValidation, ingresarOperador);
routes.post('/api/salir', salirOperador);

// Una ruta de la API que no existe es un 404 JSON, no la página de la app.
routes.all('/api/*', (req, res) => res.status(404).json({ ok: false, mensaje: 'No encontrado.' }));

// Todo lo demás es la app (ella decide qué pantalla mostrar).
routes.get('*', paginaOperador);

export default routes;
