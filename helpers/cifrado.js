import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

// Cifrado reversible (AES-256-GCM) para lo que hay que poder volver a mostrar y no debe quedar
// legible en la base: hoy, el enlace del portal de proveedores (para "Copiar enlace"). La base
// sigue guardando también la huella SHA-256, que es la que abre el portal; esto solo permite
// recuperar el enlace desde el panel.
//
// La llave vive en el entorno (Parameter Store en producción), nunca en la base:
//   LLAVE_CIFRADO = 32 bytes en base64   →   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
// Sin llave (o con una mal formada) no se cifra nada y CIFRADO_DISPONIBLE es false: el portal
// funciona igual, solo que el enlace no se puede copiar después.
//
// Formato guardado: "v1.<iv>.<tag>.<texto cifrado>", cada parte en base64url. GCM autentica:
// un valor alterado en la base no se descifra (lanza), no devuelve basura.

const VERSION = 'v1';

const llave = (() => {
    const texto = String(process.env.LLAVE_CIFRADO || '').trim();
    if (!texto) return null;
    const bytes = Buffer.from(texto, 'base64');
    if (bytes.length !== 32) {
        console.error('[cifrado] LLAVE_CIFRADO debe ser de 32 bytes en base64: el cifrado queda apagado.');
        return null;
    }
    return bytes;
})();

export const CIFRADO_DISPONIBLE = llave !== null;

export function cifrar(texto) {
    if (!llave) throw new Error('No hay LLAVE_CIFRADO configurada.');
    const iv = randomBytes(12);
    const cifrador = createCipheriv('aes-256-gcm', llave, iv);
    const cuerpo = Buffer.concat([cifrador.update(String(texto), 'utf8'), cifrador.final()]);
    return [VERSION, iv.toString('base64url'), cifrador.getAuthTag().toString('base64url'), cuerpo.toString('base64url')].join('.');
}

export function descifrar(guardado) {
    if (!llave) throw new Error('No hay LLAVE_CIFRADO configurada.');
    const [version, iv, tag, cuerpo] = String(guardado || '').split('.');
    if (version !== VERSION || !iv || !tag || !cuerpo) throw new Error('Valor cifrado con un formato desconocido.');
    const descifrador = createDecipheriv('aes-256-gcm', llave, Buffer.from(iv, 'base64url'));
    descifrador.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([descifrador.update(Buffer.from(cuerpo, 'base64url')), descifrador.final()]).toString('utf8');
}
