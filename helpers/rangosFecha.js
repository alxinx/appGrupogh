// Rangos de fecha del día para los tableros del panel (hoy, un día dado).
// (Salió de controller/adminControllers.js, 2026-12-18.)

// Devuelve { inicio, fin } para el día de hoy (00:00:00 → 23:59:59)
const hoyRango = () => {
    const inicio = new Date(); inicio.setHours(0, 0, 0, 0);
    const fin    = new Date(); fin.setHours(23, 59, 59, 999);
    return { inicio, fin };
};

// El día que pide la ficha de una tienda (`?fecha=YYYY-MM-DD`), o hoy si no pide ninguno.
// Devuelve null para una fecha mal escrita o futura: no hay nada que mostrar de mañana.
//
// Mismo criterio de "día" que hoyRango —la zona horaria del servidor—, para que el día
// de hoy elegido en el selector dé exactamente los mismos números que antes. Si el
// servidor no corre en America/Bogota, los dos hay que normalizarlos juntos (CLAUDE.md §10).
const rangoDia = (fecha) => {
    const hoy = hoyRango();
    if (!fecha) return { ...hoy, esHoy: true };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
    const inicio = new Date(`${fecha}T00:00:00`);
    if (isNaN(inicio.getTime()) || inicio > hoy.inicio) return null;
    const fin = new Date(`${fecha}T23:59:59.999`);
    return { inicio, fin, esHoy: inicio.getTime() === hoy.inicio.getTime() };
};

export {
    hoyRango,
    rangoDia
};
