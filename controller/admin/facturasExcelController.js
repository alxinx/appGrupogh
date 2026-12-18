// Informe de facturación de una tienda en Excel (con la hoja de órdenes de fabricación).
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { XLS, estiloCabeceraXls, estiloFilaXls } from '../../helpers/estilosXls.js';
import { PuntosDeVenta, Empleados, FacturaClientes, DetallesFactura, DetallesPagosFactura, Clientes, ClientesTributario, ClientesUbicacion, Entidades } from '../../models/index.js';
import ExcelJS from 'exceljs';
import { tituloLista } from '../../helpers/textoLista.js';
import { METODOS_ELECTRONICOS } from '../../helpers/abonosCredito.js';
import { PORTAL_URL } from '../../config/marca.js';
import { FORMATO_PESOS, crearAyudasHoja } from '../../helpers/ayudasHojaExcel.js';

// ─────────────────────────────────────────────────────────────────────────────
// Hoja "OF" del informe de facturación.
//
// Las facturas que el punto de venta marcó, con los datos tributarios del cliente
// abiertos en columnas. Vive en su propia función y no dentro de `exportarFacturasTienda`
// porque esa función ya mide 250 líneas y esto es un documento aparte con su propia
// cabecera, sus propias columnas y su propio criterio.
//
// Comparte `crearAyudasHoja`, los tokens `XLS` y el formato de pesos con las otras dos
// hojas: el archivo tiene que leerse como un solo documento.
// ─────────────────────────────────────────────────────────────────────────────

// Cuántas facturas OF se traen por vuelta. Igual que el resto de los informes: se pide una
// tanda, se escribe al stream y se descarta (CLAUDE.md §11).
const TANDA_OF = 300;

