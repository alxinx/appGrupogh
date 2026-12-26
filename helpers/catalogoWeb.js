// Piezas del catálogo web que comparten el catálogo, el checkout y el pago: qué puntos de venta cuentan como stock vendible y la URL de las fotos de producto.
// (Salió de controller/webApiController.js, 2026-12-18.)

const urlProductosR2 = () => `${process.env.R2_PUBLIC_URL}/productos/`;

// Foto de portada de un producto, como URL absoluta de R2. Prefiere la marcada como
// 'principal' y cae en la primera de la galería; null si el producto no tiene ninguna.
const imagenPrincipal = (producto) => {
    const img = producto?.imagenes?.find(i => i.tipo === 'principal') || producto?.imagenes?.[0];
    return img ? `${urlProductosR2()}${img.nombreImagen}` : null;
};

// Stock vendible desde la web: solo puntos de venta físicos + el punto "web" dedicado.
// Bodega (reserva/no lista para despacho) y Tránsito (mercancía en camino) no cuentan.
const TIPOS_PUNTO_VENDIBLE = ['Punto de venta', 'web'];

// VARIACION_PRODUCTO.idAtributos guarda "idTalla|idColor" en un solo texto. Leerlo como
// número (parseInt o CAST) devuelve solo la talla: por eso la web no veía ningún color.
const idsDeAtributos = (idAtributos) => String(idAtributos ?? '').split('|').map(Number).filter(Boolean);

// Condición SQL: productos con una variación que lleva alguno de esos atributos, sea talla
// o color (los ids no se repiten entre tipos). Number() deja pasar solo números al SQL.
const sqlProductosConAtributo = (ids, columna = 'idProducto') => {
    const lista = ids.map(Number).filter(Boolean).join(',') || '0';
    return `${columna} IN (SELECT idProducto FROM VARIACION_PRODUCTO
        WHERE SUBSTRING_INDEX(idAtributos, '|', 1) IN (${lista}) OR SUBSTRING_INDEX(idAtributos, '|', -1) IN (${lista}))`;
};

// Columnas de IMAGENES que necesita fotosWeb.
const COLUMNAS_FOTO = ['idMultimedia', 'nombreImagen', 'tipo', 'ancho', 'alto'];

/** Las fotos de un producto para la web: la principal primero y luego en el orden en que entraron. */
const fotosWeb = (imagenes = []) => [...imagenes]
    .sort((a, b) => (b.tipo === 'principal') - (a.tipo === 'principal') || a.idMultimedia - b.idMultimedia)
    .map(i => ({ url: `${urlProductosR2()}${i.nombreImagen}`, tipo: i.tipo, ancho: i.ancho ?? null, alto: i.alto ?? null }));

export { COLUMNAS_FOTO, fotosWeb, urlProductosR2, imagenPrincipal, TIPOS_PUNTO_VENDIBLE, idsDeAtributos, sqlProductosConAtributo };
