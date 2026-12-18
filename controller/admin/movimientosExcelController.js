// Informe en Excel de los movimientos de una caja o banco.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import { XLS, estiloCabeceraXls, estiloFilaXls } from '../../helpers/estilosXls.js';
import { Empleados, CajasYBancos, MovimientosCajasBancos } from '../../models/index.js';
import { Op, fn, col, literal } from 'sequelize';
import ExcelJS from 'exceljs';
import { tituloLista } from '../../helpers/textoLista.js';
import { INCLUDE_PUC, etiquetaPuc } from '../../helpers/pucEgresos.js';
import { SUMA_CON_SIGNO, despuesDe, filtrosLibro } from '../../helpers/libroCuenta.js';
import { FORMATO_PESOS, TANDA_EXPORT, crearAyudasHoja } from '../../helpers/ayudasHojaExcel.js';

const ETIQUETA_TIPO_CUENTA = { caja: 'Caja', banco: 'Banco', billetera: 'Billetera' };

// GET /admin/bankentities/cajas/:idCajaBanco/movimientos/export
//
// Devuelve un .xlsx real (OOXML) escrito en streaming con ExcelJS. Antes se emitía
// SpreadsheetML 2003 con extensión .xls: Excel abría el archivo pero avisaba en cada
// apertura que el formato no coincidía con la extensión, y ese formato no admite barras
// de datos ni formato condicional.
const exportarMovimientosCuenta = async (req, res) => {
    try {
        const cuenta = await CajasYBancos.findByPk(req.params.idCajaBanco, { raw: true });
        if (!cuenta) return res.status(404).send('Cuenta no encontrada.');

        const { desde, hasta, tipo } = req.query;
        const where = filtrosLibro(cuenta.idCajaBanco, { desde, hasta, tipo });

        // Los totales y la escala de las barras salen de consultas agregadas, no de
        // recorrer las filas en Node: hay que conocerlos ANTES de escribir la cabecera,
        // que va arriba de todo en el archivo.
        const [resumenFiltro] = await MovimientosCajasBancos.findAll({
            where,
            attributes: [
                [fn('COUNT', col('idMovimiento')), 'cantidad'],
                [literal("COALESCE(SUM(CASE WHEN tipo = 'ingreso' THEN valor ELSE 0 END), 0)"), 'ingresos'],
                [literal("COALESCE(SUM(CASE WHEN tipo = 'egreso'  THEN valor ELSE 0 END), 0)"), 'egresos'],
                [fn('MAX', col('valor')), 'mayor']
            ],
            raw: true
        });

        const cantidad = parseInt(resumenFiltro?.cantidad) || 0;
        const ingresos = parseFloat(resumenFiltro?.ingresos) || 0;
        const egresos  = parseFloat(resumenFiltro?.egresos) || 0;
        const mayor    = parseFloat(resumenFiltro?.mayor) || 0;

        // Saldo con el que arranca el periodo: todo lo que pasó ANTES del rango pedido.
        // Sin esto la columna Saldo empieza en cero y un informe de agosto muestra saldos
        // que no son los de la cuenta, sino los acumulados del propio archivo.
        let saldo = 0;
        if (desde) {
            const [previo] = await MovimientosCajasBancos.findAll({
                where: { idCajaBanco: cuenta.idCajaBanco, fecha: { [Op.lt]: new Date(`${desde}T00:00:00`) } },
                attributes: [[SUMA_CON_SIGNO, 'saldo']],
                raw: true
            });
            saldo = parseFloat(previo?.saldo) || 0;
        }
        const saldoInicial = saldo;

        const ahora = new Date();
        const fFecha = (d) => d.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' });
        const fHora  = (d) => d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });

        const nombreArchivo = `movimientos-${cuenta.nombreCajaBanco.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '')}-${ahora.toISOString().slice(0, 10)}.xlsx`;

        // Qué abarca el archivo, en palabras. El banner lo usa para que dos exportaciones
        // de la misma cuenta con rangos distintos no sean indistinguibles una vez
        // descargadas. Se arma con los mismos filtros que la consulta, así no puede
        // describir un recorte distinto del que trae adentro.
        const dia = (iso) => fFecha(new Date(`${iso}T00:00:00`));
        const rango =
            desde && hasta ? `${dia(desde)} al ${dia(hasta)}`
            : desde        ? `Desde el ${dia(desde)}`
            : hasta        ? `Hasta el ${dia(hasta)}`
            : 'Todo el historial';
        const soloTipo = tipo === 'ingreso' ? '  ·  Solo ingresos'
                       : tipo === 'egreso'  ? '  ·  Solo egresos'
                       : '';
        const periodo = `${rango}${soloTipo}`;

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);

        // Blindaje del stream. ExcelJS envuelve la respuesta en un archiver que sigue
        // empujando datos de forma asíncrona; si algo falla a mitad de la generación y el
        // catch corta la respuesta, ese archiver escribe sobre un stream ya cerrado. Ese
        // write emite un 'error' en `res`, y un 'error' sin oyente en un EventEmitter
        // TUMBA EL PROCESO: un informe que no se pudo armar se llevaba puesto el servidor
        // entero. Con este oyente el fallo queda en el log y la petición muere sola.
        res.on('error', (err) => console.error('exportarMovimientosCuenta: stream cortado ·', err.code || err.message));

        // Además, si el stream se rompe, `wb.commit()` no resuelve NUNCA: el archiver se
        // queda esperando un destino que ya no acepta bytes y el handler nunca termina.
        // Esta promesa hace que el `await` del final siempre termine.
        //
        // RESUELVE, no rechaza. Una versión anterior la hacía rechazar y era peor que el
        // problema: el stream se corta mucho antes de que alguien espere esta promesa, y
        // una promesa rechazada que nadie está escuchando todavía tumba el proceso igual
        // que el 'error' sin oyente que vinimos a arreglar.
        const streamRoto = new Promise((resolver) => res.once('error', () => resolver('roto')));

        // El workbook escribe directo sobre la respuesta: el archivo nunca existe completo
        // ni en memoria ni en disco.
        const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
        wb.creator = 'Grupo GH';
        wb.created = ahora;

        const ws = wb.addWorksheet('Movimientos', {
            // Se congela hasta la fila 10 inclusive, que es donde cae el encabezado de la
            // tabla: la cabecera del informe y los títulos de columna quedan fijos al
            // desplazarse. El bloque superior mide siempre lo mismo, con o sin la
            // advertencia de filtro, porque esa banda ocupa la fila que si no va vacía.
            views: [{ state: 'frozen', ySplit: 10 }],
            pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
        });

        // Las celdas de cada fila se nombran por `key` y no por letra: agregar una
        // columna (como la de la cuenta PUC) corría todas las letras de la derecha, y
        // cualquier 'F' que se escapara pintaba el formato de pesos en la columna ajena.
        ws.columns = [
            { key: 'fecha',       width: 13 },
            { key: 'hora',        width: 10 },
            { key: 'tipo',        width: 12 },
            { key: 'descripcion', width: 40 },
            { key: 'puc',         width: 34 },
            { key: 'referencia',  width: 18 },
            { key: 'valor',       width: 17 },
            { key: 'saldo',       width: 17 },
            { key: 'usuario',     width: 24 }
        ];
        const COLUMNAS = ws.columns.length;
        const letra = (key) => ws.getColumn(key).letter;

        const { banda, casillas } = crearAyudasHoja(ws, COLUMNAS);

        // ── 1. Banner y nombre de la cuenta ──────────────────────────────────
        // El banner dice qué abarca el archivo: sin eso, dos exportaciones de la misma
        // cuenta con rangos distintos son indistinguibles una vez descargadas.
        banda(`INFORME DE MOVIMIENTOS  ·  ${periodo}  ·  ${cantidad === 1 ? '1 registro' : cantidad + ' registros'}`, {
            font: { name: 'Calibri', size: 9, bold: true, color: { argb: XLS.blanco } },
            fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: XLS.tinta } },
            alignment: { vertical: 'middle', indent: 1 }
        }, 22);

        banda(tituloLista(cuenta.nombreCajaBanco), {
            font: { name: 'Calibri', size: 20, bold: true, color: { argb: XLS.tinta } },
            alignment: { vertical: 'middle', indent: 1 }
        }, 32);

        ws.addRow([]).commit();

        // ── 2. Identificación de la cuenta y del informe ─────────────────────
        casillas([
            { etiqueta: 'CUENTA',              valor: tituloLista(cuenta.nombreCajaBanco) },
            { etiqueta: 'NÚMERO O REFERENCIA', valor: cuenta.referencia || 'Sin referencia',
              color: cuenta.referencia ? XLS.tinta : XLS.apagado },
            { etiqueta: 'TIPO',                valor: ETIQUETA_TIPO_CUENTA[cuenta.tipo] || tituloLista(cuenta.tipo) },
            { etiqueta: 'GENERADO',            valor: `${fFecha(ahora)}, ${fHora(ahora)}` }
        ]);

        ws.addRow([]).commit();

        // ── 3. Cuadre del periodo ────────────────────────────────────────────
        // Las cuatro casillas cierran entre sí: inicial + ingresos − egresos = final.
        // Por eso el saldo inicial va explícito; sin él, quien lee un informe de agosto no
        // puede reconciliar los totales contra el saldo final y parece que la cuenta no da.
        const saldoFinal = saldoInicial + ingresos - egresos;
        casillas([
            { etiqueta: 'SALDO INICIAL', valor: saldoInicial, formato: FORMATO_PESOS,
              color: saldoInicial < 0 ? XLS.negativo : XLS.apagado },
            { etiqueta: 'INGRESOS',      valor: ingresos, formato: FORMATO_PESOS, color: XLS.ingresoTinta },
            { etiqueta: 'EGRESOS',       valor: egresos,  formato: FORMATO_PESOS, color: XLS.egresoTinta },
            { etiqueta: 'SALDO FINAL',   valor: saldoFinal, formato: FORMATO_PESOS,
              color: saldoFinal < 0 ? XLS.negativo : XLS.tinta }
        ]);

        // Un filtro por tipo deja la columna Saldo sin sentido contable: no se puede llevar
        // el saldo de una cuenta mirando solo la mitad de sus movimientos. Se dice, no se
        // esconde.
        if (tipo === 'ingreso' || tipo === 'egreso') {
            banda(`Filtrado solo por ${tipo}s: la columna Saldo acumula únicamente los movimientos listados y no refleja el saldo real de la cuenta.`, {
                font: { name: 'Calibri', size: 9, italic: true, color: { argb: XLS.negativo } },
                alignment: { vertical: 'middle', indent: 1 }
            }, 18);
        } else {
            ws.addRow([]).commit();
        }

        // ── 4. Encabezado de la tabla ────────────────────────────────────────
        const cabecera = ws.addRow(['Fecha', 'Hora', 'Tipo', 'Descripción', 'Cuenta PUC', 'Referencia', 'Valor', 'Saldo', 'Registrado por']);
        estiloCabeceraXls(cabecera, ['valor', 'saldo']);
        cabecera.commit();

        const filaPrimeraDeDatos = cabecera.number + 1;

        // ── 5. Movimientos, de a tandas ──────────────────────────────────────
        // De más viejo a más nuevo, para que el saldo se acumule hacia abajo. Mismo
        // desempate por id que el listado en pantalla: sin él, dos movimientos de la misma
        // fecha podrían salir en distinto orden en cada consulta y el saldo no cuadraría.
        let cursor = null;
        let escritas = 0;

        for (;;) {
            const tanda = await MovimientosCajasBancos.findAll({
                where: cursor ? { ...where, ...despuesDe(cursor) } : where,
                include: [{ model: Empleados, as: 'empleado', attributes: ['PrimerNombre', 'PrimerApellido'], required: false }, INCLUDE_PUC],
                order: [['fecha', 'ASC'], ['idMovimiento', 'ASC']],
                limit: TANDA_EXPORT
            });
            if (!tanda.length) break;

            for (const m of tanda) {
                const valor = parseFloat(m.valor) || 0;
                const esIngreso = m.tipo === 'ingreso';
                saldo += esIngreso ? valor : -valor;

                const f = new Date(m.fecha);
                const fila = ws.addRow([
                    f,
                    f,
                    esIngreso ? 'Ingreso' : 'Egreso',
                    tituloLista(m.descripcion || ''),
                    // Solo los egresos clasificados la tienen; un ingreso no lleva cuenta PUC.
                    etiquetaPuc(m.pucEgreso) || '',
                    m.referencia || '',
                    // El signo lo lleva el valor para que la barra de datos salga hacia la
                    // derecha en los ingresos y hacia la izquierda en los egresos.
                    esIngreso ? valor : -valor,
                    saldo,
                    m.empleado ? tituloLista(`${m.empleado.PrimerNombre} ${m.empleado.PrimerApellido}`) : ''
                ]);

                estiloFilaXls(fila, escritas);

                fila.getCell('fecha').numFmt = 'dd/mm/yyyy';
                fila.getCell('hora').numFmt  = 'hh:mm AM/PM';

                // La columna Tipo lleva el mismo código de color que el badge en pantalla.
                const cTipo = fila.getCell('tipo');
                cTipo.font = { name: 'Calibri', size: 10, bold: true, color: { argb: esIngreso ? XLS.ingresoTinta : XLS.egresoTinta } };
                cTipo.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: esIngreso ? XLS.ingresoFondo : XLS.egresoFondo } };
                cTipo.alignment = { vertical: 'middle', horizontal: 'center' };

                fila.getCell('descripcion').font = { name: 'Calibri', size: 10, bold: true, color: { argb: XLS.tinta } };
                fila.getCell('puc').font         = { name: 'Calibri', size: 10, color: { argb: XLS.tinta } };
                fila.getCell('referencia').font  = { name: 'Consolas', size: 9, color: { argb: XLS.apagado } };

                const cValor = fila.getCell('valor');
                cValor.numFmt = FORMATO_PESOS;
                cValor.font = { name: 'Calibri', size: 10, bold: true, color: { argb: esIngreso ? XLS.ingresoTinta : XLS.egresoTinta } };
                cValor.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

                const cSaldo = fila.getCell('saldo');
                cSaldo.numFmt = FORMATO_PESOS;
                cSaldo.font = { name: 'Calibri', size: 10, bold: true, color: { argb: saldo < 0 ? XLS.negativo : XLS.tinta } };
                cSaldo.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

                fila.getCell('usuario').font = { name: 'Calibri', size: 10, color: { argb: XLS.apagado } };

                fila.commit();
                escritas++;
            }

            if (tanda.length < TANDA_EXPORT) break;
            cursor = tanda[tanda.length - 1];
        }

        const ultimaFila = filaPrimeraDeDatos + escritas - 1;

        if (!escritas) {
            banda('No hay movimientos en el rango seleccionado.', {
                font: { name: 'Calibri', size: 11, italic: true, color: { argb: XLS.apagado } },
                alignment: { vertical: 'middle', horizontal: 'center' }
            }, 28);
        } else {
            // Barra de datos sobre Valor: la escala va de −mayor a +mayor, así que el eje
            // cae en el centro y cada movimiento se lee contra el más grande del periodo.
            const escala = mayor > 0 ? mayor : 1;
            ws.addConditionalFormatting({
                ref: `${letra('valor')}${filaPrimeraDeDatos}:${letra('valor')}${ultimaFila}`,
                rules: [{
                    type: 'dataBar', gradient: true, priority: 2,
                    color: { argb: 'FF10B981' },
                    cfvo: [{ type: 'num', value: -escala }, { type: 'num', value: escala }]
                }]
            });

            ws.autoFilter = { from: { row: cabecera.number, column: 1 }, to: { row: ultimaFila, column: COLUMNAS } };
        }

        ws.commit();
        // Cierra el ZIP y termina la respuesta, o corta si el destino dejó de escuchar.
        const desenlace = await Promise.race([wb.commit().then(() => 'listo'), streamRoto]);
        if (desenlace === 'roto') { res.destroy(); return; }
    } catch (e) {
        console.error('exportarMovimientosCuenta:', e);
        // Si el archivo ya empezó a bajar no se puede mandar un 500: los encabezados
        // salieron hace rato. Se corta la descarga, que el navegador reporta como archivo
        // incompleto, y el motivo queda en el log. El oyente de 'error' puesto más arriba
        // es el que evita que los últimos bytes del archiver, al escribir sobre esta
        // respuesta ya cerrada, terminen tumbando el proceso.
        if (res.headersSent || res.writableEnded) { res.destroy(); return; }
        return res.status(500).send('No se pudo generar el archivo.');
    }
};

export {
    exportarMovimientosCuenta
};