const construirHojaOF = async (wb, { donde, tienda, fechaListado, fFechaLarga, enlaceFactura }) => {
    // Solo las marcadas. Se apoya en el índice (idPuntoDeVenta, OF, fechaEmision).
    const dondeOF = { ...donde, OF: true };

    const totalOF = await FacturaClientes.count({ where: dondeOF });

    const ws = wb.addWorksheet('OF', {
        properties: { tabColor: { argb: XLS.marca } },
        views: [{ state: 'frozen', ySplit: 7, xSplit: 2 }],   // congela cabecera y las dos primeras columnas
        pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    // El orden sigue el del bloque "adquiriente" de la factura electrónica: identificación,
    // condición tributaria, actividad, domicilio fiscal, contacto. Quien transcribe a la
    // plataforma de la DIAN lee de izquierda a derecha sin saltar.
    ws.columns = [
        { key: 'nro',        width: 15 },
        { key: 'razon',      width: 34 },
        { key: 'nombres',    width: 28 },
        { key: 'tipoPer',    width: 12 },
        { key: 'tipoDoc',    width: 11 },
        { key: 'doc',        width: 18 },
        { key: 'dv',         width: 5  },
        { key: 'docCompleto',width: 20 },
        { key: 'regimen',    width: 24 },
        { key: 'respFiscal', width: 22 },
        { key: 'granC',      width: 9  },
        { key: 'autorret',   width: 9  },
        { key: 'agenteRet',  width: 9  },
        { key: 'aduanero',   width: 9  },
        { key: 'ciiu',       width: 8  },
        { key: 'descCiiu',   width: 30 },
        { key: 'fechaRut',   width: 12 },
        { key: 'pais',       width: 7  },
        { key: 'codDepto',   width: 8  },
        { key: 'depto',      width: 18 },
        { key: 'codMun',     width: 8  },
        { key: 'municipio',  width: 18 },
        { key: 'direccion',  width: 30 },
        { key: 'postal',     width: 9  },
        { key: 'email',      width: 28 },
        { key: 'telefono',   width: 15 },
        { key: 'valor',      width: 16 }
    ];

    const ANCHO = ws.columns.length;
    const { banda, casillas } = crearAyudasHoja(ws, ANCHO);

    banda(`FACTURAS MARCADAS OF  ·  ${fFechaLarga(fechaListado)}  ·  ${totalOF === 1 ? '1 factura' : totalOF + ' facturas'}`, {
        font: { name: 'Calibri', size: 9, bold: true, color: { argb: XLS.blanco } },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.marca } },
        alignment: { vertical: 'middle', indent: 1 }
    }, 22);

    banda(tituloLista(tienda.nombreComercial), {
        font: { name: 'Calibri', size: 20, bold: true, color: { argb: XLS.tinta } },
        alignment: { vertical: 'middle', indent: 1 }
    }, 32);

    ws.addRow([]).commit();

    casillas([
        { etiqueta: 'RAZÓN SOCIAL',      valor: tituloLista(tienda.razonSocial || tienda.nombreComercial) },
        { etiqueta: 'FECHA DEL LISTADO', valor: fFechaLarga(fechaListado) },
        { etiqueta: 'FACTURAS OF',       valor: totalOF }
    ]);

    ws.addRow([]).commit();

    const cabecera = ws.addRow([
        'Nro Factura', 'Razón social', 'Nombres y apellidos', 'Persona',
        'Tipo doc.', 'NIT / Documento', 'DV', 'NIT completo',
        'Régimen', 'Resp. fiscal (DIAN)', 'Gran contr.', 'Autorret.', 'Ag. retención', 'Aduanero',
        'CIIU', 'Actividad económica', 'Fecha RUT',
        'País', 'Cód. dpto', 'Departamento', 'Cód. mun.', 'Municipio',
        'Dirección', 'Cód. postal', 'Email', 'Teléfono', 'Valor'
    ]);
    cabecera.height = 30;
    cabecera.eachCell((celda) => {
        celda.font = { name: 'Calibri', size: 9, bold: true, color: { argb: XLS.blanco } };
        celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.encabezado } };
        // Ajuste de línea: "Ag. retención" en una columna de 9 no entra en un renglón, y
        // recortado deja al lector adivinando cuál de las tres condiciones es.
        celda.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    });
    // Centradas: las cuatro condiciones, el DV y los códigos DANE. Son valores cortos y
    // centrados se barren de un vistazo; alineados a la izquierda quedan sueltos.
    [7, 11, 12, 13, 14, 18, 19, 21, 24, 27].forEach(i => {
        cabecera.getCell(i).alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    cabecera.commit();

    const primeraDeDatos = cabecera.number + 1;
    let escritas = 0, mayor = 0;

    // Sí / — en vez de VERDADERO/FALSO: son cuatro columnas angostas leídas de un vistazo,
    // y el guion deja ver de inmediato cuáles condiciones aplican sin leer palabra por
    // palabra.
    const marca = (v) => (v ? 'Sí' : '—');
    const REGIMEN = { '48': '48 — Responsable de IVA', '49': '49 — No responsable de IVA' };

    for (let pagina = 0; ; pagina++) {
        const tanda = await FacturaClientes.findAll({
            where: dondeOF,
            include: [{
                model: Clientes, as: 'cliente', required: false,
                attributes: ['tipo_persona', 'tipoDocumento', 'numero_doc', 'digito_verif',
                             'razon_social', 'primer_nombre', 'segundo_nombre',
                             'primer_apellido', 'segundo_apellido', 'email', 'telefono'],
                include: [
                    { model: ClientesTributario, as: 'tributario', required: false },
                    { model: ClientesUbicacion,  as: 'ubicaciones', required: false }
                ]
            },
            { model: DetallesFactura, as: 'detalles', attributes: ['total'], required: false }],
            order: [['numeroFactura', 'ASC'], ['idFacturaCliente', 'ASC']],
            limit: TANDA_OF,
            offset: pagina * TANDA_OF,
            distinct: true,
            subQuery: false
        });
        if (!tanda.length) break;

        for (const f of tanda) {
            const cli = f.cliente;
            // `hasMany`, así que llegan como arreglo aunque en la práctica sea uno solo.
            const trib = cli?.tributario?.[0]  || {};
            const ubi  = cli?.ubicaciones?.[0] || {};

            const total = f.detalles.reduce((s, d) => s + parseFloat(d.total || 0), 0);
            if (total > mayor) mayor = total;

            // Nombre completo aparte de la razón social: una persona natural no tiene razón
            // social y una jurídica no tiene nombres, así que mezclarlos en una columna
            // obliga a adivinar cuál de los dos se está leyendo.
            const nombresPersona = [cli?.primer_nombre, cli?.segundo_nombre,
                                    cli?.primer_apellido, cli?.segundo_apellido]
                                    .filter(Boolean).join(' ').trim();

            // El documento con su dígito, como se transcribe a la DIAN. Se arma acá para
            // que nadie tenga que concatenar dos columnas a mano.
            const docCompleto = cli?.numero_doc
                ? (cli.digito_verif ? `${cli.numero_doc}-${cli.digito_verif}` : cli.numero_doc)
                : '—';

            const fila = ws.addRow([
                enlaceFactura(f.idFacturaCliente, `${f.prefijo || ''}${f.numeroFactura}`),
                cli?.razon_social ? tituloLista(cli.razon_social) : '—',
                nombresPersona ? tituloLista(nombresPersona) : (f.idCliente === '0' ? 'Consumidor Final' : '—'),
                cli?.tipo_persona === 'J' ? 'Jurídica' : cli?.tipo_persona === 'N' ? 'Natural' : '—',
                cli?.tipoDocumento || '—',
                cli?.numero_doc     || '—',
                cli?.digito_verif   || '—',
                docCompleto,
                REGIMEN[trib.regimen_fiscal] || trib.regimen_fiscal || '—',
                // Los códigos tal como se declararon. Vacío significa que nadie los
                // declaró todavía — distinto de R-99-PN, que es declarar que no aplica
                // ninguna. Se dice con palabras para que quien transcribe no lo confunda.
                trib.responsabilidad_fiscal || 'Sin declarar',
                marca(trib.gran_contribuyente),
                marca(trib.autorretenedor),
                marca(trib.agente_retencion),
                marca(trib.obligado_aduanero),
                trib.ciiu             || '—',
                trib.descripcion_ciiu || '—',
                trib.fecha_rut ? new Date(`${trib.fecha_rut}T00:00:00`) : '—',
                ubi.pais || '—',
                // Códigos DANE: son los que pide la plataforma de facturación, no el
                // nombre. Van al lado del nombre para poder verificar que corresponden.
                ubi.idDepartamento || '—',
                ubi.nombreDepartamento ? tituloLista(ubi.nombreDepartamento) : '—',
                ubi.idMunicipio || '—',
                ubi.nombreMunicipio    ? tituloLista(ubi.nombreMunicipio)    : '—',
                ubi.direccion || '—',
                ubi.codigo_postal || '—',
                cli?.email    || '—',
                cli?.telefono || '—',
                total
            ]);

            estiloFilaXls(fila, escritas);

            fila.getCell('A').font = { name: 'Consolas', size: 9, bold: true, underline: true, color: { argb: XLS.marca } };
            // Razón social y nombre en negrita: son lo que identifica al adquiriente.
            ['B', 'C'].forEach(c => { fila.getCell(c).font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.tinta } }; });

            // Todo lo que se transcribe dígito por dígito va en monoespaciada: documentos,
            // códigos DANE, CIIU, postal y teléfono. Un 1 y un 7 mal leídos en una factura
            // electrónica la rechazan.
            ['E', 'F', 'G', 'O', 'R', 'S', 'U', 'X', 'Z'].forEach(c => {
                fila.getCell(c).font = { name: 'Consolas', size: 9, color: { argb: XLS.apagado } };
            });
            // El NIT con su dígito es el que se copia: va destacado sobre los dos que lo
            // componen, para que nadie arme la cadena a mano y se equivoque.
            fila.getCell('H').font = { name: 'Consolas', size: 10, bold: true, color: { argb: XLS.tinta } };
            fila.getCell('H').alignment = { vertical: 'middle', horizontal: 'center' };
            ['G', 'R', 'S', 'U', 'X'].forEach(c => { fila.getCell(c).alignment = { vertical: 'middle', horizontal: 'center' }; });
            fila.getCell('I').font = { name: 'Calibri', size: 9, color: { argb: XLS.apagado } };

            // Los códigos DIAN, en monoespaciada y destacados cuando existen: son lo que
            // se transcribe. "Sin declarar" se apaga, porque es la ausencia del dato.
            const cResp = fila.getCell('J');
            const declarados = cResp.value !== 'Sin declarar';
            cResp.font = declarados
                ? { name: 'Consolas', size: 9, bold: true, color: { argb: XLS.tinta } }
                : { name: 'Calibri', size: 9, italic: true, color: { argb: XLS.apagado } };

            // Las cuatro condiciones DIAN: la que aplica se ve, la que no se apaga. Es lo
            // que permite barrer la columna sin leerla.
            ['K', 'L', 'M', 'N'].forEach((c) => {
                const celda = fila.getCell(c);
                const activa = celda.value === 'Sí';
                celda.alignment = { vertical: 'middle', horizontal: 'center' };
                // El guion no se apaga hasta desaparecer: "no aplica" y "celda vacía" son
                // cosas distintas, y con el gris del borde no se distinguen.
                celda.font = activa
                    ? { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.ingresoTinta } }
                    : { name: 'Calibri', size: 10, color: { argb: XLS.apagado } };
                if (activa) celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.ingresoFondo } };
            });

            const cRut = fila.getCell('Q');
            if (cRut.value instanceof Date) cRut.numFmt = 'dd/mm/yyyy';
            cRut.alignment = { vertical: 'middle', horizontal: 'center' };

            // Actividad, dirección y correo: texto de apoyo, un punto más chico.
            ['P', 'T', 'V', 'W', 'Y'].forEach(c => { fila.getCell(c).font = { name: 'Calibri', size: 9, color: { argb: XLS.apagado } }; });

            const cValor = fila.getCell('AA');
            cValor.numFmt = FORMATO_PESOS;
            cValor.font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.ingresoTinta } };
            cValor.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

            fila.commit();
            escritas++;
        }

        if (tanda.length < TANDA_OF) break;
    }

    if (!escritas) {
        // La hoja existe igual aunque esté vacía: si desapareciera, quien la busca no
        // sabría si es que no hubo facturas OF o si el informe se generó mal.
        banda('Ninguna factura de esta fecha fue marcada como OF.', {
            font: { name: 'Calibri', size: 11, italic: true, color: { argb: XLS.apagado } },
            alignment: { vertical: 'middle', horizontal: 'center' }
        }, 28);
    } else {
        const ultima = primeraDeDatos + escritas - 1;
        ws.addConditionalFormatting({
            ref: `AA${primeraDeDatos}:AA${ultima}`,
            rules: [{
                type: 'dataBar', gradient: true, priority: 2,
                color: { argb: 'FF10B981' },
                cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: mayor || 1 }]
            }]
        });
        ws.autoFilter = { from: { row: cabecera.number, column: 1 }, to: { row: ultima, column: ANCHO } };
    }

    await ws.commit();
    return escritas;
};

