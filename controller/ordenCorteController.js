import db from '../config/bd.js';
import { avisarPanelCorte } from '../helpers/tableroCorte.js';
import { OrdenCorte, OrdenCorteReferencia, OrdenCorteRollo, OrdenCorteEstado, Material, InsumoRollo, Atributos, Familia } from '../models/index.js';

import { detalleCorte, enviarPdfCorte } from '../helpers/detalleCorte.js';
import { actorDelPanel } from '../helpers/inventarioInsumos.js';
import { estadoVisible, leerCodigosRollos } from '../helpers/rollosTela.js';
import { urlDocumento } from '../helpers/almacenamientoDocumentos.js';

import { ETIQUETA_ESTADO_ORDEN } from '../helpers/ordenesProduccion.js';
import { fechaHoyBogota } from '../helpers/fechas.js';
import { escaparHtml } from '../src/js/escaparHtml.js';
import { analizarTrazo, analisisParaNavegador, rollosParaCorte, validarCorte, crearOrdenCorte, registrarCorte, cancelarCorte, asignarRollosCorte, ETIQUETA_ESTADO_CORTE, LIMITES_CORTE, sumaPrendas, separarRollosParaCorte, soltarRollosDeCorte } from '../helpers/ordenesCorte.js';
import { mensajeSeparados } from '../helpers/rollosCorte.js';
import { presentarMaterial } from '../helpers/insumos.js';
import { VIDEOS_POR_FICHA_MAX } from '../helpers/fichaConfeccionDatos.js';
import { paginaPedida } from '../helpers/helpers.js';

// Órdenes de corte (admin/procesos/cortes). Las reglas viven en helpers/ordenesCorte.js y la
// lectura del trazo en helpers/trazo.js; esto es la capa del panel. Permiso Procesos
// (CREATE subir el trazo y armar el corte, READ ver, DELETE cancelar). Registrar el corte
// mueve tela: además pide el código de un empleado con Insumos EDIT (routes/adminRoutes.js).

const BASE = '/admin/procesos/cortes';

const fallo = (res, e, donde, mensaje) => {
    if (e?.publico) return res.status(e.status || 400).json({ success: false, mensaje: e.message });
    console.error(`ordenCorteController(${donde}):`, e);
    return res.status(500).json({ success: false, mensaje });
};

// ── Pantallas ────────────────────────────────────────────────────────────────────────────

const FILTROS = { abiertos: ['borrador'], cortada: ['cortada'], cancelada: ['cancelada'], todos: null };
const POR_PAGINA = 50;

// GET /admin/procesos/cortes?estado=abiertos|cortada|cancelada|todos&pagina=N
const homeCortes = async (req, res) => {
    try {
        const filtro = Object.hasOwn(FILTROS, req.query.estado) ? req.query.estado : 'todos';
        const pagina = paginaPedida(req.query.pagina);
        const { rows, count } = await OrdenCorte.findAndCountAll({
            where: FILTROS[filtro] ? { estado: FILTROS[filtro] } : {},
            attributes: ['idOrdenCorte', 'numeroCorte', 'estado', 'largoCm', 'fechaRequerida', 'createdAt', 'nombreArchivo'],
            include: [{ model: Material, as: 'material', attributes: ['nombre'] }],
            order: [['createdAt', 'DESC'], ['idOrdenCorte', 'ASC']],   // orden total (§8)
            limit: POR_PAGINA,
            offset: (pagina - 1) * POR_PAGINA
        });
        // Referencias y rollos de la página: dos consultas, no una por corte (§7).
        const ids = rows.map(c => c.idOrdenCorte);
        const [refs, rollos] = ids.length
            ? await Promise.all([
                OrdenCorteReferencia.findAll({ where: { idOrdenCorte: ids }, attributes: ['idOrdenCorte', 'estilo', 'prendasPorCapa'], order: [['orden', 'ASC']], raw: true }),
                OrdenCorteRollo.findAll({ where: { idOrdenCorte: ids }, attributes: ['idOrdenCorte', 'capas'], raw: true })
            ])
            : [[], []];
        const capas = new Map();
        rollos.forEach(r => capas.set(r.idOrdenCorte, (capas.get(r.idOrdenCorte) || 0) + r.capas));
        const porCorte = new Map();
        refs.forEach(r => {
            if (!porCorte.has(r.idOrdenCorte)) porCorte.set(r.idOrdenCorte, []);
            porCorte.get(r.idOrdenCorte).push(r);
        });
        return res.render('./administrador/produccion/ordenesCorte', {
            pagina: 'Órdenes de corte',
            subPagina: 'Listado',
            currentPath: '/procesos',
            cortes: rows.map(c => {
                const lista = porCorte.get(c.idOrdenCorte) || [];
                const n = capas.get(c.idOrdenCorte) || 0;
                return {
                    idOrdenCorte: c.idOrdenCorte, numeroCorte: c.numeroCorte, estado: c.estado,
                    tela: c.material?.nombre || '—', largoM: Number(c.largoCm) / 100,
                    referencias: lista.map(r => r.estilo), capas: n,
                    sinTela: c.estado === 'borrador' && !n,   // guardado sin tela: espera sus rollos
                    prendas: lista.reduce((s, r) => s + sumaPrendas(r.prendasPorCapa), 0) * n,
                    fechaRequerida: c.fechaRequerida, createdAt: c.createdAt
                };
            }),
            filtro,
            filtros: Object.keys(FILTROS),
            paginaActual: pagina,
            totalPaginas: Math.max(1, Math.ceil(count / POR_PAGINA)),
            total: count,
            etiquetaEstado: ETIQUETA_ESTADO_CORTE
        });
    } catch (e) {
        console.error('ordenCorteController(listado):', e);
        return res.status(500).send('No se pudo cargar el listado de cortes.');
    }
};

