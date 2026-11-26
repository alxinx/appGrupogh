import { randomBytes } from 'crypto';
import { Op } from 'sequelize';
import db from '../config/bd.js';
import { OrdenesCompra, DetallesOrdenCompra, Provedores, Atributos, OrdenCompraAcceso } from '../models/index.js';
import { PORTAL_PROVEEDORES_URL, NOMBRE_EMPRESA } from '../config/marca.js';
import { hashToken, tokenConFormato } from './contrasena.js';
import { RE_EMAIL } from './registroWeb.js';
import { errorPublico } from './helpers.js';
import { registrarMovimientoOrden, ESTADOS_ORDEN } from './ordenesCompra.js';
import { a4 } from './unidadesInsumo.js';
import { UNIDAD_COMPRA_CORTA } from './insumos.js';
import { esTelaPorRollo } from './rollosTela.js';

// Portal de pedidos de tela para proveedores (decidido con el dueño el 2026-11-25; plan en
// CLAUDE.md §6.3). Única copia de las reglas del enlace de una orden: quién lo puede recibir,
// cuándo sirve y qué ve el proveedor. La usan el panel (enviar/revocar) y la API pública.
//
// El token son 32 bytes al azar en base64url (el mismo formato que "Olvidé mi contraseña",
// así que se reutilizan hashToken/tokenConFormato). En la base solo queda su SHA-256. En la
// URL va después de "#": el fragmento no viaja en ninguna petición, así que no queda en los
// logs del servidor ni de Cloudflare, ni sale en el Referer. La página lo manda en el header
// X-Token-Pedido.

/** Un enlace sirve a lo sumo estos días desde que se envió, aunque la orden siga abierta. */
export const DIAS_VIGENCIA_ENLACE = 60;
export const MOTIVO_REVOCACION_MAX = 300;

/** Estados de una orden de compra en los que el proveedor tiene algo que hacer en el portal. */
export const ESTADOS_PORTAL = ['enviada', 'confirmada', 'en_transito'];

const MS_DIA = 24 * 60 * 60 * 1000;

/** El correo al que se le escribe al proveedor. En local, CORREO_PRUEBA_PROVEEDORES lo
 *  redirige (nunca en producción): desde local SES entrega de verdad (CLAUDE.md §2). */
export function destinoCorreoProveedor(correo) {
    const prueba = String(process.env.CORREO_PRUEBA_PROVEEDORES || '').trim();
    if (prueba && process.env.NODE_ENV !== 'production') return prueba;
    return correo;
}

export const urlPedidoProveedor = (token) => `${PORTAL_PROVEEDORES_URL}/proveedores/pedido#${token}`;

const correoValido = (c) => typeof c === 'string' && c.length <= 150 && RE_EMAIL.test(c.trim());

/**
 * Por qué no se le puede mandar el enlace de esta orden a su proveedor, o null si se puede.
 * La orden trae `proveedor` (con estado y correo). Lo usa el panel para pintar el botón y el
 * servidor para decidir: el mismo texto en los dos lados.
 */
export function motivoSinPortal(orden) {
    if (orden.tipo !== 'orden_compra') return 'Una cotización no se envía al portal: conviértela primero en orden de compra.';
    if (!ESTADOS_PORTAL.includes(orden.estado)) {
        const etiqueta = ESTADOS_ORDEN.find(e => e.valor === orden.estado)?.etiqueta || orden.estado;
        return `Una orden en estado "${etiqueta}" no se envía al proveedor.`;
    }
    if (!orden.proveedor?.estado) return 'El proveedor está suspendido.';
    if (!correoValido(orden.proveedor.emailProvedor)) return 'El proveedor no tiene un correo válido. Corrígelo en su ficha.';
    return null;
}

const nombreDe = (usuario) => `${usuario.nombreUsuario} ${usuario.apellidoUsuario || ''}`.trim();

const cargarOrden = (idOrdenCompra, transaction) => OrdenesCompra.findOne({
    where: { idOrdenCompra },
    include: [{ model: Provedores, as: 'proveedor', attributes: ['idProveedor', 'razonSocial', 'tipoDocumento', 'taxIdSupplier', 'nombreContacto', 'emailProvedor', 'estado'] }],
    transaction,
    lock: transaction ? transaction.LOCK.UPDATE : undefined
});

