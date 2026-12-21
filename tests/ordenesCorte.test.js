import { QueryTypes } from 'sequelize';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { prepararBaseDePrueba, cerrarBase, crearEmpleadoConUsuario } from './bdPrueba.js';
import { Op } from 'sequelize';
import db from '../config/bd.js';
import {
    Material, Atributos, Familia, FichaConfeccion, FichaConfeccionDxf, FichaConfeccionDxfPieza, FichaConfeccionMolde,
    FichaConfeccionInsumo, FichaConfeccionVideo, InsumoRollo, InsumoCapa, OrdenCorte, OrdenCorteRollo, OrdenCorteEstado, OrdenProduccion, OrdenProduccionCantidad,
    InsumoRolloEstado, InsumoMovimiento, FichaConfeccionEstado
} from '../models/index.js';
import { registrarEntrada } from '../helpers/inventarioInsumos.js';
import { crearRollos, crearRollosSinMedir, tenderRollos, metrajesDesdeMetros, devolverRollosEnBodega } from '../helpers/rollosTela.js';
import { dec } from '../helpers/unidadesInsumo.js';
import { fechaHoyBogota } from '../helpers/fechas.js';
import {
    leerTrazo, referenciasDeTrazo, preguntasEspejo, aplicarEspejos, resultadoReferencia, recetaDeDxf, dxfDeReferencia, prendasPorCapa, recetaDeTela
} from '../helpers/trazo.js';
import { analizarTrazo, validarCorte, crearOrdenCorte, registrarCorte, cantidadesDeCorte, repartirPorPeso, promoverFichaSiCompleta, asignarRollosCorte, separarRollosParaCorte, soltarRollosDeCorte, cancelarCorte, rollosParaCorte } from '../helpers/ordenesCorte.js';
import { leerCorreccionAncho, corregirAnchoRollo, leerLargosRollos, pasarACortarSeparados, capasQueCaben, leerAsignacionRollo, asignarRolloListo, mensajeAsignado, leerPiezasRollo, registrarPiezasRollo, clavePieza, leerCorreccionLargo, corregirLargoRollo, mensajeLargoCorregido, quitarRolloDeCorte, moverRolloDeCorte, leerMoverRollo, mensajeQuitado, mensajeMovido } from '../helpers/rollosCorte.js';
import { pdfOrdenCorte } from '../helpers/ordenCortePdf.js';
import { detalleCorte } from '../helpers/detalleCorte.js';
import { confirmarTelasFicha, completasPorTelas, telasDeReceta } from '../helpers/fichasDeCorte.js';
import { armarPase, recetaPorPieza, pasarAConfeccion, vistaPreviaPase } from '../helpers/bancoPiezas.js';
import { migrarBancoPiezas } from '../seed/migracionBancoPiezas.js';
import { migrarTelasFicha } from '../seed/migracionTelasFicha.js';
import { tableroCorte } from '../helpers/tableroCorte.js';
import { PassThrough } from 'stream';
import { migrarRollosTela } from '../seed/migracionRollosTela.js';
import { migrarOrdenesProduccion } from '../seed/migracionOrdenesProduccion.js';
import { migrarOrdenesCorte } from '../seed/migracionOrdenesCorte.js';
import { migrarCorteSinTela } from '../seed/migracionCorteSinTela.js';
import { migrarRolloSeparado } from '../seed/migracionRolloSeparado.js';
import { migrarPiezasRollo } from '../seed/migracionPiezasRollo.js';

// Orden de corte desde el trazo (decidido con el dueño el 2026-11-21). El trazo real de
// prueba (tests/fixtures/trazo-tres-referencias.dxf, "alejo emvoar.dxf") trae tres
// referencias en Mallatex (código 1), 618 × 140 cm:
//   REF 0213 BODY ROMA   3 espaldas + 3 frentes por capa  → 3 prendas completas
//   REF 0172 BODY SEUL   10 espaldas + 20 mangas, sin frente
//   REF 0395 BODY AGATA  "@MANGA" y "MANGA" (1XT cada una: dos piezas distintas, como está hoy
//                        en Optitex; el archivo original traía 2XT de antes de la regla)

const TRAZO = readFileSync(new URL('./fixtures/trazo-tres-referencias.dxf', import.meta.url));
// Exportado con la regla de Optitex (wiki): "Quality: 2XT" y "Annotation: BODY".
const TRAZO_CALIDAD = readFileSync(new URL('./fixtures/trazo-calidad-optitex.dxf', import.meta.url), 'utf8');
const FICHA_ROMA = readFileSync(new URL('./fixtures/ficha-body-roma.dxf', import.meta.url), 'utf8');
const FICHA_AUTOCAD = readFileSync(new URL('./fixtures/ficha-autocad-mtext.dxf', import.meta.url), 'utf8');
const ROMA = 'REF 0213 BODY ROMA', SEUL = 'REF 0172 BODY SEUL', AGATA = 'REF 0395 BODY AGATA';
const ACTOR = { origen: 'panel', idUsuario: null, nombreUsuario: 'test', empleado: null };
const HORA = 3600 * 1000;
const sinSubir = async () => {};
const manana = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 2); return fechaHoyBogota(d); };

let usuario, tela, negro, blanco, rolloNegro, rolloBlanco, fichaRoma, moldeAgata, etiqueta, videoAgata;

// ── Lectura del trazo (puro) ─────────────────────────────────────────────────────────────

test('lee el trazo real: 40 piezas, 618 × 140 cm, tres referencias en la tela 1', () => {
    const l = leerTrazo(TRAZO.toString('utf8'));
    assert.equal(l.piezas.length, 40);
    assert.equal(l.sinEtiqueta, 0);
    assert.equal(Math.round(l.largoCm), 618);
    assert.equal(Math.round(l.anchoCm), 140);
    assert.deepEqual([...new Set(l.piezas.map(p => p.material))], ['1']);
    assert.deepEqual(referenciasDeTrazo(l.piezas).map(r => r.estilo), [SEUL, ROMA, AGATA]);
    assert.deepEqual(preguntasEspejo(l.piezas), [{ estilo: AGATA, pieza: 'MANGA' }]);
});

test('prendas por capa: ROMA da 3; SEUL contra una receta con frente no da ninguna', () => {
    const refs = new Map(referenciasDeTrazo(leerTrazo(TRAZO.toString('utf8')).piezas).map(r => [r.estilo, r]));
    assert.deepEqual(resultadoReferencia({ colocadas: refs.get(ROMA).piezas, receta: recetaDeDxf(FICHA_ROMA) }).porTalla, { UNICA: 3 });

    const recetaSeul = [{ nombre: 'FRENTE', talla: 'M', porPrenda: 1 }, { nombre: 'ESPALDA', talla: 'M', porPrenda: 1 }, { nombre: 'MANGA', talla: 'M', porPrenda: 2 }];
    const seul = resultadoReferencia({ colocadas: refs.get(SEUL).piezas, receta: recetaSeul });
    assert.equal(seul.prendasPorCapa, 0);
    assert.deepEqual(seul.faltantes, [{ nombre: 'FRENTE', talla: 'M' }]);
    assert.equal(seul.necesitaDecision, true);
    // Sin receta, las piezas del trazo son la prenda: 10 (sobran 10 mangas).
    const sola = prendasPorCapa(refs.get(SEUL).piezas, refs.get(SEUL).piezas);
    assert.deepEqual(sola.porTalla, { M: 10 });
    assert.deepEqual(sola.sobrantes, [{ nombre: 'MANGA', talla: 'M', cantidad: 10 }]);
});

test('"@MANGA" cuenta con "MANGA" solo si el operador dice que es su espejo', () => {
    // La ficha de AGATA pide 2 mangas por prenda y no conoce "@MANGA".
    const receta = [
        { nombre: 'MANGA', talla: 'UNICA', porPrenda: 2 },
        { nombre: 'ESPALDA SUPERIOR MAYA', talla: 'UNICA', porPrenda: 1 },
        { nombre: 'FRENTE SUPERIOR MAYA', talla: 'UNICA', porPrenda: 1 }
    ];
    const agata = (texto, espejos) => {
        const ref = referenciasDeTrazo(aplicarEspejos(leerTrazo(texto).piezas, espejos)).find(r => r.estilo === AGATA);
        return resultadoReferencia({ colocadas: ref.piezas, receta });
    };
    const espejo = new Set([`${AGATA}|MANGA`]);
    // "@MANGA" es otra pieza con su Calidad: 1XT + 1XT = 2 por prenda.
    assert.equal(agata(TRAZO.toString('utf8'), espejo).prendasPorCapa, 1);
    const no = agata(TRAZO.toString('utf8'), new Set());
    assert.equal(no.prendasPorCapa, 0);           // una manga sola, y la ficha pide 2
    assert.equal(no.necesitaDecision, true);
    // Tres MANGA y tres @MANGA, 1XT cada una: con la ficha, que pide 2, salen 3 y no sobra nada.
    assert.equal(agata(TRAZO_CALIDAD, espejo).prendasPorCapa, 3);
    assert.deepEqual(agata(TRAZO_CALIDAD, espejo).sueltas, []);
});

test('ROMA3: las tres referencias dan 3 prendas por capa y no sobra nada (SEUL con Par en la manga, AGATA con @MANGA)', () => {
    const l = leerTrazo(readFileSync(new URL('./fixtures/trazo-roma3.dxf', import.meta.url), 'utf8'));
    const espejos = new Set(preguntasEspejo(l.piezas).map(e => `${e.estilo}|${e.pieza}`));
    for (const ref of referenciasDeTrazo(aplicarEspejos(l.piezas, espejos))) {
        const r = resultadoReferencia({ colocadas: ref.piezas, receta: null });
        assert.equal(r.prendasPorCapa, 3, ref.estilo);
        assert.deepEqual(r.sueltas, [], ref.estilo);
    }
});

test('una prenda en dos materiales: el trazo de una tela solo compara las piezas de esa tela', () => {
    // SEUL: espalda y 2 mangas en el material 1; frente y sesgo en el 2.
    const receta = [
        { nombre: 'ESPALDA', talla: 'M', porPrenda: 1, material: '1' },
        { nombre: 'MANGA', talla: 'M', porPrenda: 2, material: '1' },
        { nombre: 'FRENTE', talla: 'M', porPrenda: 1, material: '2' },
        { nombre: 'SESGO', talla: 'M', porPrenda: 2, material: '2' }
    ];
    const enMallatex = recetaDeTela(receta, '1');
    assert.deepEqual(enMallatex.receta.map(r => r.nombre), ['ESPALDA', 'MANGA']);
    assert.deepEqual(enMallatex.otrosMateriales, ['2']);
    const trazo = [{ nombre: 'ESPALDA', talla: 'M', colocadas: 3 }, { nombre: 'MANGA', talla: 'M', colocadas: 6 }];
    const r = resultadoReferencia({ colocadas: trazo, receta: enMallatex.receta });
    assert.equal(r.prendasPorCapa, 3);
    assert.equal(r.necesitaDecision, false);
    // Una pieza sin material (ficha leída antes de guardarlo) va en cualquier tela; "1-23" = "1.23".
    assert.equal(recetaDeTela([{ nombre: 'X', talla: 'M', porPrenda: 1, material: null }], '2').receta.length, 1);
    assert.equal(recetaDeTela([{ nombre: 'X', talla: 'M', porPrenda: 1, material: '1.23' }], '1-23').receta.length, 1);
});