// GET /admin/procesos/cortes/nuevo — subir el trazo. Las familias son para el modal "crear
// la ficha ahora" (lista de sugerencias; el nombre se resuelve igual que en el asistente).
const homeCorteNuevo = async (req, res) => {
    try {
        // Las familias y los insumos (catálogo con foto, el mismo del asistente "Nueva ficha":
        // presentarMaterial) son para el modal "crear la ficha ahora".
        const [familias, materiales] = await Promise.all([
            Familia.findAll({ attributes: ['nombreFamilia'], order: [['nombreFamilia', 'ASC']], raw: true }),
            Material.findAll({ where: { activo: true }, order: [['nombre', 'ASC']] })
        ]);
        return res.render('./administrador/produccion/ordenCorteNueva', {
            pagina: 'Órdenes de corte',
            subPagina: 'Nuevo corte',
            currentPath: '/procesos',
            hoy: fechaHoyBogota(),
            limites: { ...LIMITES_CORTE, videosMax: VIDEOS_POR_FICHA_MAX },
            familias: familias.map(f => f.nombreFamilia),
            insumos: materiales.map(presentarMaterial)
        });
    } catch (e) {
        console.error('ordenCorteController(nuevo):', e);
        return res.status(500).send('No se pudo abrir el corte nuevo.');
    }
};

// GET /admin/procesos/cortes/:idOrdenCorte — detalle.
const verCorte = async (req, res) => {
    try {
        const detalle = await detalleCorte(req.params.idOrdenCorte);
        if (!detalle) return res.status(404).send('Esa orden de corte no existe.');
        const { corte, rollos, referencias } = detalle;

        const historial = await OrdenCorteEstado.findAll({ where: { idOrdenCorte: corte.idOrdenCorte }, order: [['createdAt', 'DESC'], ['idRegistro', 'DESC']], raw: true });
        const fichasPorTerminar = referencias.filter(r => r.ficha && r.ficha.faltan.length && !r.excluida);
        // Rollos que un cortador (o alguien de aquí) apartó para este corte sin tela (2026-12-11).
        const sinTela = corte.estado === 'borrador' && !rollos.length;
        const ahora = new Date();
        const separados = sinTela ? (await InsumoRollo.findAll({
            where: { idOrdenCorteSeparado: corte.idOrdenCorte },
            attributes: ['codigoRollo', 'estado', 'listoDesde', 'anchoCm', 'separadoEn'],
            include: [{ model: Atributos, as: 'color', attributes: ['valor', 'codigo1'] }],
            order: [['separadoEn', 'ASC'], ['codigoRollo', 'ASC']]
        })).map(r => ({
            codigo: r.codigoRollo, color: r.color?.valor ?? 'Sin color', colorHex: r.color?.codigo1 ?? null,
            anchoCm: r.anchoCm === null ? null : Number(r.anchoCm),
            listo: estadoVisible(r, ahora) === 'listo', listoDesde: r.listoDesde
        })) : [];

        return res.render('./administrador/produccion/ordenCorteDetalle', {
            pagina: 'Órdenes de corte',
            subPagina: corte.numeroCorte,
            currentPath: '/procesos',
            corte,
            subtituloSeguro: escaparHtml(`${corte.material?.nombre || ''} · trazo de ${(Number(corte.largoCm) / 100).toLocaleString('es-CO')} m × ${(Number(corte.anchoCm) / 100).toLocaleString('es-CO')} m`),
            aprovechamiento: detalle.aprovechamiento,
            capasTotal: detalle.capasTotal,
            metrosTotal: detalle.metrosTotal,
            rollos,
            conProblema: rollos.some(r => r.problema),
            // Guardado sin tela (2026-12-11): espera que se le elijan los rollos aquí.
            sinTela,
            separados,
            referencias,
            fichasPorTerminar,
            ordenes: corte.ordenesConfeccion,
            historial,
            etiquetaEstado: ETIQUETA_ESTADO_CORTE,
            etiquetaEstadoOrden: ETIQUETA_ESTADO_ORDEN,
            limites: LIMITES_CORTE
        });
    } catch (e) {
        console.error('ordenCorteController(ver):', e);
        return res.status(500).send('No se pudo cargar la orden de corte.');
    }
};