/**
 * Envía (o reenvía) el enlace del portal. Revoca el vigente, crea uno nuevo y lo anota en el
 * historial de la orden, todo en la transacción del llamador. Devuelve el token en claro para
 * el correo: es la única vez que existe fuera de este proceso.
 */
export async function crearEnlacePedido({ idOrdenCompra, usuario, transaction }) {
    const orden = await cargarOrden(idOrdenCompra, transaction);
    if (!orden) throw errorPublico('Esa orden no existe.', 404);
    const motivo = motivoSinPortal(orden);
    if (motivo) throw errorPublico(motivo, 409);

    const [revocados] = await OrdenCompraAcceso.update(
        { estado: 'revocado', revocadoEn: new Date(), motivoRevocacion: 'Reemplazado por un envío nuevo.' },
        { where: { idOrdenCompra, estado: 'vigente' }, transaction }
    );

    const token = randomBytes(32).toString('base64url');
    const enviadoA = orden.proveedor.emailProvedor.trim().toLowerCase();
    const acceso = await OrdenCompraAcceso.create({
        idOrdenCompra,
        tokenHash: hashToken(token),
        enviadoA,
        idUsuarioEnvia: usuario.idUsuario,
        nombreUsuarioEnvia: nombreDe(usuario)
    }, { transaction });

    await registrarMovimientoOrden({
        idOrdenCompra,
        accion: 'enlace_proveedor',
        resumen: revocados
            ? `Reenvió el enlace del portal a ${enviadoA}. El enlace anterior dejó de servir.`
            : `Envió el enlace del portal a ${enviadoA}.`,
        usuario,
        transaction
    });

    return { token, acceso, orden, reenvio: revocados > 0 };
}