test('la "Calidad" de Optitex (Quality) dice cuántas de esa pieza lleva la prenda; la "Descripción" no cuenta', () => {
    const l = leerTrazo(TRAZO_CALIDAD);
    const refs = new Map(referenciasDeTrazo(l.piezas).map(r => [r.estilo, r]));
    assert.deepEqual(refs.get(SEUL).piezas.map(p => `${p.nombre} ${p.colocadas}/${p.porPrenda}`), ['ESPALDA 3/1', 'MANGA 6/2']);
    // Sin la ficha, SEUL da 3 prendas y no sobra ninguna manga (antes contaba 6).
    const seul = prendasPorCapa(refs.get(SEUL).piezas, refs.get(SEUL).piezas);
    assert.deepEqual(seul.porTalla, { M: 3 });
    assert.deepEqual(seul.sobrantes, []);
    assert.equal(Math.round(l.largoCm), 280);
});

test('el patrón de una referencia sale del trazo con una pieza de cada', () => {
    const l = leerTrazo(TRAZO.toString('utf8'));
    assert.deepEqual(recetaDeDxf(dxfDeReferencia(l, SEUL)).map(p => `${p.nombre}/${p.talla}`).sort(), ['ESPALDA/M', 'MANGA/M']);
});

test('un DXF vuelto a guardar en AutoCAD (LWPOLYLINE, MTEXT, "Style Name" al final) también se lee', () => {
    const receta = recetaDeDxf(FICHA_AUTOCAD);
    // "Size: TALLAS/M" es un patrón graduado: S y M.
    assert.deepEqual(receta.map(p => `${p.nombre}/${p.talla}×${p.porPrenda}`).sort(), ['ESPALDA/M×2', 'ESPALDA/S×2', 'FRENTE/M×2', 'FRENTE/S×2']);
});

test('cantidades = prendas por capa × capas de cada color; el reparto no pierde un centavo', () => {
    const c = cantidadesDeCorte({ UNICA: 3 }, [{ idAtributoColor: 1, capas: 2 }, { idAtributoColor: 2, capas: 1 }, { idAtributoColor: 1, capas: 4 }]);
    assert.deepEqual(c, [{ idAtributoColor: 1, talla: 'UNICA', cantidad: 18 }, { idAtributoColor: 2, talla: 'UNICA', cantidad: 3 }]);
    const partes = repartirPorPeso(dec('100000.01'), [dec(1), dec(1), dec(1)], 2);
    assert.equal(partes.reduce((s, p) => s.plus(p), dec(0)).toString(), '100000.01');
});

// ── Con base de datos ────────────────────────────────────────────────────────────────────

before(async () => {
    await prepararBaseDePrueba();
    await migrarRollosTela();
    await migrarOrdenesProduccion();
    await migrarOrdenesCorte();
    await migrarCorteSinTela();
    await migrarRolloSeparado();
    await migrarPiezasRollo();
    await migrarTelasFicha();
    await migrarBancoPiezas();
    usuario = await crearEmpleadoConUsuario({ conEmpleado: false });
    tela = await Material.create({ codigoMaterial: '1', nombre: 'Mallatex', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    [negro, blanco] = await Promise.all([
        Atributos.create({ tipo: 'COLOR', valor: `Negro ${randomUUID().slice(0, 4)}`, codigo1: '#000000' }),
        Atributos.create({ tipo: 'COLOR', valor: `Blanco ${randomUUID().slice(0, 4)}`, codigo1: '#ffffff' })
    ]);
    // Dos rollos tendidos hace tres días: listos para cortar.
    const comprar = (idAtributoColor, metros, costo) => db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela.idMaterial, idAtributoColor, cantidad: dec(metros).times(100), costoUnitario: costo, actor: ACTOR, transaction });
        const [r] = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros([metros]), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction, ahora: new Date(Date.now() - 72 * HORA) });
        return r;
    });
    rolloNegro = await comprar(negro.idAtributo, '20', 50);      // caben 3 capas de 6,18 m
    rolloBlanco = await comprar(blanco.idAtributo, '10', 40);    // cabe 1

    // ROMA ya tiene ficha terminada, con sus piezas y un insumo.
    const familia = await Familia.create({ nombreFamilia: 'BODY ROMA MALLATEX' });
    const dxf = await FichaConfeccionDxf.create({
        idUsuarioCarga: usuario.idUsuario, nombreOriginal: 'REF 0213 BODY ROMA.dxf', pesoBytes: 1, estado: 'listo',
        estiloNombre: ROMA, talla: ['Talla Única'], idFamiliaAsociada: familia.idFamilia
    });
    await FichaConfeccionDxfPieza.bulkCreate(recetaDeDxf(FICHA_ROMA).map(p => ({ idArchivoDxf: dxf.idArchivoDxf, nombrePieza: p.nombre, talla: p.talla, porPrenda: p.porPrenda })));
    const molde = await FichaConfeccionMolde.create({ idUsuarioCarga: usuario.idUsuario, nombreOriginal: 'roma.jpg', pesoBytes: 1, tipoArchivo: 'jpg', objectKey: 'moldes/roma.jpg', shaHash: 'x' });
    fichaRoma = await FichaConfeccion.create({
        idUsuarioCreacion: usuario.idUsuario, idDxf: dxf.idArchivoDxf, idMolde: molde.idMolde, referencia: 'BODY ROMA MALLATEX',
        materialNombre: 'Mallatex', precioConfeccion: 4000, cantidadTotal: 0
    });
    etiqueta = await Material.create({ codigoMaterial: '900', nombre: 'Etiqueta', tipo: 'insumo', unidadConsumo: 'unidad' });
    videoAgata = await FichaConfeccionVideo.create({ idUsuarioCarga: usuario.idUsuario, nombreOriginal: 'agata.mp4', orden: 1, cloudflareVideoUid: 'uid-agata', estado: 'ready' });
    await FichaConfeccionInsumo.create({ idFicha: fichaRoma.idFicha, idMaterial: etiqueta.idMaterial, nombreMaterial: 'Etiqueta', cantidad: 1, orden: 1 });
    moldeAgata = await FichaConfeccionMolde.create({ idUsuarioCarga: usuario.idUsuario, nombreOriginal: 'agata.jpg', pesoBytes: 1, tipoArchivo: 'jpg', objectKey: 'moldes/agata.jpg', shaHash: 'y' });
});
after(cerrarBase);

const respuestas = (cambios = {}) => ({
    fechaRequerida: manana(),
    espejos: { [`${AGATA}|MANGA`]: true },
    referencias: {
        [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'pendientes' },
        [AGATA]: {
            modo: 'ahora', nombreFamilia: 'BODY AGATA', idMolde: moldeAgata.idMolde, precioConfeccion: '3.500',
            insumos: [{ idMaterial: etiqueta.idMaterial, cantidad: 2 }], idsVideos: [videoAgata.idVideo], complementos: 'Elástico al asiento'
        }
    },
    rollos: [{ idRollo: rolloNegro.idRollo, capas: 2 }, { idRollo: rolloBlanco.idRollo, capas: 1 }],
    ...cambios
});

test('el análisis cruza cada referencia con la ficha de su Style Name y trae los rollos listos', async () => {
    const a = await analizarTrazo(TRAZO);
    assert.equal(a.tela.idMaterial, tela.idMaterial);
    const ficha = Object.fromEntries(a.referencias.map(r => [r.estilo, r.ficha?.idFicha ?? null]));
    assert.deepEqual(ficha, { [SEUL]: null, [ROMA]: fichaRoma.idFicha, [AGATA]: null });
    assert.deepEqual(a.rollos.map(r => [r.codigo, r.capasMax]).sort(), [[rolloBlanco.codigoRollo, 1], [rolloNegro.codigoRollo, 3]].sort());
});

test('no se arma el corte sin responder lo que el sistema no puede saber', async () => {
    const a = await analizarTrazo(TRAZO);
    const sin = async (cambios) => (await validarCorte(respuestas(cambios), a, usuario.idUsuario)).error;
    assert.match(await sin({ espejos: {} }), /espejo/);
    assert.match(await sin({ referencias: { [AGATA]: respuestas().referencias[AGATA] } }), /SEUL no tiene ficha/);
    assert.match(await sin({ referencias: { ...respuestas().referencias, [SEUL]: { modo: 'despues', faltanPiezas: true } } }), /qué hacer con ellas/);
    assert.match(await sin({ rollos: [{ idRollo: rolloBlanco.idRollo, capas: 2 }] }), /le caben 1 capa/);
    assert.match(await sin({ rollos: [] }), /al menos un rollo/);
    assert.match(await sin({ referencias: { ...respuestas().referencias, [SEUL]: { ...respuestas().referencias[AGATA], idsVideos: [videoAgata.idVideo] } } }), /mismo video está en dos fichas/);
    assert.match(await sin({ referencias: { ...respuestas().referencias, [AGATA]: { ...respuestas().referencias[AGATA], precioConfeccion: '99999999999999' } } }), /no puede pasar de/);
    const otro = await FichaConfeccionMolde.create({ idUsuarioCarga: (await crearEmpleadoConUsuario({ conEmpleado: false })).idUsuario, nombreOriginal: 'x.jpg', pesoBytes: 1, tipoArchivo: 'jpg', objectKey: 'moldes/x.jpg', shaHash: 'z' });
    assert.match(await sin({ referencias: { ...respuestas().referencias, [AGATA]: { modo: 'ahora', nombreFamilia: 'X', idMolde: otro.idMolde } } }), /no lo subiste tú/);
});