// GET /admin/procesos/cortes/:idOrdenCorte/pdf — la hoja de la orden de corte.
const pdfCorte = (req, res) => enviarPdfCorte(res, req.params.idOrdenCorte, { fallo: (status, mensaje) => res.status(status).send(mensaje) });

// GET /admin/procesos/cortes/:idOrdenCorte/trazo — el DXF que se subió (enlace firmado corto).
const verTrazoCorte = async (req, res) => {
    try {
        const corte = await OrdenCorte.findByPk(req.params.idOrdenCorte, { attributes: ['objectKey', 'nombreArchivo'] });
        if (!corte) return res.status(404).send('Esa orden de corte no existe.');
        return res.redirect(await urlDocumento(corte.objectKey, { nombre: corte.nombreArchivo }));
    } catch (e) {
        console.error('ordenCorteController(trazo):', e);
        return res.status(500).send('No se pudo abrir el trazo.');
    }
};

// ── Escritura ────────────────────────────────────────────────────────────────────────────

// POST /admin/procesos/cortes/analizar — multipart con el DXF. No guarda nada.
const analizarTrazoCorte = async (req, res) => {
    try {
        if (!req.file?.buffer?.length) return res.status(422).json({ success: false, mensaje: 'No se recibió ningún archivo.' });
        const analisis = await analizarTrazo(req.file.buffer);
        return res.json({ success: true, analisis: analisisParaNavegador(analisis), nombreArchivo: req.file.originalname });
    } catch (e) {
        return fallo(res, e, 'analizar', 'No se pudo leer el trazo.');
    }
};

// GET /admin/procesos/cortes/rollos?tela=&largo=&ancho= — los rollos de la tela contra el
// trazo, para que la pantalla del corte nuevo vea sola los que terminan su reposo. Solo lee.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rollosCorteJson = async (req, res) => {
    try {
        const tela = String(req.query.tela || '');
        const largo = Number(req.query.largo);
        const ancho = Number(req.query.ancho);
        // El corte que mira (opcional, el detalle de uno sin tela): ve los rollos apartados para él.
        const corte = req.query.corte ? String(req.query.corte) : null;
        if (!UUID.test(tela) || (corte && !UUID.test(corte)) || !(largo > 0 && largo < 1e6) || !(ancho > 0 && ancho < 1e5)) {
            return res.status(422).json({ success: false, mensaje: 'Datos del trazo inválidos.' });
        }
        return res.json({ success: true, ...(await rollosParaCorte(tela, largo, ancho, corte)) });
    } catch (e) {
        return fallo(res, e, 'rollos', 'No se pudieron cargar los rollos.');
    }
};

// POST /admin/procesos/cortes — multipart: el DXF otra vez + `datos` (JSON con las
// respuestas). El servidor vuelve a leer el archivo: nunca toma el análisis del navegador.
const crearCorte = async (req, res) => {
    try {
        if (!req.file?.buffer?.length) return res.status(422).json({ success: false, mensaje: 'No se recibió el trazo.' });
        let body;
        try { body = JSON.parse(String(req.body?.datos ?? '{}')); } catch { return res.status(422).json({ success: false, mensaje: 'Las respuestas llegaron dañadas: recarga la página.' }); }

        const analisis = await analizarTrazo(req.file.buffer);
        const { datos, error } = await validarCorte(body, analisis, req.usuario.idUsuario);
        if (error) return res.status(422).json({ success: false, mensaje: error });

        const { orden } = await crearOrdenCorte({
            buffer: req.file.buffer, nombreArchivo: req.file.originalname, analisis, datos,
            idUsuario: req.usuario.idUsuario, actor: actorDelPanel(req)
        });

        // El PDF de cada ficha base no se genera acá: se arma la primera vez que alguien lo abre
        // (verFichaPdf). Generarlos en fila hacía esperar ~1 s por ficha nueva.
        avisarPanelCorte();   // pudo medir rollos
        return res.status(201).json({ success: true, numeroCorte: orden.numeroCorte, url: `${BASE}/${orden.idOrdenCorte}` });
    } catch (e) {
        return fallo(res, e, 'crear', 'No se pudo crear la orden de corte.');
    }
};

