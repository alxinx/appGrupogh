import dotenv from 'dotenv';
dotenv.config();

// Modo desarrollo: hay que pedirlo con NODE_ENV=development en el .env local. Sin la variable
// se asume que NO lo es, para que un servidor mal configurado no abra acciones destructivas.
// El Dockerfile fija NODE_ENV=production, que manda sobre cualquier .env.
export const esDesarrollo = () => process.env.NODE_ENV === 'development';
