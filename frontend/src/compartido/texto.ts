/** Minúsculas y sin tildes, para buscar y comparar nombres. */
export const sinTildes = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
