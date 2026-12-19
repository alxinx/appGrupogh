// Imágenes de la tienda web en R2 (categorías, banners, secciones, popup): validar y convertir, subir, borrar, y la URL pública base.
// (Salió de controller/webAdminController.js, 2026-12-18.)
import dotenv from 'dotenv';
import s3Client from '../config/r2.js';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { imagenAWebpSegura } from './imagenSegura.js';

dotenv.config();

const R2_BUCKET = process.env.R2_BUCKET_NAME;

const R2_BASE   = process.env.R2_PUBLIC_URL;

async function subirImagenR2(buffer, key, contentType = 'image/webp') {
    await new Upload({ client: s3Client, params: { Bucket: R2_BUCKET, Key: key, Body: buffer, ContentType: contentType } }).done();
    return `${R2_BASE}/${key}`;
}

// Imagen de la tienda web (categoría, banner, sección, popup): verificada por su contenido,
// peso y dimensiones, y convertida a WebP con su encuadre (helpers/imagenSegura.js). Una
// imagen inválida lanza un error `publico`, que el controlador devuelve como 400.
async function imagenWeb(file, opciones = {}) {
    const r = await imagenAWebpSegura(file.buffer, { calidad: 85, ...opciones });
    if (!r.ok) throw Object.assign(new Error(r.mensaje), { publico: true });
    return r.buffer;
}

async function eliminarImagenR2(key) {
    await s3Client.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key })).catch(() => {});
}

export { R2_BASE, subirImagenR2, imagenWeb, eliminarImagenR2 };
