// El filtro del listado de productos: una sola copia para el listado, el export y los precios masivos.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { Op } from 'sequelize';

// Condiciones del listado de productos a partir de sus filtros (búsqueda, categoría,
// familia, estado, web). La comparten el listado (filterProductListJson) y la exportación
// a Excel (exportarProductos): "exportar los filtrados" tiene que dar exactamente las
// mismas filas que se ven en pantalla.
const condicionesListadoProductos = ({ busqueda, categoria, familia, estado, web } = {}) => {
    let condiciones = {};

    // 1. Búsqueda por texto (corregido con % al inicio y final)
    if (busqueda && busqueda.trim() !== '') {
        const term = `%${busqueda.trim()}%`;
        condiciones[Op.or] = [
            { nombreProducto: { [Op.like]: term } },
            { sku: { [Op.like]: term } },
            { ean: { [Op.like]: term } }
        ];
    }

    // 2. Filtro de Categoría (corregido)
    let categoriaId = parseInt(categoria);
    if (categoriaId > 0) {
        condiciones.idCategoria = { [Op.like]: `%${categoriaId}%` };
    }

    // 2.1 Filtro de Familia. Comparación exacta por id y como STRING: idFamilia es un
    // UUID, no un entero. Con `parseInt` el UUID '4a48da36-…' quedaba en 4 y MySQL
    // coaccionaba la columna CHAR al comparar, así que el filtro también devolvía los
    // productos de cualquier otra familia cuyo UUID empezara con ese mismo dígito.
    //
    // Tampoco un LIKE como el de categoría: ahí el LIKE existe porque idCategoria
    // guarda varias categorías separadas por '|' en una sola columna; idFamilia es
    // una FK simple.
    const familiaId = String(familia || '').trim();
    if (familiaId) {
        condiciones.idFamilia = familiaId;
    }

    // 3. Filtros de Estado y Web
    if (estado && estado.trim() !== '') {
        condiciones.activo = estado;
    }
    if (web !== undefined && web !== '') {
        condiciones.web = web === 'true' ? 1 : 0;
    }

    return condiciones;
};

export {
    condicionesListadoProductos
};