let idCorte;
test('crear el corte: fichas base para lo que no tenía, nada movido todavía', async () => {
    const a = await analizarTrazo(TRAZO);
    const { datos, error } = await validarCorte(respuestas(), a, usuario.idUsuario);
    assert.equal(error, undefined);
    const subidas = [];
    const { orden, fichasNuevas } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'alejo emvoar.dxf', analisis: a, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: async (key) => { subidas.push(key); } });
    // Solo sube el trazo: el DXF de cada ficha base se recorta del trazo al pedirlo.
    assert.equal(subidas.length, 1);
    idCorte = orden.idOrdenCorte;
    assert.match(orden.numeroCorte, /^CT-\d+$/);
    assert.equal(fichasNuevas.length, 2);

    const nuevas = await FichaConfeccion.findAll({ where: { idFicha: fichasNuevas }, include: [{ model: FichaConfeccionDxf, as: 'dxf', include: [{ model: FichaConfeccionDxfPieza, as: 'piezas' }] }] });
    const porEstilo = Object.fromEntries(nuevas.map(f => [f.dxf.estiloNombre, f]));
    // SEUL quedó pendiente; AGATA se creó completa, con su familia y la manga espejo unida,
    // pero las dos solo conocen la tela de este trazo: quedan con sus telas sin confirmar y,
    // por eso, pendientes (2026-12-19).
    assert.equal(porEstilo[SEUL].estado, 'pendiente');
    assert.equal(porEstilo[SEUL].dxf.objectKey, null);
    assert.equal(porEstilo[AGATA].estado, 'pendiente');
    assert.equal(porEstilo[AGATA].telasConfirmadas, false);
    assert.equal(porEstilo[AGATA].referencia, 'BODY AGATA');
    assert.equal(Number(porEstilo[AGATA].precioConfeccion), 3500);
    // Lo mismo que guarda el asistente: insumos por prenda, videos y textos.
    assert.equal(porEstilo[AGATA].complementos, 'Elástico al asiento');
    assert.deepEqual((await FichaConfeccionInsumo.findAll({ where: { idFicha: porEstilo[AGATA].idFicha }, raw: true })).map(i => i.cantidad), [2]);
    assert.equal((await FichaConfeccionVideo.findByPk(videoAgata.idVideo)).idFicha, porEstilo[AGATA].idFicha);
    assert.deepEqual(porEstilo[AGATA].dxf.piezas.map(p => p.nombrePieza).sort(), ['ESPALDA SUPERIOR MAYA', 'FRENTE SUPERIOR MAYA', 'MANGA']);

    assert.equal(Number((await InsumoRollo.findByPk(rolloNegro.idRollo)).metrajeActualCm), 2000);   // intacto
});

test('el portal del operador ve el corte por cortar en "Órdenes de corte", sin ids', async () => {
    const { numeroCorte } = await OrdenCorte.findByPk(idCorte);
    const corte = (await tableroCorte()).cortes.find(c => c.numero === numeroCorte);
    assert.equal(corte.estado, 'borrador');
    assert.equal(corte.capas, 3);   // 2 capas del rollo negro + 1 del blanco
    assert.ok(corte.referencias.some(r => r.estilo === AGATA && r.prendas === 3));
    assert.ok(corte.rollos.every(r => /^R-/.test(r.codigo) && !('idRollo' in r)));
    assert.ok(!JSON.stringify(corte).includes(idCorte));
});

test('registrar el corte: la tela sale de cada rollo; la orden de confección nace al pasar a confección', async () => {
    const corteAntes = await OrdenCorte.findByPk(idCorte);
    const largo = dec(corteAntes.largoCm);
    await db.transaction(t => registrarCorte({ idOrdenCorte: idCorte, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }));

    const negroDespues = await InsumoRollo.findByPk(rolloNegro.idRollo);
    assert.equal(dec(negroDespues.metrajeActualCm).toString(), dec(2000).minus(largo.times(2)).toString());
    const capaNegro = await InsumoCapa.findByPk(rolloNegro.idCapa);
    assert.equal(dec(capaNegro.cantidadConsumida).toString(), largo.times(2).toString());

    // Registrar ya no crea órdenes (2026-12-20): nacen con "Pasar a proceso de confección".
    assert.equal(await OrdenProduccion.count({ where: { idOrdenCorte: idCorte } }), 0);
    // ROMA: 3 por capa × (2 negras, 1 blanca). Sin sobrantes: el trazo trae prendas completas.
    const vista = await vistaPreviaPase(fichaRoma.idFicha);
    assert.equal(vista.motivo, null);
    assert.equal(vista.prendas, 9);
    const pase = await db.transaction(t => pasarAConfeccion({ idFicha: fichaRoma.idFicha, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }));
    assert.equal(pase.prendas, 9);
    assert.equal(pase.alBanco, 0);
    const roma = await OrdenProduccion.findByPk(pase.orden.idOrdenProduccion);
    const cant = await OrdenProduccionCantidad.findAll({ where: { idOrdenProduccion: roma.idOrdenProduccion }, raw: true });
    assert.deepEqual(Object.fromEntries(cant.map(c => [c.idAtributoColor, c.cantidad])), { [negro.idAtributo]: 6, [blanco.idAtributo]: 3 });
    assert.equal(roma.estado, 'borrador');
    // Lo que ya pasó no pasa otra vez.
    await assert.rejects(() => db.transaction(t => pasarAConfeccion({ idFicha: fichaRoma.idFicha, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t })), /No hay piezas/);

    // El costo del corte se reparte sin perder nada: 2 capas a $50 + 1 a $40 por cm.
    const corte = await OrdenCorte.findByPk(idCorte, { include: ['referencias'] });
    assert.equal(corte.estado, 'cortada');
    assert.equal(dec(corte.costoTela).toString(), largo.times(2).times(50).plus(largo.times(40)).toDecimalPlaces(2).toString());
    const suma = corte.referencias.reduce((s, r) => s.plus(dec(r.costoTela)), dec(0));
    assert.equal(suma.toString(), dec(corte.costoTela).toString());
    const detalle = await detalleCorte(idCorte);
    for (const referencia of detalle.referencias.filter(r => r.costoTela !== null)) {
        const costoDistribuido = referencia.piezas.reduce(
            (s, p) => s.plus(dec(p.costoTelaPorPieza).times(p.total)), dec(0)
        );
        assert.ok(costoDistribuido.minus(dec(referencia.costoTela)).abs().lte(1), `el costo de las piezas de ${referencia.estilo} debe cuadrar con su parte de la tela`);
    }
    assert.equal(await OrdenCorteEstado.count({ where: { idOrdenCorte: idCorte, accion: 'cortada' } }), 1);
});

test('un corte registrado no se registra otra vez', async () => {
    await assert.rejects(() => db.transaction(t => registrarCorte({ idOrdenCorte: idCorte, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t })), /ya se registró/);
});

test('la ficha base pendiente pasa a activa con molde, familia y sus telas confirmadas', async () => {
    const pendiente = await FichaConfeccion.findOne({ where: { estado: 'pendiente' }, include: [{ model: FichaConfeccionDxf, as: 'dxf', where: { estiloNombre: SEUL } }] });
    assert.equal(await db.transaction(t => promoverFichaSiCompleta(pendiente.idFicha, usuario.idUsuario, t)), false);
    const familia = await Familia.create({ nombreFamilia: 'BODY SEUL' });
    await FichaConfeccionDxf.update({ idFamiliaAsociada: familia.idFamilia }, { where: { idArchivoDxf: pendiente.idDxf } });
    await FichaConfeccion.update({ idMolde: moldeAgata.idMolde }, { where: { idFicha: pendiente.idFicha } });
    // Con molde y familia todavía le falta confirmar sus telas.
    assert.equal(await db.transaction(t => promoverFichaSiCompleta(pendiente.idFicha, usuario.idUsuario, t)), false);
    // Confirmarlas la deja activa.
    assert.equal(await db.transaction(t => confirmarTelasFicha({ idFicha: pendiente.idFicha, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t })), true);
    assert.equal((await FichaConfeccion.findByPk(pendiente.idFicha)).estado, 'activa');
    await assert.rejects(() => db.transaction(t => confirmarTelasFicha({ idFicha: pendiente.idFicha, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t })), /ya estaban confirmadas/);
});

test('dos registros del mismo corte a la vez: uno solo mueve la tela', async () => {
    const a = await analizarTrazo(TRAZO);
    const { datos } = await validarCorte(respuestas({
        referencias: {
            [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' },
            [AGATA]: { modo: 'despues', piezasSueltas: null }
        },
        rollos: [{ idRollo: rolloNegro.idRollo, capas: 1 }]
    }), a, usuario.idUsuario);
    assert.ok(datos, 'el segundo corte debería validar');
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'otra.dxf', analisis: a, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const antes = dec((await InsumoRollo.findByPk(rolloNegro.idRollo)).metrajeActualCm);
    const intentos = await Promise.allSettled([1, 2].map(() =>
        db.transaction(t => registrarCorte({ idOrdenCorte: orden.idOrdenCorte, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }))));
    assert.equal(intentos.filter(x => x.status === 'fulfilled').length, 1);
    const despues = dec((await InsumoRollo.findByPk(rolloNegro.idRollo)).metrajeActualCm);
    assert.equal(antes.minus(despues).toString(), dec(orden.largoCm).toString());
});

test('la bitácora del corte no se edita ni se borra', async () => {
    const fila = await OrdenCorteEstado.findOne();
    await assert.rejects(() => db.query('UPDATE ORDENES_CORTE_ESTADOS SET motivo = "x" WHERE idRegistro = :id', { replacements: { id: fila.idRegistro } }), /append-only/);
    await assert.rejects(() => db.query('DELETE FROM ORDENES_CORTE_ESTADOS WHERE idRegistro = :id', { replacements: { id: fila.idRegistro } }), /append-only/);
});

test('la hoja del corte sale en PDF aunque las referencias no quepan en una página', async () => {
    const ref = (i) => ({
        estilo: `REF ${i}`, tipoPrenda: i % 2 ? 'BODY' : null, excluida: i === 3, faltanPiezas: i === 4,
        tallas: [{ codigo: 'S', etiqueta: 'S', porCapa: 2 }, { codigo: 'M', etiqueta: 'M', porCapa: 1 }],
        grilla: [{ color: { idAtributo: 1, valor: 'Negro' }, porTalla: { S: 14, M: 7 } }], prendas: 21,
        piezas: [{ nombre: 'FRENTE', talla: 'S', porPrenda: 1 }, { nombre: 'MANGA', talla: 'S', porPrenda: 2 }],
        sueltas: i === 2 ? [{ nombre: 'ESPALDA', talla: 'M', total: 7 }] : []
    });
    const detalle = {
        corte: { numeroCorte: 'CT-99', estado: 'borrador', createdAt: new Date(), fechaRequerida: '2026-12-01', nombreArchivo: 't.dxf', largoCm: 618, anchoCm: 140, notas: null, material: { nombre: 'Mallatex', codigoMaterial: '1' } },
        rollos: [{ codigo: 'R-1', color: 'Negro', capas: 7, metros: 43.26 }], referencias: Array.from({ length: 14 }, (_, i) => ref(i)),
        proveedores: [], capasTotal: 7, metrosTotal: 43.26, aprovechamiento: '75.1'
    };
    const salida = new PassThrough();
    const trozos = [];
    salida.on('data', (d) => trozos.push(d));
    const fin = new Promise((resolve) => salida.on('end', resolve));
    pdfOrdenCorte(detalle, salida);
    await fin;
    const pdf = Buffer.concat(trozos).toString('latin1');
    assert.ok(pdf.startsWith('%PDF'));
    assert.ok((pdf.match(/\/Type \/Page\b/g) || []).length >= 2, 'catorce referencias pasan a una segunda hoja');
});

test('un rollo sin medir se elige con sus metros y se mide al crear el corte', async () => {
    // Tela pedida por rollo (2026-12-01): entra sin medir y se mide al usarla en un corte.
    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '22.5' }], costoRollo: dec(124000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction: t, ahora: new Date(Date.now() - 72 * HORA) }));

    const a = await analizarTrazo(TRAZO);
    const enAnalisis = a.rollos.find(x => x.idRollo === r.idRollo);
    assert.equal(enAnalisis.sinMedir, true);
    assert.equal(enAnalisis.capasMax, null);

    const con = (fila) => validarCorte(respuestas({
        referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } },
        rollos: [{ idRollo: r.idRollo, ...fila }]
    }), a, usuario.idUsuario);
    assert.match((await con({ capas: 1 })).error, /metros que mide/);
    const cabenDos = Math.floor(1240 / a.trazo.largoCm);
    assert.match((await con({ capas: cabenDos + 1, metros: '12.4' })).error, new RegExp(`le caben ${cabenDos} capa`));
    const { datos } = await con({ capas: 1, metros: '12.4' });
    assert.ok(datos);

    await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'medir.dxf', analisis: a, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const medido = await InsumoRollo.findByPk(r.idRollo);
    assert.equal(Number(medido.metrajeInicialCm), 1240);
    const capa = await InsumoCapa.findByPk(medido.idCapa);
    assert.equal(Number(capa.cantidadInicial), 1240);
    assert.equal(Number(capa.costoUnitario), 100, '$124.000 del rollo ÷ 1.240 cm');
});