// POST /admin/procesos/cortes/:idOrdenCorte/rollos — { rollos: [{ idRollo, capas, metros? }] }:
// la tela de un borrador que se guardó sin ella. Mismas reglas que al crear (validarRollosCorte).
const asignarRollosHandler = async (req, res) => {
    try {
        const r = await db.transaction((transaction) => asignarRollosCorte({
            idOrdenCorte: req.params.idOrdenCorte, rollosPedidos: req.body?.rollos, actor: actorDelPanel(req), transaction
        }));
        avisarPanelCorte();   // pudo medir rollos, y el corte ya tiene tela en el portal
        return res.json({ success: true, mensaje: r.agregados
                ? `${r.corte.numeroCorte}: se agregaron ${r.rollos} rollo(s), ${r.capas} capa(s).`
                : `${r.corte.numeroCorte} ya tiene su tela: ${r.rollos} rollo(s), ${r.capas} capa(s).` });
    } catch (e) {
        return fallo(res, e, 'rollos', 'No se pudieron guardar los rollos del corte.');
    }
};

// POST /admin/procesos/cortes/:idOrdenCorte/separar y /soltar — { rollos: [codigo], codigoEmpleado }:
// apartar rollos en reposo para un corte sin tela, o soltarlos (2026-12-11). Las mismas reglas
// que el portal del operador (separarRollosParaCorte, motivoNoSeparable).
const accionSeparar = (separar) => async (req, res) => {
    const { codigos, error } = leerCodigosRollos(req.body);
    if (error) return res.status(422).json({ success: false, mensaje: error });
    try {
        const idOrdenCorte = String(req.params.idOrdenCorte || '');
        const corte = UUID.test(idOrdenCorte) ? await OrdenCorte.findByPk(idOrdenCorte, { attributes: ['numeroCorte'] }) : null;
        if (!corte) return res.status(404).json({ success: false, mensaje: 'Esa orden de corte no existe.' });
        const { rollos } = await db.transaction((transaction) => (separar ? separarRollosParaCorte : soltarRollosDeCorte)({
            numeroCorte: corte.numeroCorte, codigos, actor: actorDelPanel(req), transaction
        }));
        avisarPanelCorte();   // el portal del operador y esta pantalla lo ven en vivo
        return res.json({ success: true, mensaje: mensajeSeparados(rollos, corte.numeroCorte, separar) });
    } catch (e) {
        return fallo(res, e, separar ? 'separar' : 'soltar', separar ? 'No se pudo separar el rollo.' : 'No se pudo soltar el rollo.');
    }
};
const separarRollosHandler = accionSeparar(true);
const soltarRollosHandler = accionSeparar(false);

// POST /admin/procesos/cortes/:idOrdenCorte/registrar — { codigoEmpleado }.
const registrarCorteHandler = async (req, res) => {
    try {
        const { corte, ordenes } = await db.transaction((transaction) => registrarCorte({
            idOrdenCorte: req.params.idOrdenCorte, actor: actorDelPanel(req), idUsuario: req.usuario.idUsuario, transaction
        }));
        avisarPanelCorte();
        return res.json({
            success: true,
            mensaje: ordenes.length
                ? `Corte ${corte.numeroCorte} registrado. Nacieron ${ordenes.length} orden(es) de confección: ${ordenes.map(o => o.numeroProduccion).join(', ')}.`
                : `Corte ${corte.numeroCorte} registrado.`,
            ordenes
        });
    } catch (e) {
        return fallo(res, e, 'registrar', 'No se pudo registrar el corte.');
    }
};

// POST /admin/procesos/cortes/:idOrdenCorte/cancelar — { motivo }.
const cancelarCorteHandler = async (req, res) => {
    try {
        const motivo = String(req.body?.motivo ?? '').trim();
        if (motivo.length < 3) return res.status(422).json({ success: false, mensaje: 'Escribe el motivo de la cancelación.' });
        if (motivo.length > LIMITES_CORTE.motivoMax) return res.status(422).json({ success: false, mensaje: `El motivo no puede pasar de ${LIMITES_CORTE.motivoMax} caracteres.` });
        await db.transaction((transaction) => cancelarCorte({ idOrdenCorte: req.params.idOrdenCorte, motivo, actor: actorDelPanel(req), transaction }));
        avisarPanelCorte();   // sale de "Órdenes de corte" del portal del operador
        return res.json({ success: true });
    } catch (e) {
        return fallo(res, e, 'cancelar', 'No se pudo cancelar el corte.');
    }
};

export { homeCortes, homeCorteNuevo, verCorte, verTrazoCorte, pdfCorte, analizarTrazoCorte, rollosCorteJson, crearCorte, asignarRollosHandler, separarRollosHandler, soltarRollosHandler, registrarCorteHandler, cancelarCorteHandler };