/** Revoca el enlace vigente. Motivo obligatorio: queda en el historial de la orden. */
export async function revocarEnlacePedido({ idOrdenCompra, motivo, usuario, transaction }) {
    const texto = String(motivo ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (texto.length < 3) throw errorPublico('Escribe el motivo.', 422);
    if (texto.length > MOTIVO_REVOCACION_MAX) throw errorPublico(`El motivo no puede pasar de ${MOTIVO_REVOCACION_MAX} caracteres.`, 422);

    const orden = await cargarOrden(idOrdenCompra, transaction);
    if (!orden) throw errorPublico('Esa orden no existe.', 404);

    const [filas] = await OrdenCompraAcceso.update(
        { estado: 'revocado', revocadoEn: new Date(), motivoRevocacion: texto },
        { where: { idOrdenCompra, estado: 'vigente' }, transaction }
    );
    if (!filas) throw errorPublico('Esta orden no tiene un enlace activo.', 409);

    await registrarMovimientoOrden({
        idOrdenCompra,
        accion: 'enlace_proveedor',
        resumen: `Desactivó el enlace del portal. Motivo: ${texto}`,
        usuario,
        transaction
    });
}

const vencido = (acceso, ahora) => ahora - new Date(acceso.createdAt).getTime() > DIAS_VIGENCIA_ENLACE * MS_DIA;

/** Lo que el panel muestra del portal en el detalle de la orden. */
export async function estadoPortalDeOrden(orden, ahora = Date.now()) {
    const acceso = await OrdenCompraAcceso.findOne({
        where: { idOrdenCompra: orden.idOrdenCompra, estado: 'vigente' },
        attributes: ['enviadoA', 'nombreUsuarioEnvia', 'createdAt', 'ultimoUsoEn', 'usos']
    });
    const motivo = motivoSinPortal(orden);
    const caducado = acceso ? vencido(acceso, ahora) : false;
    return {
        motivoSinPortal: motivo,
        puedeEnviar: !motivo,
        enlace: acceso ? {
            enviadoA: acceso.enviadoA,
            enviadoPor: acceso.nombreUsuarioEnvia,
            enviadoEn: acceso.createdAt,
            ultimoUsoEn: acceso.ultimoUsoEn,
            usos: acceso.usos,
            vencido: caducado,
            // Vigente en la tabla pero inservible por la orden o el proveedor.
            activo: !motivo && !caducado
        } : null,
        correoProveedor: orden.proveedor?.emailProvedor || null
    };
}

const num = (d) => (d === null || d === undefined ? null : Number(a4(d)));

/** Lo que ve el proveedor de su orden. Nada interno: ni notas, ni quién autorizó, ni costos de GH. */
export function presentarPedidoProveedor(orden) {
    const estado = ESTADOS_ORDEN.find(e => e.valor === orden.estado);
    return {
        numeroOrden: orden.numeroOrden,
        estado: orden.estado,
        estadoEtiqueta: estado?.etiqueta || orden.estado,
        fechaOrden: orden.fechaOrden,
        fechaEntregaEstimada: orden.fechaEntregaEstimada,
        comprador: NOMBRE_EMPRESA,
        proveedor: {
            razonSocial: orden.proveedor.razonSocial,
            documento: `${orden.proveedor.tipoDocumento || ''} ${orden.proveedor.taxIdSupplier || ''}`.trim(),
            contacto: orden.proveedor.nombreContacto || null
        },
        lineas: (orden.detalles || []).map(d => ({
            idLinea: d.idDetalleOrdenCompra,
            material: d.nombreMaterial,
            color: d.color ? { nombre: d.color.valor, hex: d.color.codigo1 || null } : null,
            cantidad: num(d.cantidad),
            unidad: d.unidadCompra,
            // La etiqueta corta viaja hecha: la página no guarda su propia copia de la lista.
            unidadCorta: UNIDAD_COMPRA_CORTA[d.unidadCompra] || d.unidadCompra,
            valorUnitario: Number(d.valorUnitario),
            valorTotal: Number(d.valorTotal),
            cantidadRecibida: num(d.cantidadRecibida),
            // Solo en las telas se declaran rollos (helpers/despachosProveedor.js).
            declarable: esTelaPorRollo(d.material)
        })),
        subtotal: Number(orden.subtotal),
        porcentajeIva: Number(orden.porcentajeIva),
        valorIva: Number(orden.valorIva),
        total: Number(orden.total)
    };
}

/** La orden con lo que necesitan el correo y el portal, en una consulta. */
export const cargarPedidoProveedor = (idOrdenCompra) => OrdenesCompra.findOne({
    where: { idOrdenCompra },
    include: [
        { model: Provedores, as: 'proveedor', attributes: ['razonSocial', 'tipoDocumento', 'taxIdSupplier', 'nombreContacto', 'emailProvedor', 'estado'] },
        {
            model: DetallesOrdenCompra, as: 'detalles',
            include: [{ model: Atributos, as: 'color', attributes: ['valor', 'codigo1'] }, { association: 'material', attributes: ['tipo', 'unidadConsumo'] }]
        }
    ],
    order: [[{ model: DetallesOrdenCompra, as: 'detalles' }, 'idDetalleOrdenCompra', 'ASC']]
});

/**
 * La orden de un token (con proveedor, líneas y colores), o null si no sirve: formato
 * inválido, revocado, vencido, orden que ya no admite el portal o proveedor suspendido.
 * Todos los motivos dan el mismo null: el proveedor ve un solo mensaje y nadie averigua qué
 * enlaces existieron. `contarUso` suma la visita que ve el operador en el panel.
 */
export async function ordenPorToken(token, { contarUso = false, ahora = Date.now() } = {}) {
    if (!tokenConFormato(token)) return null;
    const acceso = await OrdenCompraAcceso.findOne({
        where: { tokenHash: hashToken(token), estado: 'vigente', createdAt: { [Op.gt]: new Date(ahora - DIAS_VIGENCIA_ENLACE * MS_DIA) } }
    });
    if (!acceso) return null;

    const orden = await cargarPedidoProveedor(acceso.idOrdenCompra);
    if (!orden || motivoSinPortal(orden)) return null;

    // El conteo no es parte de la respuesta: si falla, el proveedor igual ve su pedido.
    if (contarUso) {
        await OrdenCompraAcceso.update(
            { ultimoUsoEn: new Date(ahora), usos: db.literal('usos + 1') },
            { where: { idAcceso: acceso.idAcceso } }
        ).catch(e => console.error('portalProveedor(uso):', e.message));
    }
    return orden;
}

/** Lo que ve el proveedor al abrir el enlace, o null. Cuenta la visita. */
export async function pedidoPorToken(token, ahora = Date.now()) {
    const orden = await ordenPorToken(token, { contarUso: true, ahora });
    return orden ? presentarPedidoProveedor(orden) : null;
}