test('un rollo más angosto que el trazo no se puede usar; uno sin ancho medido sí', async () => {
    // Decidido con el dueño el 2026-12-02: el ancho se mide al tender (panel de corte).
    const a = await analizarTrazo(TRAZO);
    const trazoCm = a.trazo.anchoCm;
    const con = (cambios) => validarCorte(respuestas({
        referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } },
        rollos: [{ idRollo: rolloBlanco.idRollo, capas: 1 }], ...cambios
    }), a, usuario.idUsuario);

    await InsumoRollo.update({ anchoCm: (trazoCm - 2).toFixed(2) }, { where: { idRollo: rolloBlanco.idRollo } });
    const angosto = await analizarTrazo(TRAZO);
    const enAnalisis = angosto.rollos.find(r => r.idRollo === rolloBlanco.idRollo);
    assert.equal(enAnalisis.anchoCm, Number((trazoCm - 2).toFixed(2)));
    assert.equal(enAnalisis.anchoCorto, true);
    assert.match((await validarCorte(respuestas({
        referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } },
        rollos: [{ idRollo: rolloBlanco.idRollo, capas: 1 }]
    }), angosto, usuario.idUsuario)).error, /más angosto que el trazo/);

    await InsumoRollo.update({ anchoCm: (trazoCm + 3).toFixed(2) }, { where: { idRollo: rolloBlanco.idRollo } });
    assert.equal((await analizarTrazo(TRAZO)).rollos.find(r => r.idRollo === rolloBlanco.idRollo).anchoCorto, false);

    await InsumoRollo.update({ anchoCm: null }, { where: { idRollo: rolloBlanco.idRollo } });
    const sinAncho = (await analizarTrazo(TRAZO)).rollos.find(r => r.idRollo === rolloBlanco.idRollo);
    assert.equal(sinAncho.anchoCm, null);
    assert.equal(sinAncho.anchoCorto, false);
    // A este rollo ya no le cabe una capa (se cortó en un test anterior): solo se revisa que el ancho no lo bloquee.
    assert.doesNotMatch((await con()).error ?? '', /angosto/);
});

test('los rollos en reposo salen aparte con cuándo quedan listos', async () => {
    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }], costoRollo: dec(1000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction: t }));
    const a = await analizarTrazo(TRAZO);
    assert.ok(!a.rollos.some(x => x.idRollo === r.idRollo), 'no se puede elegir');
    const enReposo = a.enReposo.find(x => x.codigo === r.codigoRollo);
    assert.ok(enReposo, 'sale en la lista de reposo');
    assert.ok(new Date(enReposo.listoDesde) > new Date(), 'con la hora en que queda listo');
    assert.equal(enReposo.color, negro.valor);
});

test('sin tela lista, el corte se guarda en borrador sin rollos y se le eligen después', async () => {
    // Decidido con el dueño el 2026-12-11: subir el trazo aunque no haya rollos listos.
    const a = await analizarTrazo(TRAZO);
    assert.equal(a.hayTela, true, 'hay rollos listos de Mallatex en la prueba');
    const soloRoma = {
        referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } }
    };
    // Con tela lista no se guarda sin ella: el servidor lo revisa, no el navegador.
    // Con tela lista también se puede guardar sin rollos (2026-12-16): se esperan los que reposan.
    assert.equal((await validarCorte(respuestas({ ...soloRoma, sinTela: true, rollos: [] }), a, usuario.idUsuario)).error, undefined);

    const sinTela = { ...a, hayTela: false, rollos: [] };
    assert.match((await validarCorte(respuestas({ ...soloRoma, rollos: [] }), sinTela, usuario.idUsuario)).error, /al menos un rollo/);
    assert.match((await validarCorte(respuestas({ ...soloRoma, sinTela: true }), sinTela, usuario.idUsuario)).error, /no lleva rollos/);
    const { datos, error } = await validarCorte(respuestas({ ...soloRoma, sinTela: true, rollos: [] }), sinTela, usuario.idUsuario);
    assert.equal(error, undefined);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'sin-tela.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });

    // El portal lo ve sin tela, y no se registra sin rollos.
    const enPortal = (await tableroCorte()).cortes.find(c => c.numero === orden.numeroCorte);
    assert.equal(enPortal.sinTela, true);
    assert.equal(enPortal.capas, 0);
    await assert.rejects(() => db.transaction(t => registrarCorte({ idOrdenCorte: orden.idOrdenCorte, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t })), /todavía no tiene tela/);

    // Llega la tela: un rollo de 10 m, tendido y ya listo.
    const nuevo = await db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, cantidad: dec(1000), costoUnitario: 50, actor: ACTOR, transaction });
        const [rollo] = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros(['10']), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [rollo.idRollo], actor: ACTOR, transaction, ahora: new Date(Date.now() - 72 * HORA) });
        return rollo;
    });

    // Elegir los rollos: mismas reglas que al crear.
    const asignar = (rollosPedidos) => db.transaction(t => asignarRollosCorte({ idOrdenCorte: orden.idOrdenCorte, rollosPedidos, actor: ACTOR, transaction: t }));
    await assert.rejects(() => asignar([]), /al menos un rollo/);
    await assert.rejects(() => asignar([{ idRollo: nuevo.idRollo, capas: 99 }]), /le caben/);
    await assert.rejects(() => asignar([{ idRollo: randomUUID(), capas: 1 }]), /ya no está listo/);
    const r = await asignar([{ idRollo: nuevo.idRollo, capas: 1 }]);
    assert.equal(r.capas, 1);
    const bitacora = await OrdenCorteEstado.findAll({ where: { idOrdenCorte: orden.idOrdenCorte, accion: 'rollos_asignados' }, raw: true });
    assert.equal(bitacora.length, 1);
    assert.match(bitacora[0].motivo, new RegExp(nuevo.codigoRollo));
    // Ya lo lleva: no se repite. Pero se le pueden agregar más mientras sea borrador (2026-12-17).
    await assert.rejects(() => asignar([{ idRollo: nuevo.idRollo, capas: 1 }]), /ya está en este corte/);
    assert.equal((await tableroCorte()).cortes.find(c => c.numero === orden.numeroCorte).sinTela, false);
    const otro = await db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, cantidad: dec(1000), costoUnitario: 50, actor: ACTOR, transaction });
        const [rollo] = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros(['10']), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [rollo.idRollo], actor: ACTOR, transaction, ahora: new Date(Date.now() - 72 * HORA) });
        return rollo;
    });
    // Los que ya lleva no salen para elegir otra vez; el nuevo sí.
    const paraAgregar = await rollosParaCorte(tela.idMaterial, Number(orden.largoCm), Number(orden.anchoCm), orden.idOrdenCorte);
    assert.ok(!paraAgregar.rollos.some(x => x.idRollo === nuevo.idRollo), 'el que ya lleva no se ofrece');
    assert.ok(paraAgregar.rollos.some(x => x.idRollo === otro.idRollo), 'el nuevo sí');
    const mas = await asignar([{ idRollo: otro.idRollo, capas: 1 }]);
    assert.equal(mas.agregados, true);
    assert.equal(await OrdenCorteRollo.count({ where: { idOrdenCorte: orden.idOrdenCorte } }), 2);
    const bitacora2 = await OrdenCorteEstado.findAll({ where: { idOrdenCorte: orden.idOrdenCorte, accion: 'rollos_asignados' }, order: [['createdAt', 'ASC'], ['idRegistro', 'ASC']], raw: true });
    assert.equal(bitacora2.length, 2);
    assert.match(bitacora2[1].motivo, /^Se agregaron 1 rollo\(s\), 1 capa\(s\)/);

    // Ya con tela, se registra como cualquier corte.
    await db.transaction(t => registrarCorte({ idOrdenCorte: orden.idOrdenCorte, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }));
    assert.equal((await OrdenCorte.findByPk(orden.idOrdenCorte)).estado, 'cortada');
});

test('al crear un corte sin rollos se separan los en reposo que sirven (2026-12-16)', async () => {
    const soloRoma = { sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } };
    const antes = await analizarTrazo(TRAZO);
    const trazoCm = antes.trazo.anchoCm;
    const [ancho, angosto] = await db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, cantidad: dec(2000), costoUnitario: 50, actor: ACTOR, transaction });
        const rollos = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros(['10', '10']), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela.idMaterial, idsRollo: rollos.map(r => r.idRollo), actor: ACTOR, transaction });
        return rollos;
    });
    await InsumoRollo.update({ anchoCm: (trazoCm + 2).toFixed(2) }, { where: { idRollo: ancho.idRollo } });
    await InsumoRollo.update({ anchoCm: (trazoCm - 1).toFixed(2) }, { where: { idRollo: angosto.idRollo } });

    // El análisis del corte nuevo ya dice cuáles se pueden separar (misma regla que al separar).
    const a = await analizarTrazo(TRAZO);
    const enReposo = (c) => a.enReposo.find(r => r.codigo === c);
    assert.equal(enReposo(ancho.codigoRollo).separable, true);
    assert.equal(enReposo(angosto.codigoRollo).separable, false);

    // Solo sin rollos, solo los que sirven, sin repetir.
    assert.match((await validarCorte(respuestas({ ...soloRoma, separar: [angosto.codigoRollo] }), a, usuario.idUsuario)).error, /ya no se puede separar/);
    assert.match((await validarCorte(respuestas({ ...soloRoma, separar: [ancho.codigoRollo, ancho.codigoRollo] }), a, usuario.idUsuario)).error, /no son válidos/);
    assert.match((await validarCorte(respuestas({ ...soloRoma, sinTela: undefined, rollos: [{ idRollo: randomUUID(), capas: 1 }], separar: [ancho.codigoRollo] }), a, usuario.idUsuario)).error, /no separa rollos en reposo/);

    const { datos, error } = await validarCorte(respuestas({ ...soloRoma, separar: [ancho.codigoRollo] }), a, usuario.idUsuario);
    assert.equal(error, undefined);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'separar-al-crear.dxf', analisis: a, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const fila = await InsumoRollo.findByPk(ancho.idRollo);
    assert.equal(fila.idOrdenCorteSeparado, orden.idOrdenCorte);
    assert.equal(await InsumoRolloEstado.count({ where: { idRollo: ancho.idRollo, accion: 'separado' } }), 1);
    // Otro corte nuevo ya no lo ve para separar.
    assert.equal((await analizarTrazo(TRAZO)).enReposo.find(r => r.codigo === ancho.codigoRollo), undefined);
    // Se suelta al cancelar, para no dejarlo apartado en otras pruebas.
    await db.transaction(t => soltarRollosDeCorte({ numeroCorte: orden.numeroCorte, codigos: null, actor: ACTOR, transaction: t }));
});