// ─── INFORME DE FACTURACIÓN DE UNA TIENDA EN EXCEL ───────────────────────────
//
// Mismo documento que el informe de movimientos de caja: banner, casillas de
// identificación, franja de totales y tabla con barras de datos. Cambia lo que se lista.
//
// Los totales salen del MISMO conjunto de facturas que la tabla —las de esa tienda con
// `fechaEmision` igual a la fecha elegida—, no del cuadre de caja, que agrupa por
// `createdAt` y por estado. Si se mezclaran los dos criterios, el informe mostraría un
// total que no cuadra con las facturas que él mismo lista.

const TANDA_FACTURAS = 300;

// GET /admin/api/tiendas/:idPuntoDeVenta/facturas/export?fecha=YYYY-MM-DD
const exportarFacturasTienda = async (req, res) => {
    try {
        const { idPuntoDeVenta } = req.params;

        const tienda = await PuntosDeVenta.findByPk(idPuntoDeVenta, { raw: true });
        if (!tienda) return res.status(404).send('Tienda no encontrada.');

        const hoy = new Date();
        const fecha = req.query.fecha || `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(422).send('Fecha inválida.');

        const donde = { idPuntoDeVenta, fechaEmision: fecha };

        // Recaudo del día, en una sola consulta. El conjunto está acotado por tienda y por
        // día, así que se resuelve en memoria sin riesgo de crecer sin techo.
        const pagos = await DetallesPagosFactura.findAll({
            attributes: ['metodoPago', 'valor'],
            include: [
                { model: FacturaClientes, attributes: [], required: true, where: donde },
                { model: Entidades, as: 'entidad', attributes: ['nombreEntidad'], required: false }
            ],
            raw: true, nest: true
        });

        let sEfectivo = 0, sElectronicos = 0, sCredito = 0, sCreditoTienda = 0;
        const porEntidad = new Map();

        for (const p of pagos) {
            const valor = Math.round(parseFloat(p.valor) || 0);
            if (p.metodoPago === 'Efectivo') { sEfectivo += valor; continue; }
            // Crédito en Tienda no tiene entidad y no es plata recibida — no entra al
            // desglose "por entidad" (eso es recaudo real) ni a TOTAL RECAUDADO más abajo.
            if (p.metodoPago === 'Credito En Tienda') { sCreditoTienda += valor; continue; }

            // Sin entidad asociada se cae al método: un datáfono sin entidad configurada
            // igual tiene que aparecer en el desglose, no desaparecer del informe.
            const nombre = p.entidad?.nombreEntidad || p.metodoPago;
            porEntidad.set(nombre, (porEntidad.get(nombre) || 0) + valor);

            if (METODOS_ELECTRONICOS.includes(p.metodoPago)) sElectronicos += valor;
            else if (p.metodoPago === 'Entidad Crediticia') sCredito += valor;
        }

        const entidades = [...porEntidad.entries()].sort((a, b) => b[1] - a[1]);
        const totalFacturas = await FacturaClientes.count({ where: donde });

        const fFechaLarga = (d) => d.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' });
        const fechaListado = new Date(`${fecha}T00:00:00`);

        const limpio = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
            .replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '');

        // El número de factura enlaza a su tirilla. Tiene que ser absoluta: el .xlsx viaja
        // por correo y se abre en equipos que no saben de dónde salió, así que una ruta
        // relativa no lleva a ninguna parte.
        const urlPDF   = (id) => `${PORTAL_URL}/admin/api/factura/${id}/tirilla`;

        // ── Por qué una fórmula y no un hipervínculo de verdad ────────────────
        //
        // Un hipervínculo real obliga a ExcelJS a escribir un elemento <hyperlinks> en la
        // hoja y una relación por celda. Y su escritor en streaming lo emite ANTES de
        // <conditionalFormatting>, cuando el esquema de SpreadsheetML exige el orden
        // contrario. Excel valida ese orden y rechaza el archivo con "Encontramos un
        // problema con el contenido"; Vista Previa de macOS es más permisiva y lo abre
        // igual, así que el archivo parece sano hasta que alguien lo abre de verdad.
        //
        // `HYPERLINK()` es una fórmula: se resuelve dentro de la celda, no necesita
        // relación y no genera el elemento que rompe el orden. El enlace se comporta igual
        // al hacer clic.
        //
        // Las comillas del rótulo se duplican, que es como se escapan dentro de una cadena
        // de fórmula. Un prefijo de factura con comillas rompería el archivo entero.
        const enlaceFactura = (id, rotulo) => ({
            formula: `HYPERLINK("${urlPDF(id)}","${String(rotulo).replace(/"/g, '""')}")`
        });

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="facturacion-${limpio(tienda.nombreComercial)}-${fecha}.xlsx"`);

        // Mismo blindaje que en exportarMovimientosCuenta, por el mismo motivo: ExcelJS
        // envuelve la respuesta en un archiver que sigue empujando bytes de forma
        // asíncrona. Si algo falla a mitad y el catch corta la respuesta, ese archiver
        // escribe sobre un stream cerrado; ese write emite un 'error' en `res`, y un
        // 'error' sin oyente TUMBA EL PROCESO. Un informe que no se pudo armar no puede
        // llevarse puesto el servidor.
        res.on('error', (err) => console.error('exportarFacturasTienda: stream cortado ·', err.code || err.message));

        // Y si el destino deja de aceptar bytes, `wb.commit()` no resuelve nunca y el
        // handler queda colgado. Esta promesa RESUELVE —no rechaza— para que el `await`
        // del final siempre termine: una promesa rechazada que todavía nadie escucha
        // tumbaría el proceso igual que el 'error' que vinimos a evitar.
        const streamRoto = new Promise((resolver) => res.once('error', () => resolver('roto')));

        const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
        wb.creator = 'Grupo GH';
        wb.created = hoy;

        // Cuánto mide el bloque de cabecera se sabe ANTES de crear la hoja porque el
        // desglose por entidad ya está calculado. Eso permite congelar exactamente hasta
        // la fila de títulos en vez de dejarla escapar al hacer scroll.
        const ALTO_BASE = 9;                                    // banner, nombre, dos franjas y separadores
        const altoEntidades = entidades.length ? entidades.length + 3 : 0;   // rótulo + títulos + filas + separador
        const filaTitulos = ALTO_BASE + altoEntidades + 1;

        const ws = wb.addWorksheet('Facturación', {
            views: [{ state: 'frozen', ySplit: filaTitulos }],
            pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
        });

        ws.columns = [
            { key: 'nro',      width: 16 },
            { key: 'cliente',  width: 32 },
            { key: 'doc',      width: 18 },
            { key: 'fecha',    width: 12 },
            { key: 'hora',     width: 11 },
            { key: 'valor',    width: 17 },
            { key: 'metodo',   width: 24 },
            { key: 'items',    width: 9 },
            { key: 'vendedor', width: 26 }
        ];

        const { banda, casillas } = crearAyudasHoja(ws, 9);

        // ── Banner y tienda ──────────────────────────────────────────────────
        banda(`INFORME DE FACTURACIÓN  ·  ${fFechaLarga(fechaListado)}  ·  ${totalFacturas === 1 ? '1 factura' : totalFacturas + ' facturas'}`, {
            font: { name: 'Calibri', size: 9, bold: true, color: { argb: XLS.blanco } },
            fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.tinta } },
            alignment: { vertical: 'middle', indent: 1 }
        }, 22);

        banda(tituloLista(tienda.nombreComercial), {
            font: { name: 'Calibri', size: 20, bold: true, color: { argb: XLS.tinta } },
            alignment: { vertical: 'middle', indent: 1 }
        }, 32);

        ws.addRow([]).commit();

        // El nombre comercial ya está en 20pt arriba, así que acá van los datos que
        // identifican la tienda sin repetirlo, y las dos fechas: la del listado (qué se
        // está mirando) y la de generación (cuándo se sacó el archivo). No se repite el
        // total: ése es el cierre de la franja de abajo.
        casillas([
            { etiqueta: 'RAZÓN SOCIAL',      valor: tituloLista(tienda.razonSocial || tienda.nombreComercial) },
            { etiqueta: 'DIRECCIÓN',         valor: tienda.direccionPrincipal || '—',
              color: tienda.direccionPrincipal ? XLS.tinta : XLS.apagado },
            { etiqueta: 'FECHA DEL LISTADO', valor: fFechaLarga(fechaListado) },
            { etiqueta: 'GENERADO',          valor: `${fFechaLarga(hoy)}, ${hoy.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}` }
        ]);

        ws.addRow([]).commit();

        // ── Cómo se recibió la plata ─────────────────────────────────────────
        // El crédito va aunque no se haya pedido: sin él las tres casillas no suman el
        // total y quien lee el informe no puede cuadrarlo.
        casillas([
            { etiqueta: 'VENTAS EFECTIVO',    valor: sEfectivo,     formato: FORMATO_PESOS, color: XLS.ingresoTinta },
            { etiqueta: 'MEDIOS ELECTRÓNICOS', valor: sElectronicos, formato: FORMATO_PESOS, color: 'FF1D4ED8' },
            { etiqueta: 'CRÉDITO',            valor: sCredito,      formato: FORMATO_PESOS, color: XLS.apagado },
            { etiqueta: 'TOTAL RECAUDADO',    valor: sEfectivo + sElectronicos + sCredito, formato: FORMATO_PESOS },
            // Aparte del total recaudado a propósito: acá no entró plata, es la tienda
            // financiando al cliente — ver models/DetallesPagosFactura.js.
            { etiqueta: 'CRÉDITO EN TIENDA (no recaudado)', valor: sCreditoTienda, formato: FORMATO_PESOS, color: XLS.apagado }
        ]);

        // ── Desglose por entidad ─────────────────────────────────────────────
        if (entidades.length) {
            ws.addRow([]).commit();
            banda('RECAUDO POR ENTIDAD', {
                font: { name: 'Calibri', size: 8, bold: true, color: { argb: XLS.marca } },
                alignment: { vertical: 'middle' }
            }, 16);

            const enc = ws.addRow(['Entidad', '', 'Recaudado']);
            ws.mergeCells(enc.number, 1, enc.number, 2);
            [1, 3].forEach(i => {
                const c = enc.getCell(i);
                c.font = { name: 'Calibri', size: 9, bold: true, color: { argb: XLS.blanco } };
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.encabezado } };
                c.alignment = { vertical: 'middle', horizontal: i === 3 ? 'right' : 'left', indent: 1 };
            });
            enc.height = 18;
            enc.commit();

            entidades.forEach(([nombre, valor], i) => {
                const fila = ws.addRow([tituloLista(nombre), '', valor]);
                ws.mergeCells(fila.number, 1, fila.number, 2);
                [1, 2, 3].forEach(j => {
                    const c = fila.getCell(j);
                    c.font = { name: 'Calibri', size: 10, color: { argb: XLS.tinta } };
                    c.border = { bottom: { style: 'thin', color: { argb: XLS.borde } } };
                    if (i % 2 === 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.zebra } };
                });
                fila.getCell(1).alignment = { vertical: 'middle', indent: 1 };
                const cv = fila.getCell(3);
                cv.numFmt = FORMATO_PESOS;
                cv.font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.tinta } };
                cv.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
                fila.height = 17;
                fila.commit();
            });
        }

        ws.addRow([]).commit();

        // ── Tabla de facturas ────────────────────────────────────────────────
        const cabecera = ws.addRow(['Nro Factura', 'Cliente', 'Documento', 'Fecha', 'Hora', 'Valor', 'Método de pago', 'Ítems', 'Vendedor']);
        estiloCabeceraXls(cabecera, ['F', 'H']);
        cabecera.commit();

        const primeraDeDatos = cabecera.number + 1;
        let escritas = 0, mayor = 0;

        // De a tandas, ordenadas por número de factura. El desempate por id hace el orden
        // total: sin él dos facturas del mismo número (prefijos distintos) podrían salir
        // en distinto orden en cada tanda y repetirse o saltarse entre páginas.
        for (let pagina = 0; ; pagina++) {
            const tanda = await FacturaClientes.findAll({
                where: donde,
                include: [
                    { model: Clientes, as: 'cliente', attributes: ['razon_social', 'primer_nombre', 'primer_apellido', 'tipoDocumento', 'numero_doc'], required: false },
                    { model: Empleados, as: 'vendedor', attributes: ['PrimerNombre', 'PrimerApellido'], required: false },
                    { model: DetallesFactura, as: 'detalles', attributes: ['cantidad', 'total'], required: false },
                    { model: DetallesPagosFactura, as: 'pagos', attributes: ['metodoPago'], required: false }
                ],
                order: [['numeroFactura', 'ASC'], ['idFacturaCliente', 'ASC']],
                limit: TANDA_FACTURAS,
                offset: pagina * TANDA_FACTURAS,
                distinct: true,
                subQuery: false
            });
            if (!tanda.length) break;

            for (const f of tanda) {
                const total    = f.detalles.reduce((s, d) => s + parseFloat(d.total || 0), 0);
                const items    = f.detalles.reduce((s, d) => s + parseInt(d.cantidad || 0), 0);
                const metodos  = [...new Set(f.pagos.map(p => p.metodoPago))].join(', ');
                const cli      = f.cliente;
                const cliente  = f.idCliente === '0'
                    ? 'Consumidor Final'
                    : (cli?.razon_social || `${cli?.primer_nombre || ''} ${cli?.primer_apellido || ''}`.trim() || 'N/A');
                const doc      = cli ? `${cli.tipoDocumento || ''} ${cli.numero_doc || ''}`.trim() : '';

                if (total > mayor) mayor = total;

                const nro = `${f.prefijo || ''}${f.numeroFactura}`;

                const fila = ws.addRow([
                    enlaceFactura(f.idFacturaCliente, nro),
                    tituloLista(cliente),
                    doc,
                    fechaListado,
                    f.horaEmision || '',
                    total,
                    metodos,
                    items,
                    f.vendedor ? tituloLista(`${f.vendedor.PrimerNombre} ${f.vendedor.PrimerApellido}`) : ''
                ]);

                estiloFilaXls(fila, escritas);

                // Subrayado y color de marca: sin eso Excel pinta el enlace de azul con su
                // propio estilo y el informe deja de verse como los demás.
                fila.getCell('A').font = { name: 'Consolas', size: 9, bold: true, underline: true, color: { argb: XLS.marca } };
                fila.getCell('B').font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.tinta } };
                fila.getCell('C').font = { name: 'Consolas', size: 9, color: { argb: XLS.apagado } };
                fila.getCell('D').numFmt = 'dd/mm/yyyy';

                const cValor = fila.getCell('F');
                cValor.numFmt = FORMATO_PESOS;
                cValor.font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.ingresoTinta } };
                cValor.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

                fila.getCell('G').font = { name: 'Calibri', size: 9, color: { argb: XLS.apagado } };
                fila.getCell('H').alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
                fila.getCell('I').font = { name: 'Calibri', size: 10, color: { argb: XLS.apagado } };

                fila.commit();
                escritas++;
            }

            if (tanda.length < TANDA_FACTURAS) break;
        }

        if (!escritas) {
            banda('No hay facturas emitidas en esta fecha.', {
                font: { name: 'Calibri', size: 11, italic: true, color: { argb: XLS.apagado } },
                alignment: { vertical: 'middle', horizontal: 'center' }
            }, 28);
        } else {
            const ultima = primeraDeDatos + escritas - 1;
            ws.addConditionalFormatting({
                ref: `F${primeraDeDatos}:F${ultima}`,
                rules: [{
                    type: 'dataBar', gradient: true, priority: 2,
                    color: { argb: 'FF10B981' },
                    cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: mayor || 1 }]
                }]
            });
            ws.autoFilter = { from: { row: cabecera.number, column: 1 }, to: { row: ultima, column: 9 } };
        }

        ws.commit();

        // ══ HOJA "OF" ════════════════════════════════════════════════════════
        //
        // Las facturas que el punto de venta marcó como OF, con los datos tributarios del
        // cliente abiertos en columnas. Esta hoja es la que se entrega a quien la pide,
        // así que lleva el dato completo —régimen, condiciones DIAN, CIIU, RUT,
        // ubicación— y no el resumen de una línea que alcanza para el listado general.
        //
        // Va en hoja aparte y no como filas marcadas de la primera por una razón práctica:
        // son diecisiete columnas contra nueve. Mezcladas, la tabla del listado quedaría
        // vacía en dos tercios de su ancho para todas las facturas que no son OF.
        //
        // Se escribe DESPUÉS de confirmar la primera hoja: con el escritor en streaming
        // una hoja confirmada ya no admite filas, así que el orden es el orden final.
        await construirHojaOF(wb, { donde, tienda, fechaListado, fFechaLarga, enlaceFactura });

        // Cierra el ZIP y termina la respuesta, o corta si el destino dejó de escuchar.
        const desenlace = await Promise.race([wb.commit().then(() => 'listo'), streamRoto]);
        if (desenlace === 'roto') { res.destroy(); return; }
    } catch (e) {
        console.error('exportarFacturasTienda:', e);
        // Si el archivo ya empezó a bajar no se puede mandar un 500: los encabezados
        // salieron hace rato. Se corta la descarga, que el navegador reporta como archivo
        // incompleto, y el motivo queda en el log.
        if (res.headersSent || res.writableEnded) { res.destroy(); return; }
        return res.status(500).send('No se pudo generar el archivo.');
    }
};

export {
    exportarFacturasTienda
};
