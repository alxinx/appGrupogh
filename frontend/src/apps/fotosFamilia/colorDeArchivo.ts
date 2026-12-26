// "venecia-negro-2.jpg" → el color Negro. Lógica pura (tests/fotosFamilia.test.js).
import { sinTildes } from '../../compartido/texto.ts';   // con extensión: también lo carga Node en la prueba

const palabras = (t: string) => ` ${sinTildes(t)
    .replace(/[^a-z0-9]+/g, ' ').replace(/([a-z])(\d)/g, '$1 $2').split(' ').filter(p => p && p !== 'y').join(' ')} `;

/**
 * El color de la familia que nombra el archivo, o null si no nombra ninguno o hay duda.
 * Se compara contra TODO el catálogo de colores: así "azul-rey.jpg" no cae en "Azul" cuando la
 * familia no tiene Azul Rey. Un color contenido en otro más largo no cuenta ("Negro" dentro de
 * "Negro + Blanco"), y el nombre de la familia se quita antes ("Top Negro").
 */
export function colorDeArchivo(archivo: string, familia: string, colores: { idColor: number; nombre: string }[], catalogo: string[]): number | null {
    const texto = palabras(archivo.replace(/\.[a-z0-9]+$/i, '')).replace(palabras(familia), ' ');
    const nombrados = [...new Set([...catalogo, ...colores.map(c => c.nombre)].map(palabras))].filter(c => c.trim() && texto.includes(c));
    const completos = nombrados.filter(c => !nombrados.some(otro => otro !== c && otro.includes(c)));
    if (completos.length !== 1) return null;
    return colores.find(c => palabras(c.nombre) === completos[0])?.idColor ?? null;
}
