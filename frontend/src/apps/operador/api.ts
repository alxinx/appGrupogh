import { pedir } from '../../compartido/api';

// API del portal del operador (routes/operadorRoutes.js). Rutas relativas a la raíz: valen
// igual en operador.grupogh.co y en /operador del portal (los dos llegan a /operador/api).
const BASE = '/operador/api';

export type Operador = { nombre: string };
export type Sesion = { usuario: Operador | null; enlaceOlvido: string };

export const consultarSesion = () => pedir<Sesion>(`${BASE}/sesion`);

export const ingresar = (datos: { emailUsuario: string; password: string }) =>
    pedir<{ ok: true; destino: string }>(`${BASE}/ingresar`, { metodo: 'POST', cuerpo: datos });

export const salir = () => pedir<{ ok: true }>(`${BASE}/salir`, { metodo: 'POST' });
