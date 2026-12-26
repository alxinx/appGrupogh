import { esDesarrollo } from '../config/entorno.js';

// Rutas que solo existen en desarrollo: en cualquier otro ambiente responden 404, como si
// no estuvieran.
export function soloEnDesarrollo(req, res, next) {
    if (esDesarrollo()) return next();
    return res.status(404).json({ success: false, mensaje: 'No encontrado.' });
}