test('corregir el ancho de un rollo tendido: con motivo, nunca en una orden, y se suelta si ya no cabe (2026-12-16)', async () => {
    assert.match(leerCorreccionAncho({ anchoM: '9', motivo: 'Se midió mal' }).error, /ancho en metros/);
    assert.match(leerCorreccionAncho({ anchoM: '1,6', motivo: 'no' }).error, /por qué/);
    const { anchoCm, motivo } = leerCorreccionAncho({ anchoM: '1,6', motivo: 'Se midió mal' });
    assert.equal(anchoCm.toNumber(), 160);

    const soloRoma = { sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } };
    const a = await analizarTrazo(TRAZO);
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const { datos } = await validarCorte(respuestas(soloRoma), sinTela, usuario.idUsuario);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'ancho.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const trazoCm = Number(orden.anchoCm);
    const [rollo] = await db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, cantidad: dec(1000), costoUnitario: 50, actor: ACTOR, transaction });
        const rollos = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros(['10']), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela.idMaterial, idsRollo: rollos.map(r => r.idRollo), actor: ACTOR, transaction });
        return rollos;
    });
    await InsumoRollo.update({ anchoCm: (trazoCm - 10).toFixed(2) }, { where: { idRollo: rollo.idRollo } });
    const corregir = (cm) => db.transaction(t => corregirAnchoRollo({ codigo: rollo.codigoRollo, anchoCm: dec(cm), motivo, actor: ACTOR, transaction: t }));

    // Más angosto que el trazo no se separa; corregido, sí.
    await assert.rejects(() => db.transaction(t => separarRollosParaCorte({ numeroCorte: orden.numeroCorte, codigos: [rollo.codigoRollo], actor: ACTOR, transaction: t })), /más angosto/);
    const r1 = await corregir(trazoCm + 2);
    assert.equal(r1.soltadoDe, null);
    await assert.rejects(() => corregir(trazoCm + 2), /ya tiene/);
    assert.match((await InsumoRolloEstado.findOne({ where: { idRollo: rollo.idRollo, accion: 'medido' }, order: [['createdAt', 'DESC']] })).motivo, /Ancho corregido .* Se midió mal/);
    await db.transaction(t => separarRollosParaCorte({ numeroCorte: orden.numeroCorte, codigos: [rollo.codigoRollo], actor: ACTOR, transaction: t }));

    // Separado y corregido a uno que ya no cabe: se suelta de esa orden.
    const r2 = await corregir(trazoCm - 5);
    assert.equal(r2.soltadoDe, orden.numeroCorte);
    assert.equal((await InsumoRollo.findByPk(rollo.idRollo)).idOrdenCorteSeparado, null);
    await db.transaction(t => cancelarCorte({ idOrdenCorte: orden.idOrdenCorte, motivo: 'Prueba del ancho corregido', actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t })).catch(() => {});
});

