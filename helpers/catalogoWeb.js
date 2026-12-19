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

export { urlProductosR2, imagenPrincipal, TIPOS_PUNTO_VENDIBLE };
