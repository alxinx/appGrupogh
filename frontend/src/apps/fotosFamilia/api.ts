import { pedir } from '../../compartido/api';

const BASE = '/admin/inventario/fotos/api';

export type FamiliaLista = { idFamilia: string; nombre: string; productos: number; colores: number; pendientes: number; porPublicar: number };
export type FotoGuardada = { nombre: string; url: string; tallas: string[]; principal: boolean };
export type ColorFamilia = { idColor: number; nombre: string; tonos: string[]; tallas: string[]; productos: number; sinFoto: number; fotos: FotoGuardada[];
    /** Publicación: productos activos, cuántos están en la web y qué les falta para salir. */
    activos: number; enWeb: number; faltaWeb: string[] };
export type ResumenTextos = { productos: number; sinDescripcion: number; sinMeta: number; sinEtiquetas: number;
    /** Los mismos que valida el servidor. `colorMasLargo` sirve para medir la meta descripción. */
    limites: { base: number; descripcion: number; frase: number; meta: number }; colorMasLargo: string };
/** Los textos de la web de una familia. `{color}` se cambia por el color de cada producto. */
export type Textos = { descripcion: string; metaDescripcion: string; etiquetas: string; frases: Record<string, string> };
export type Familia = { idFamilia: string; nombre: string; colores: ColorFamilia[]; catalogoColores: string[]; textos: ResumenTextos };

export const pedirFamilias = () => pedir<{ familias: FamiliaLista[]; completables: number }>(BASE);
export const pedirFamilia = (id: string) => pedir<{ familia: Familia }>(`${BASE}/${id}`).then(r => r.familia);
export const completarTallas = () => pedir<{ productos: number }>(`${BASE}/completar-tallas`, { metodo: 'POST' });
export const quitarFoto = (idFamilia: string, idColor: number, nombre: string) =>
    pedir(`${BASE}/${idFamilia}/quitar`, { metodo: 'POST', cuerpo: { idColor, nombre } });
export const elegirPrincipal = (idFamilia: string, idColor: number, nombre: string) =>
    pedir(`${BASE}/${idFamilia}/principal`, { metodo: 'POST', cuerpo: { idColor, nombre } });
export const moverFoto = (idFamilia: string, idColor: number, idColorDestino: number, nombre: string) =>
    pedir(`${BASE}/${idFamilia}/mover`, { metodo: 'POST', cuerpo: { idColor, idColorDestino, nombre } });
export const cambiarWeb = (idFamilia: string, idColor: number, publicar: boolean) =>
    pedir<{ productos: number }>(`${BASE}/${idFamilia}/web`, { metodo: 'POST', cuerpo: { idColor, publicar } });
export const redactarTextos = (idFamilia: string, base: string) =>
    pedir<{ borrador: Textos }>(`${BASE}/${idFamilia}/redactar`, { metodo: 'POST', cuerpo: { base } }).then(r => r.borrador);
export const guardarTextos = (idFamilia: string, textos: Textos, reemplazar: boolean) =>
    pedir<{ productos: number }>(`${BASE}/${idFamilia}/textos`, { metodo: 'POST', cuerpo: { ...textos, reemplazar } });

const LADO_MAXIMO = 2000;
const PESO_SIN_REDUCIR = 1.5 * 1024 * 1024;

// Una foto de celular pesa 4–12 MB y el servidor la guarda a 1000 px: se reduce antes de
// enviarla. Si el navegador no puede abrirla se manda como está y decide el servidor.
async function reducir(archivo: File): Promise<Blob> {
    if (archivo.size <= PESO_SIN_REDUCIR) return archivo;
    try {
        const imagen = await createImageBitmap(archivo);
        const escala = Math.min(1, LADO_MAXIMO / Math.max(imagen.width, imagen.height));
        const lienzo = document.createElement('canvas');
        lienzo.width = Math.round(imagen.width * escala);
        lienzo.height = Math.round(imagen.height * escala);
        const ctx = lienzo.getContext('2d')!;
        ctx.fillStyle = '#fff';   // un PNG transparente queda sobre blanco, no sobre negro
        ctx.fillRect(0, 0, lienzo.width, lienzo.height);
        ctx.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
        imagen.close();
        return await new Promise<Blob>(listo => lienzo.toBlob(b => listo(b ?? archivo), 'image/jpeg', 0.9));
    } catch {
        return archivo;
    }
}

/** Sube una foto a un color. `idFoto` evita que un reintento la guarde dos veces. */
export async function subirFoto(idFamilia: string, idColor: number, idFoto: string, archivo: File, principal: boolean) {
    const cuerpo = new FormData();
    cuerpo.append('idColor', String(idColor));
    cuerpo.append('idFoto', idFoto);
    if (principal) cuerpo.append('principal', '1');
    cuerpo.append('foto', await reducir(archivo), archivo.name);
    return pedir<{ productos: number }>(`${BASE}/${idFamilia}`, { metodo: 'POST', cuerpo });
}
