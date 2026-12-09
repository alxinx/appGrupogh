import express from 'express';
import { loginValidation } from '../middlewares/fieldValidations.js';
import { loginRateLimitJson } from '../middlewares/loginRateLimit.js';
import { paginaOperador, sesionOperador, ingresarOperador, salirOperador, tableroOperador, eventosOperador, tenderLoteOperador, finalizarExtendidoOperador, devolverRollosOperador, verificarCodigoOperador, ROL_OPERADOR } from '../controller/operadorController.js';
import { soloDesdeLaApp } from '../middlewares/soloDesdeLaApp.js';
import { rutaProtegidaApi, verificarRolApi } from '../middlewares/authMiddleware.js';
import verificarCodigoEmpleadoAdmin from '../middlewares/verificarCodigoEmpleadoAdmin.js';

// Portal del operador (controller/operadorController.js): la app de React y su API JSON.
// Montado en `/operador`; en producción también responde en operador.grupogh.co
// (middlewares/hostOperador.js).
//
// Las rutas nuevas con sesión van con `rutaProtegidaApi, verificarRolApi('OPERADOR')`
// (middlewares/authMiddleware.js): responden 401/403 en JSON, nunca un redirect.
const routes = express.Router();

// Toda la API responde solo a la app, nunca a la URL escrita en el navegador (404).
routes.use('/api', soloDesdeLaApp);

routes.get('/api/sesion', sesionOperador);
// Mismo freno que el login del portal (comparten contadores por IP y por correo), y antes
// del validador: un bloqueo activo no gasta ni una comparación de bcrypt.
routes.post('/api/ingresar', loginRateLimitJson, loginValidation, ingresarOperador);
routes.post('/api/salir', salirOperador);

// Con sesión de operador: 401/403 en JSON.
const operador = [rutaProtegidaApi, verificarRolApi(ROL_OPERADOR)];
routes.get('/api/tablero', ...operador, tableroOperador);
routes.get('/api/eventos', ...operador, eventosOperador);
routes.post('/api/lotes/:lote/tender', ...operador, tenderLoteOperador);
// Finalizar extendido pide el código del empleado de ESTA sesión (el mismo verificador del
// panel: el código de otro no existe para esta sesión; 5 fallos en 15 min cierran la sesión).
routes.post('/api/lotes/:lote/finalizar', ...operador, verificarCodigoEmpleadoAdmin, finalizarExtendidoOperador);
routes.post('/api/lotes/:lote/devolver', ...operador, verificarCodigoEmpleadoAdmin, devolverRollosOperador);
routes.post('/api/codigo/verificar', ...operador, verificarCodigoEmpleadoAdmin, verificarCodigoOperador);

// Una ruta de la API que no existe es un 404 JSON, no la página de la app.
routes.all('/api/*', (req, res) => res.status(404).json({ ok: false, mensaje: 'No encontrado.' }));

// Todo lo demás es la app (ella decide qué pantalla mostrar).
routes.get('*', paginaOperador);

export default routes;