test('separar un rollo en reposo para un corte sin tela: nadie más lo toma y llega elegido al quedar listo', async () => {
    // Decidido con el dueño el 2026-12-11: solo cortes sin tela, solo rollos en reposo con el
    // ancho medido que alcance el trazo; con código de empleado (en la ruta).
    const a = await analizarTrazo(TRAZO);
    const soloRoma = { sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } };
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const nuevaOrden = async () => {
        const { datos } = await validarCorte(respuestas(soloRoma), sinTela, usuario.idUsuario);
        return (await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'separar.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir })).orden;
    };
    const orden = await nuevaOrden();
    const otra = await nuevaOrden();
    const trazoCm = Number(orden.anchoCm);
    // Tres rollos tendidos ahora (en reposo): uno ancho, uno angosto y uno sin ancho medido.
    const [ancho, angosto, sinMedir] = await db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, cantidad: dec(3000), costoUnitario: 50, actor: ACTOR, transaction });
        const rollos = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros(['10', '10', '10']), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela.idMaterial, idsRollo: rollos.map(r => r.idRollo), actor: ACTOR, transaction });
        return rollos;
    });
    await InsumoRollo.update({ anchoCm: (trazoCm + 2).toFixed(2) }, { where: { idRollo: ancho.idRollo } });
    await InsumoRollo.update({ anchoCm: (trazoCm - 1).toFixed(2) }, { where: { idRollo: angosto.idRollo } });

    const separar = (numeroCorte, codigos) => db.transaction(t => separarRollosParaCorte({ numeroCorte, codigos, actor: ACTOR, transaction: t }));
    const soltar = (numeroCorte, codigos) => db.transaction(t => soltarRollosDeCorte({ numeroCorte, codigos, actor: ACTOR, transaction: t }));
    await assert.rejects(() => separar(orden.numeroCorte, [angosto.codigoRollo]), /más angosto que el trazo/);
    await assert.rejects(() => separar(orden.numeroCorte, [sinMedir.codigoRollo]), /ancho medido/);

    // El tablero lo ofrece a los dos cortes sin tela; separado, solo dice para cuál.
    const enTablero = async () => (await tableroCorte()).extendidos.flatMap(l => l.rollos).find(r => r.codigo === ancho.codigoRollo);
    assert.deepEqual((await enTablero()).aptoPara.filter(n => [orden.numeroCorte, otra.numeroCorte].includes(n)).sort(), [orden.numeroCorte, otra.numeroCorte].sort());
    // El detalle del corte en el panel ofrece lo mismo: solo el que cabe en el ancho.
    const enReposoDe = async (o) => Object.fromEntries((await rollosParaCorte(tela.idMaterial, Number(o.largoCm), trazoCm, o.idOrdenCorte)).enReposo
        .filter(r => [ancho, angosto, sinMedir].some(x => x.codigoRollo === r.codigo)).map(r => [r.codigo, [r.separable, r.separado]]));
    assert.deepEqual(await enReposoDe(orden), { [ancho.codigoRollo]: [true, false], [angosto.codigoRollo]: [false, false], [sinMedir.codigoRollo]: [false, false] });
    await separar(orden.numeroCorte, [ancho.codigoRollo]);
    assert.deepEqual([(await enTablero()).separadoPara, (await enTablero()).aptoPara], [orden.numeroCorte, []]);
    await assert.rejects(() => separar(otra.numeroCorte, [ancho.codigoRollo]), /separado para otro corte/);
    await assert.rejects(() => separar(orden.numeroCorte, [ancho.codigoRollo]), /ya está separado/);
    assert.deepEqual((await enReposoDe(orden))[ancho.codigoRollo], [false, true]);
    assert.equal((await enReposoDe(otra))[ancho.codigoRollo], undefined);

    // Termina el reposo: el corte suyo lo ve elegido; los demás (y un corte nuevo) no lo ven.
    await InsumoRollo.update({ listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: ancho.idRollo } });
    const largo = Number(orden.largoCm);
    const suyo = (await rollosParaCorte(tela.idMaterial, largo, trazoCm, orden.idOrdenCorte)).rollos.find(r => r.idRollo === ancho.idRollo);
    assert.equal(suyo?.separado, true);
    assert.ok(!(await rollosParaCorte(tela.idMaterial, largo, trazoCm, otra.idOrdenCorte)).rollos.some(r => r.idRollo === ancho.idRollo));
    assert.ok(!(await analizarTrazo(TRAZO)).rollos.some(r => r.idRollo === ancho.idRollo), 'un corte nuevo no lo ve');
    const asignarOtra = () => db.transaction(t => asignarRollosCorte({ idOrdenCorte: otra.idOrdenCorte, rollosPedidos: [{ idRollo: ancho.idRollo, capas: 1 }], actor: ACTOR, transaction: t }));
    await assert.rejects(asignarOtra, /ya no está listo/, 'el servidor tampoco deja que otro corte lo use');

    // Soltar lo deja libre; separar otra vez y cancelar el corte también lo suelta.
    await InsumoRollo.update({ listoDesde: new Date(Date.now() + 10 * HORA) }, { where: { idRollo: ancho.idRollo } });
    await soltar(orden.numeroCorte, [ancho.codigoRollo]);
    assert.equal((await InsumoRollo.findByPk(ancho.idRollo)).idOrdenCorteSeparado, null);
    await separar(otra.numeroCorte, [ancho.codigoRollo]);
    await db.transaction(t => cancelarCorte({ idOrdenCorte: otra.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
    assert.equal((await InsumoRollo.findByPk(ancho.idRollo)).idOrdenCorteSeparado, null);
    const bitacora = (await InsumoRolloEstado.findAll({ where: { idRollo: ancho.idRollo }, order: [['idRegistro', 'ASC']], raw: true }))
        .filter(e => e.accion.startsWith('separado')).map(e => [e.accion, e.motivo]);
    assert.deepEqual(bitacora, [
        ['separado', `Separado para ${orden.numeroCorte}`], ['separado_soltado', `Soltado de ${orden.numeroCorte}`],
        ['separado', `Separado para ${otra.numeroCorte}`], ['separado_soltado', `${otra.numeroCorte} se canceló`]
    ]);

    // Un corte que ya tiene tela no recibe rollos separados.
    await db.transaction(t => cancelarCorte({ idOrdenCorte: orden.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
    await assert.rejects(() => separar(orden.numeroCorte, [ancho.codigoRollo]), /ya se cortó o se canceló/);
});

test('el cortador escribe el largo de los rollos separados ya listos y pasa el corte a cortar; ya no se devuelven', async () => {
    // Decidido con el dueño el 2026-12-12: en "Órdenes de corte" del portal, el largo de cada
    // rollo separado que terminó su reposo; la orden los toma con todas las capas que les caben.
    const a = await analizarTrazo(TRAZO);
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const { datos } = await validarCorte(respuestas({ sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } }), sinTela, usuario.idUsuario);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'largo.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const trazoCm = Number(orden.anchoCm);
    const largoTrazo = Number(orden.largoCm);

    // Dos rollos pedidos por rollo (sin medir), tendidos, con el ancho del trazo y separados.
    const [r, otro] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }, { codigo: null, pesoKg: '21' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo, otro.idRollo], actor: ACTOR, transaction: t }));
    await InsumoRollo.update({ anchoCm: (trazoCm + 1).toFixed(2) }, { where: { idRollo: [r.idRollo, otro.idRollo] } });
    await db.transaction(t => separarRollosParaCorte({ numeroCorte: orden.numeroCorte, codigos: [r.codigoRollo, otro.codigoRollo], actor: ACTOR, transaction: t }));

    assert.match(leerLargosRollos({ rollos: [{ codigo: r.codigoRollo, metros: '0' }] }).error, /largo de/);
    assert.match(leerLargosRollos({ rollos: [{ codigo: 'X', metros: '5' }] }).error, /no es válido/);
    const pasar = (rollos) => db.transaction(t => pasarACortarSeparados({ numeroCorte: orden.numeroCorte, rollos: leerLargosRollos({ rollos }).rollos, actor: ACTOR, transaction: t }));
    const metros = ((largoTrazo * 3 + 40) / 100).toFixed(2);

    await assert.rejects(() => pasar([{ codigo: r.codigoRollo, metros }]), /todavía está en reposo/, 'en reposo no se mide desde la orden');
    await InsumoRollo.update({ listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: r.idRollo } });
    await assert.rejects(() => pasar([{ codigo: r.codigoRollo }]), /Escribe el largo/);
    await assert.rejects(() => pasar([{ codigo: r.codigoRollo, metros: ((largoTrazo - 10) / 100).toFixed(2) }]), /ni una capa/);

    const { rollos, capas } = await pasar([{ codigo: r.codigoRollo, metros }]);
    assert.deepEqual([rollos, capas], [[{ codigo: r.codigoRollo, metros: Number(metros), capas: 3 }], 3]);
    assert.equal(capasQueCaben(largoTrazo * 3 + 40, largoTrazo), 3);
    const medido = await InsumoRollo.findByPk(r.idRollo);
    assert.equal(Number(medido.metrajeInicialCm), Math.round(Number(metros) * 100));
    // La orden tiene su tela (como si se eligiera en el panel) y el otro separado, en reposo, se soltó.
    const enOrden = await OrdenCorteRollo.findAll({ where: { idOrdenCorte: orden.idOrdenCorte }, raw: true });
    assert.deepEqual(enOrden.map(x => [x.idRollo, x.capas, Number(x.cmUsados)]), [[r.idRollo, 3, largoTrazo * 3]]);
    assert.equal((await InsumoRollo.findByPk(otro.idRollo)).idOrdenCorteSeparado, null);
    await assert.rejects(() => pasar([{ codigo: r.codigoRollo }]), /no está separado/, 'no se pasa dos veces');

    // El portal lo ve en su orden (no "Sin tela") y el rollo ya no se devuelve.
    const tablero = await tableroCorte();
    const corte = tablero.cortes.find(x => x.numero === orden.numeroCorte);
    assert.deepEqual([corte.sinTela, corte.capas, corte.rollos.map(x => x.codigo)], [false, 3, [r.codigoRollo]]);
    assert.equal(tablero.extendidos.flatMap(l => l.rollos).find(x => x.codigo === r.codigoRollo).enCorte, orden.numeroCorte);
    await assert.rejects(() => db.transaction(t => devolverRollosEnBodega({ lote: medido.lote, codigos: [r.codigoRollo], motivo: 'Manchado', actor: ACTOR, transaction: t })),
        new RegExp(`ya está en la orden de corte ${orden.numeroCorte}`));

    await db.transaction(t => cancelarCorte({ idOrdenCorte: orden.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
});

test('desde la tarjeta de un rollo listo: se escribe su largo y se asigna a un corte sin tela de su tela', async () => {
    // Decidido con el dueño el 2026-12-15: tocar un rollo listo pide su largo y el corte al que va.
    const a = await analizarTrazo(TRAZO);
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const { datos } = await validarCorte(respuestas({ sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } }), sinTela, usuario.idUsuario);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'asignar.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const largoTrazo = Number(orden.largoCm);
    const [r, angosto] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }, { codigo: null, pesoKg: '21' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo, angosto.idRollo], actor: ACTOR, transaction: t }));
    await InsumoRollo.update({ anchoCm: (Number(orden.anchoCm) + 1).toFixed(2) }, { where: { idRollo: r.idRollo } });
    await InsumoRollo.update({ anchoCm: (Number(orden.anchoCm) - 5).toFixed(2) }, { where: { idRollo: angosto.idRollo } });

    assert.match(leerAsignacionRollo({}).error, /largo o elige un corte/);
    assert.match(leerAsignacionRollo({ metros: '0' }).error, /largo en metros/);
    assert.match(leerAsignacionRollo({ corte: 'X-1' }).error, /no es válido/);
    const asignar = (codigo, body) => db.transaction(t => asignarRolloListo({ codigo, ...leerAsignacionRollo(body), actor: ACTOR, transaction: t }));
    const metros = ((largoTrazo * 2 + 30) / 100).toFixed(2);

    await assert.rejects(() => asignar(r.codigoRollo, { metros }), /todavía está en reposo/);
    await InsumoRollo.update({ listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: [r.idRollo, angosto.idRollo] } });

    // El tablero ya se lo ofrece (listo y de su tela); el angosto, no.
    const enTablero = async (c) => (await tableroCorte()).extendidos.flatMap(l => l.rollos).find(x => x.codigo === c);
    assert.ok((await enTablero(r.codigoRollo)).aptoPara.includes(orden.numeroCorte));
    assert.ok(!(await enTablero(angosto.codigoRollo)).aptoPara.includes(orden.numeroCorte));

    await assert.rejects(() => asignar(r.codigoRollo, { corte: orden.numeroCorte }), /Escribe el largo/);
    await assert.rejects(() => asignar(r.codigoRollo, { metros: ((largoTrazo - 10) / 100).toFixed(2), corte: orden.numeroCorte }), /ni una capa/);
    assert.equal((await InsumoRollo.findByPk(r.idRollo)).metrajeInicialCm, null, 'un error no deja el rollo medido');

    // Solo el largo: queda medido y libre.
    assert.deepEqual(await asignar(r.codigoRollo, { metros }), { codigo: r.codigoRollo, metros: Number(metros), corte: null, capas: null });
    assert.equal(Number((await InsumoRollo.findByPk(r.idRollo)).metrajeInicialCm), Math.round(Number(metros) * 100));
    await assert.rejects(() => asignar(r.codigoRollo, { metros }), /ya tiene su largo/);
    // Luego el corte: queda separado con sus capas y la orden lo pasa a cortar sin pedir largo.
    assert.deepEqual(await asignar(r.codigoRollo, { corte: orden.numeroCorte }), { codigo: r.codigoRollo, metros: Number(metros), corte: orden.numeroCorte, capas: 2 });
    assert.equal((await InsumoRollo.findByPk(r.idRollo)).idOrdenCorteSeparado, orden.idOrdenCorte);
    await assert.rejects(() => asignar(angosto.codigoRollo, { metros, corte: orden.numeroCorte }), /más angosto que el trazo/);
    const { capas } = await db.transaction(t => pasarACortarSeparados({ numeroCorte: orden.numeroCorte, rollos: [{ codigo: r.codigoRollo, cm: null }], actor: ACTOR, transaction: t }));
    assert.equal(capas, 2);
    await assert.rejects(() => asignar(r.codigoRollo, { corte: orden.numeroCorte }), /ya tiene sus rollos|ya está en/);

    // Con la orden ya con tela (2026-12-18): otro rollo listo se suma de una vez; uno en reposo no se le separa.
    const [extra, reposando] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '22' }, { codigo: null, pesoKg: '23' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [extra.idRollo, reposando.idRollo], actor: ACTOR, transaction: t }));
    await InsumoRollo.update({ anchoCm: (Number(orden.anchoCm) + 1).toFixed(2) }, { where: { idRollo: [extra.idRollo, reposando.idRollo] } });
    await InsumoRollo.update({ listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: extra.idRollo } });
    assert.ok((await enTablero(extra.codigoRollo)).aptoPara.includes(orden.numeroCorte), 'el listo se ofrece al corte que ya lleva rollos');
    assert.ok(!(await enTablero(reposando.codigoRollo)).aptoPara.includes(orden.numeroCorte), 'el que reposa no se separa para un corte con tela');
    const metrosExtra = ((largoTrazo * 3 + 20) / 100).toFixed(2);
    const hecho = await asignar(extra.codigoRollo, { metros: metrosExtra, corte: orden.numeroCorte });
    assert.deepEqual(hecho, { codigo: extra.codigoRollo, metros: Number(metrosExtra), corte: orden.numeroCorte, capas: 3, agregado: true });
    assert.equal(await OrdenCorteRollo.count({ where: { idOrdenCorte: orden.idOrdenCorte } }), 2, 'se suma al corte');
    assert.equal((await InsumoRollo.findByPk(extra.idRollo)).idOrdenCorteSeparado, null, 'se suma directo: no queda apartado');
    assert.match(mensajeAsignado(hecho), /Se sumó a CT-\d+ \(3 capas\)/);

    await db.transaction(t => cancelarCorte({ idOrdenCorte: orden.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
});

test('corregir el largo de un rollo medido: recalcula su capa y se cierra al confirmar el despiece', async () => {
    // Decidido con el dueño el 2026-12-18: mientras no se confirme el despiece del rollo ni se registre el corte.
    const a = await analizarTrazo(TRAZO);
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const { datos } = await validarCorte(respuestas({ sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } }), sinTela, usuario.idUsuario);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'largo.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const largoTrazo = Number(orden.largoCm);
    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction: t }));
    await InsumoRollo.update({ anchoCm: (Number(orden.anchoCm) + 1).toFixed(2), listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: r.idRollo } });
    const corregir = (body) => db.transaction(t => corregirLargoRollo({ codigo: r.codigoRollo, ...leerCorreccionLargo(body), actor: ACTOR, transaction: t }));
    const asignar = (body) => db.transaction(t => asignarRolloListo({ codigo: r.codigoRollo, ...leerAsignacionRollo(body), actor: ACTOR, transaction: t }));

    assert.match(leerCorreccionLargo({}).error, /largo en metros/);
    assert.match(leerCorreccionLargo({ metros: '10' }).error, /por qué/);
    await assert.rejects(() => corregir({ metros: '10', motivo: 'sin medir aún' }), /todavía no tiene largo/);

    const m1 = ((largoTrazo * 2 + 30) / 100).toFixed(2);
    await asignar({ metros: m1 });
    await assert.rejects(() => corregir({ metros: m1, motivo: 'el mismo largo' }), /ya mide/);

    // Corrige con la capa intacta: la capa, su costo por cm, el rollo y el libro quedan con el largo nuevo.
    const m2 = ((largoTrazo * 3 + 10) / 100).toFixed(2);
    const cm2 = Math.round(Number(m2) * 100);
    const hecho = await corregir({ metros: m2, motivo: 'Se midió mal' });
    assert.deepEqual([hecho.antes, hecho.ahora, hecho.corte], [Number(m1), Number(m2), null]);
    assert.match(mensajeLargoCorregido(hecho), /largo corregido a/);
    const rollo = await InsumoRollo.findByPk(r.idRollo);
    assert.equal(Number(rollo.metrajeInicialCm), cm2);
    assert.equal(Number(rollo.metrajeActualCm), cm2);
    const capa = await InsumoCapa.findByPk(rollo.idCapa);
    assert.equal(Number(capa.cantidadInicial), cm2);
    assert.equal(Number(capa.cantidadDisponible), cm2);
    assert.equal(Number(capa.costoUnitario), Number((100000 / cm2).toFixed(4)), 'el costo del rollo se reparte en el largo nuevo');
    const ajuste = await InsumoMovimiento.findOne({ where: { idCapa: capa.idCapa, tipo: 'ajuste_entrada' } });
    assert.equal(Number(ajuste.cantidad), cm2 - Math.round(Number(m1) * 100));
    assert.match(ajuste.motivo, /largo corregido de .* a .*Se midió mal/);
    assert.ok(await InsumoRolloEstado.findOne({ where: { idRollo: r.idRollo, accion: 'medido', motivo: { [Op.like]: 'Largo corregido%' } } }), 'queda en la bitácora del rollo');

    // Ya en la orden (por cortar): las capas que lleva tienen que seguir cabiendo.
    await asignar({ corte: orden.numeroCorte });
    await db.transaction(t => pasarACortarSeparados({ numeroCorte: orden.numeroCorte, rollos: [{ codigo: r.codigoRollo, cm: null }], actor: ACTOR, transaction: t }));
    await assert.rejects(() => corregir({ metros: ((largoTrazo * 2 + 10) / 100).toFixed(2), motivo: 'quedó corto' }), /solo caben 2 capas.*lleva 3/);
    const dentro = await corregir({ metros: ((largoTrazo * 3 + 50) / 100).toFixed(2), motivo: 'Se midió otra vez' });
    assert.deepEqual([dentro.corte, dentro.capas], [orden.numeroCorte, 3]);

    // Confirmado el despiece del rollo: ya no se corrige.
    const corte = (await tableroCorte()).cortes.find(c => c.numero === orden.numeroCorte);
    await db.transaction(t => registrarPiezasRollo({ numeroCorte: orden.numeroCorte, codigo: r.codigoRollo,
        ...leerPiezasRollo({ piezas: corte.piezas.map(p => ({ clave: p.clave, sacadas: p.porCapa * 3 })) }), actor: ACTOR, transaction: t }));
    await assert.rejects(() => corregir({ metros: m2, motivo: 'tarde' }), /ya se despiezó/);

    await db.transaction(t => cancelarCorte({ idOrdenCorte: orden.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
});

test('un rollo en una orden por cortar vuelve a listo o pasa a otro corte, hasta confirmar su despiece', async () => {
    // Decidido con el dueño el 2026-12-18.
    const a = await analizarTrazo(TRAZO);
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const nuevaOrden = async (nombre) => {
        const { datos } = await validarCorte(respuestas({ sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } }), sinTela, usuario.idUsuario);
        return (await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: nombre, analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir })).orden;
    };
    const A = await nuevaOrden('mover-a.dxf');
    const B = await nuevaOrden('mover-b.dxf');
    const largoTrazo = Number(A.largoCm);
    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction: t }));
    await InsumoRollo.update({ anchoCm: (Number(A.anchoCm) + 1).toFixed(2), listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: r.idRollo } });
    const metros = ((largoTrazo * 2 + 30) / 100).toFixed(2);
    const tx = (fn) => db.transaction(t => fn(t));
    const aCortar = (orden) => tx(t => pasarACortarSeparados({ numeroCorte: orden.numeroCorte, rollos: [{ codigo: r.codigoRollo, cm: null }], actor: ACTOR, transaction: t }));
    const asignar = (orden, body = {}) => tx(t => asignarRolloListo({ codigo: r.codigoRollo, ...leerAsignacionRollo({ ...body, corte: orden.numeroCorte }), actor: ACTOR, transaction: t }));
    const enCorte = (orden) => OrdenCorteRollo.count({ where: { idOrdenCorte: orden.idOrdenCorte, idRollo: r.idRollo } });
    const quitar = (orden) => tx(t => quitarRolloDeCorte({ numeroCorte: orden.numeroCorte, codigo: r.codigoRollo, actor: ACTOR, transaction: t }));
    const mover = (desde, hacia) => tx(t => moverRolloDeCorte({ desde: desde.numeroCorte, hacia: hacia.numeroCorte, codigo: r.codigoRollo, actor: ACTOR, transaction: t }));

    assert.match(leerMoverRollo({}).error, /Elige el corte/);
    assert.deepEqual(leerMoverRollo({ corte: 'CT-9' }), { numeroCorte: 'CT-9' });
    await asignar(A, { metros });
    await aCortar(A);
    assert.equal(await enCorte(A), 1);
    await assert.rejects(() => quitar(B), /no está en/);
    await assert.rejects(() => mover(A, A), /ya está en/);

    // A otro corte: sale de A y queda separado para B (sin tela), con sus capas.
    const movido = await mover(A, B);
    assert.deepEqual([movido.desde, movido.corte, movido.capas], [A.numeroCorte, B.numeroCorte, 2]);
    assert.match(mensajeMovido(movido), /pasó de CT-\d+ a CT-\d+ \(2 capas\)\. Pásalo a cortar/);
    assert.equal(await enCorte(A), 0);
    assert.equal((await InsumoRollo.findByPk(r.idRollo)).idOrdenCorteSeparado, B.idOrdenCorte);
    await aCortar(B);
    assert.equal(await enCorte(B), 1);

    // Si el otro corte no lo acepta, no se mueve nada.
    const angosto = await nuevaOrden('mover-c.dxf');
    await OrdenCorte.update({ anchoCm: (Number(A.anchoCm) + 50).toFixed(2) }, { where: { idOrdenCorte: angosto.idOrdenCorte } });
    await assert.rejects(() => mover(B, angosto), /más angosto/);
    assert.equal(await enCorte(B), 1, 'el rechazo deja el rollo donde estaba');

    // A listo para cortar: sale de la orden y el tablero se lo vuelve a ofrecer.
    const quitado = await quitar(B);
    assert.equal(quitado.capas, 2);
    assert.match(mensajeQuitado(quitado), /volvió a Listo para cortar/);
    assert.equal(await enCorte(B), 0);
    const delTablero = (await tableroCorte()).extendidos.flatMap(l => l.rollos).find(x => x.codigo === r.codigoRollo);
    assert.equal(delTablero.enCorte, null);
    assert.ok(delTablero.aptoPara.includes(A.numeroCorte) && delTablero.aptoPara.includes(B.numeroCorte));
    assert.match((await OrdenCorteEstado.findOne({ where: { idOrdenCorte: B.idOrdenCorte }, order: [['idRegistro', 'DESC']] })).motivo, /Se quitó R-\d+/);

    // Confirmado su despiece: ya no sale.
    await asignar(B);
    await aCortar(B);
    const corte = (await tableroCorte()).cortes.find(c => c.numero === B.numeroCorte);
    await tx(t => registrarPiezasRollo({ numeroCorte: B.numeroCorte, codigo: r.codigoRollo,
        ...leerPiezasRollo({ piezas: corte.piezas.map(p => ({ clave: p.clave, sacadas: p.porCapa * 2 })) }), actor: ACTOR, transaction: t }));
    await assert.rejects(() => quitar(B), /ya se despiezó/);
    await assert.rejects(() => mover(B, A), /ya se despiezó/);

    for (const o of [A, B, angosto]) await tx(t => cancelarCorte({ idOrdenCorte: o.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
});

test('el cortador anota las piezas que salieron de un rollo y por qué faltaron (solo constancia)', async () => {
    // Decidido con el dueño el 2026-12-15: por pieza del trazo, esperadas = capas × colocadas.
    const a = await analizarTrazo(TRAZO);
    const sinTela = { ...a, hayTela: false, rollos: [] };
    const { datos } = await validarCorte(respuestas({ sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' }, [AGATA]: { modo: 'despues', piezasSueltas: null } } }), sinTela, usuario.idUsuario);
    const { orden } = await crearOrdenCorte({ buffer: TRAZO, nombreArchivo: 'piezas.dxf', analisis: sinTela, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const [r] = await db.transaction(t => crearRollosSinMedir({
        detalle: { idMaterial: tela.idMaterial, idAtributoColor: negro.idAtributo, idDetalleOrdenCompra: null },
        rollos: [{ codigo: null, pesoKg: '20' }], costoRollo: dec(100000), ivaRollo: dec(0), actor: ACTOR, transaction: t
    }));
    await db.transaction(t => tenderRollos({ idMaterial: tela.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction: t }));
    await InsumoRollo.update({ anchoCm: (Number(orden.anchoCm) + 1).toFixed(2), listoDesde: new Date(Date.now() - HORA) }, { where: { idRollo: r.idRollo } });
    const metros = ((Number(orden.largoCm) * 2 + 30) / 100).toFixed(2);
    await db.transaction(t => asignarRolloListo({ codigo: r.codigoRollo, ...leerAsignacionRollo({ metros, corte: orden.numeroCorte }), actor: ACTOR, transaction: t }));
    await db.transaction(t => pasarACortarSeparados({ numeroCorte: orden.numeroCorte, rollos: [{ codigo: r.codigoRollo, cm: null }], actor: ACTOR, transaction: t }));

    // El tablero trae las piezas que se cortan (sin la referencia excluida) y nada anotado aún.
    const enTablero = async () => (await tableroCorte()).cortes.find(c => c.numero === orden.numeroCorte);
    const corte = await enTablero();
    assert.ok(corte.piezas.length > 0);
    assert.ok(corte.piezas.every(p => p.estilo !== SEUL), 'la excluida no se corta');
    assert.equal(corte.rollos[0].piezas, null);

    const todas = (cambio = {}) => ({ piezas: corte.piezas.map(p => ({ clave: p.clave, sacadas: cambio[p.clave] ?? p.porCapa * 2 })) });
    const registrar = (body) => db.transaction(t => registrarPiezasRollo({ numeroCorte: orden.numeroCorte, codigo: r.codigoRollo, ...leerPiezasRollo(body), actor: ACTOR, transaction: t }));
    assert.match(leerPiezasRollo({}).error, /cuántas piezas/);
    assert.match(leerPiezasRollo({ piezas: [{ clave: 'x', sacadas: -1 }] }).error, /enteros/);
    const p0 = corte.piezas[0];
    await assert.rejects(() => registrar({ piezas: corte.piezas.slice(1).map(p => ({ clave: p.clave, sacadas: 1 })) }), /Escribe cuántas piezas/);
    await assert.rejects(() => registrar(todas({ [p0.clave]: p0.porCapa * 2 + 1 })), /máximo/);
    await assert.rejects(() => registrar(todas({ [p0.clave]: p0.porCapa * 2 - 3 })), /por qué faltaron/);

    // Completas: sin motivo.
    assert.deepEqual((await registrar(todas())).faltantes, []);
    // Corrige: faltaron 3 de la primera, con motivo. Reemplaza lo anotado y deja dos constancias.
    const hecho = await registrar({ ...todas({ [p0.clave]: p0.porCapa * 2 - 3 }), motivo: 'Defecto en la tela' });
    assert.deepEqual(hecho.faltantes.map(f => [f.pieza, f.faltan]), [[p0.pieza, 3]]);
    const despues = (await enTablero()).rollos[0].piezas;
    assert.equal(despues.sacadas[p0.clave], p0.porCapa * 2 - 3);
    assert.equal(despues.motivo, 'Defecto en la tela');
    assert.equal(clavePieza(p0.estilo, p0.pieza, p0.talla).startsWith(p0.estilo), true);
    const constancias = await OrdenCorteEstado.count({ where: { idOrdenCorte: orden.idOrdenCorte, accion: 'piezas_registradas' } });
    assert.equal(constancias, 2);
    // Solo constancia: el corte sigue por cortar con sus mismas capas.
    assert.deepEqual([(await enTablero()).estado, (await enTablero()).capas], ['borrador', 2]);

    await db.transaction(t => cancelarCorte({ idOrdenCorte: orden.idOrdenCorte, motivo: 'prueba', actor: ACTOR, transaction: t }));
    await assert.rejects(() => registrar(todas()), /se canceló/);
});

// Optitex escribe la POLYLINE sin punto en su cabecera: el primer VERTEX es un vértice real y
// no se descarta (antes se perdía el primer vértice de cada pieza, 2026-12-19).
test('el primer vértice de una POLYLINE de Optitex cuenta', async () => {
    const { leerTrazo } = await import('../helpers/trazo.js');
    const pieza = (cabecera) => ['0', 'SECTION', '2', 'ENTITIES', '0', 'POLYLINE', '8', '1', ...cabecera, '66', '1', '70', '1',
        ...[[0, 0], [10, 0], [10, 10], [0, 10]].flatMap(([x, y]) => ['0', 'VERTEX', '8', '1', '10', String(x), '20', String(y)]),
        '0', 'SEQEND', '0', 'TEXT', '8', '1', '10', '5', '20', '5', '40', '1', '1', 'Style Name: REF X', '0', 'TEXT', '8', '1', '10', '5', '20', '4', '40', '1', '1', 'Piece Name: FRENTE', '0', 'ENDSEC', '0', 'EOF'].join('\n');
    assert.equal(leerTrazo(pieza([])).areaPiezasCm2, 100);
    // Con el 0,0 de la cabecera, ese sí se descarta.
    assert.equal(leerTrazo(pieza(['10', '0', '20', '0', '30', '0'])).areaPiezasCm2, 100);
});


// ── Prendas de varias telas (decidido con el dueño el 2026-12-19) ────────────────────────

test('prendas completas = la menor cuenta entre las telas; con una tela, todos los juegos', () => {
    assert.deepEqual(telasDeReceta([{ codigoMaterial: '2' }, { codigoMaterial: '1-1' }, { codigoMaterial: null }, { codigoMaterial: '2' }]), ['1.1', '2']);
    const juegos = new Map([
        ['1.1', new Map([['7|M', 120], ['7|S', 40], ['8|M', 30]])],
        ['2.1', new Map([['7|M', 290], ['7|S', 10]])]
    ]);
    // Color 8 solo se cortó en una tela: no da prendas todavía.
    assert.deepEqual([...completasPorTelas(juegos, ['1.1', '2.1'])], [['7|M', 120], ['7|S', 10]]);
    assert.deepEqual([...completasPorTelas(juegos, ['1.1'])], [['7|M', 410], ['7|S', 50], ['8|M', 30]]);
});

test('una prenda de dos telas: el segundo corte le suma su tela a la ficha; pasa lo completo y el resto queda en el banco', async () => {
    const tela2 = await Material.create({ codigoMaterial: '2', nombre: 'Polilicra', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    const rolloTela2 = await db.transaction(async (transaction) => {
        const capa = await registrarEntrada({ idMaterial: tela2.idMaterial, idAtributoColor: negro.idAtributo, cantidad: dec(2000), costoUnitario: 30, actor: ACTOR, transaction });
        const [r] = await crearRollos({ capa, metrajesCm: metrajesDesdeMetros(['20']), actor: ACTOR, transaction });
        await tenderRollos({ idMaterial: tela2.idMaterial, idsRollo: [r.idRollo], actor: ACTOR, transaction, ahora: new Date(Date.now() - 72 * HORA) });
        return r;
    });
    const fichaAgata = await FichaConfeccion.findOne({ include: [{ model: FichaConfeccionDxf, as: 'dxf', where: { estiloNombre: AGATA } }] });

    // El mismo trazo en la otra tela: AGATA no tiene piezas de Polilicra, se le suman.
    const trazo2 = Buffer.from(TRAZO.toString('utf8').replace(/Material:\s*1\b/g, 'Material: 2'), 'utf8');
    const a = await analizarTrazo(trazo2);
    assert.equal(a.tela.idMaterial, tela2.idMaterial);
    const { datos, error } = await validarCorte(respuestas({
        referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' } },
        rollos: [{ idRollo: rolloTela2.idRollo, capas: 1 }]
    }), a, usuario.idUsuario);
    assert.equal(error, undefined);
    const { orden } = await crearOrdenCorte({ buffer: trazo2, nombreArchivo: 'tanda 2.dxf', analisis: a, datos, idUsuario: usuario.idUsuario, actor: ACTOR, subir: sinSubir });
    const piezasAgata = await FichaConfeccionDxfPieza.findAll({ where: { idArchivoDxf: fichaAgata.idDxf }, raw: true });
    assert.deepEqual([...new Set(piezasAgata.map(p => p.codigoMaterial))].sort(), ['1', '2']);

    await db.transaction(t => registrarCorte({ idOrdenCorte: orden.idOrdenCorte, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }));

    // Sin confirmar sus telas no pasa a confección.
    assert.match((await vistaPreviaPase(fichaAgata.idFicha)).motivo, /Confirma primero las telas/);
    await db.transaction(t => confirmarTelasFicha({ idFicha: fichaAgata.idFicha, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }));
    assert.equal(await FichaConfeccionEstado.count({ where: { idFicha: fichaAgata.idFicha, accion: ['tela_sumada', 'telas_confirmadas'] } }), 2);

    // 1 prenda por capa. Mallatex se cortó en 3 capas negras (dos cortes) y 1 blanca; Polilicra
    // en 1 negra. Completas: 1 negra (la menor); el resto de Mallatex va al banco.
    const pase = await db.transaction(t => pasarAConfeccion({ idFicha: fichaAgata.idFicha, actor: ACTOR, idUsuario: usuario.idUsuario, transaction: t }));
    const cant = await OrdenProduccionCantidad.findAll({ where: { idOrdenProduccion: pase.orden.idOrdenProduccion }, raw: true });
    assert.deepEqual(cant.map(c => [c.idAtributoColor, c.cantidad]), [[negro.idAtributo, 1]]);
    assert.ok(pase.alBanco > 0);
    const [banco] = await db.query('SELECT COUNT(DISTINCT idAtributoColor) colores, SUM(cantidad) piezas FROM BANCO_PIEZAS WHERE idFicha = :f', { replacements: { f: fichaAgata.idFicha }, type: QueryTypes.SELECT });
    assert.equal(Number(banco.colores), 2);
    assert.equal(Number(banco.piezas), pase.alBanco);
    // Lo del banco se suma solo la próxima vez: hoy no alcanza para otra prenda (falta Polilicra).
    const otra = await vistaPreviaPase(fichaAgata.idFicha);
    assert.equal(otra.desdeBanco, true);
    assert.equal(otra.prendas, 0);
    // El libro del banco no se edita.
    await assert.rejects(() => db.query('UPDATE BANCO_PIEZAS_MOVIMIENTOS SET cantidad = 1'), /append-only/);

    // Con las telas confirmadas, un trazo de una tela que la ficha no lleva no le corresponde.
    const tela3 = await Material.create({ codigoMaterial: '3', nombre: 'Seda', tipo: 'materia_prima', unidadCompra: 'rollo', unidadConsumo: 'cm' });
    const trazo3 = Buffer.from(TRAZO.toString('utf8').replace(/Material:\s*1\b/g, 'Material: 3'), 'utf8');
    const a3 = await analizarTrazo(trazo3);
    assert.equal(a3.tela.idMaterial, tela3.idMaterial);
    const r3 = await validarCorte(respuestas({ sinTela: true, rollos: [], referencias: { [SEUL]: { modo: 'despues', faltanPiezas: true, piezasSueltas: 'excluir' } } }), a3, usuario.idUsuario);
    assert.match(r3.error, /no lleva Seda/);
});


test('armar el paso: la prenda se arma con la pieza que menos alcanza y lo del rollo más viejo va primero', () => {
    // Una blusa lleva dos piezas de Polilicra (A y B) y una de Mayatex (C).
    const receta = recetaPorPieza([
        { nombrePieza: 'A', talla: 'U', porPrenda: 1, codigoMaterial: '2.1' },
        { nombrePieza: 'B', talla: 'U', porPrenda: 1, codigoMaterial: '2.1' },
        { nombrePieza: 'C', talla: 'U', porPrenda: 1, codigoMaterial: '1.1' }
    ]);
    const f = (nombre, tela, cantidad, edad, idRollo) => ({ origen: 'corte', idRollo, idOrdenCorte: 'x', idMaterial: tela, tela, idColor: 7, nombre, talla: 'U', cantidad, edad });
    // 1.000 piezas de Polilicra (500 A en dos rollos + 500 B) y 250 de Mayatex → 250 blusas.
    const r = armarPase(receta, [f('A', '2.1', 300, 2, 'nuevo'), f('A', '2.1', 200, 1, 'viejo'), f('B', '2.1', 500, 1, 'viejo'), f('C', '1.1', 250, 1, 'm')]);
    assert.deepEqual(r.cantidades, [{ idColor: 7, talla: 'U', cantidad: 250 }]);
    // Las A del rollo viejo se usan enteras; sobran 250 A del nuevo y 250 B.
    assert.deepEqual(r.sobrantes.map(x => [x.nombre, x.idRollo, x.cantidad]), [['A', 'nuevo', 250], ['B', 'viejo', 250]]);
    // El espejo (@A) cuenta como la misma pieza.
    assert.deepEqual(recetaPorPieza([{ nombrePieza: 'MANGA', talla: 'U', porPrenda: 1 }, { nombrePieza: '@MANGA', talla: 'U', porPrenda: 1 }]),
        [{ nombre: 'MANGA', talla: 'U', tela: null, porPrenda: 2 }]);
    // Sin Mayatex no hay blusa: se dice qué falta.
    const sin = armarPase(receta, [f('A', '2.1', 10, 1, 'v'), f('B', '2.1', 10, 1, 'v')]);
    assert.deepEqual(sin.cantidades, []);
    assert.deepEqual(sin.faltan.map(x => x.nombre), ['C']);
});
