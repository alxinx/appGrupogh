// Lo que manda GET /admin/procesos/ordenes/:id/confeccionistas/api (helpers/asignacionConfeccionistas.js).
export type Celda = { idAtributoColor: number; talla: string; cantidad: number; asignada: number; disponible: number; color: string; hex: string | null };
export type Asignado = { idProveedor: string; nombre: string; valorPrenda: number | null; prendas: number; cantidades: { color: string; hex: string | null; talla: string; cantidad: number }[] };
export type Candidato = {
    idProveedor: string; nombre: string; ciudad: string; departamento: string; direccion: string;
    calificacion: { puntaje: number; texto: string } | null; trabajosActivos: number;
    latitud: number | null; longitud: number | null; aproximada: boolean;
};
export type DatosAsignacion = {
    orden: { numero: string; referencia: string; estado: string; abierta: boolean; valorFicha: number | null };
    celdas: Celda[]; asignados: Asignado[]; candidatos: Candidato[];
};
export const claveCelda = (c: { idAtributoColor: number; talla: string }) => `${c.idAtributoColor}:${c.talla}`;
