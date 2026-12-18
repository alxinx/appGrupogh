// Crédito de un cliente: otorgar, suspender, asignar y modificar cupo, panel de crédito e informe.
// (Salió de controller/adminControllers.js, 2026-12-18.)
import PDFDocument from 'pdfkit';
import db from '../../config/bd.js';
import { Clientes, ClientesUbicacion, CajasYBancos, ClientesCreditoHistorial, CreditoDisponibleCliente, CreditoDisponibleClienteHistorial } from '../../models/index.js';
import { facturasCreditoCliente } from '../../helpers/abonosCredito.js';
import { round2, pesos } from '../../helpers/formatMoney.js';
import { tienePermisoCredito, ubicacionPrincipalCliente, ultimoVendedorCliente } from '../../helpers/clientesPanel.js';
import { LOGO_ARCHIVO as LOGO_PATH_ADMIN } from '../../config/marca.js';
import { paginaPedida } from '../../helpers/helpers.js';

// ─── OTORGAR / SUSPENDER CRÉDITO DE CLIENTE ──────────────────────────────────
// Las dos acciones comparten todo salvo el sentido del cambio: mismo permiso, mismo
// código de empleado (lo exige verificarCodigoEmpleadoAdmin antes de llegar acá), y la
// misma bitácora. El `update` condicionado al estado esperado (CLAUDE.md §9) evita que
// dos clics a la vez otorguen o suspendan dos veces el mismo crédito.
const _cambiarCreditoCliente = async (req, res, { credito, accion, mensajeConflicto }) => {
    const { idCliente } = req.params;
    try {
        if (!(await tienePermisoCredito(req.usuario)))
            return res.status(403).json({ success: false, mensaje: 'Sin autorización para otorgar o suspender créditos' });

        const cliente = await Clientes.findByPk(idCliente, { attributes: ['idCliente', 'credito'] });
        if (!cliente) return res.status(404).json({ success: false, mensaje: 'Cliente no encontrado' });
        if (cliente.credito === credito)
            return res.status(409).json({ success: false, mensaje: mensajeConflicto });

        const t = await db.transaction();
        try {
            const [afectadas] = await Clientes.update(
                { credito },
                { where: { idCliente, credito: !credito }, transaction: t }
            );
            if (afectadas === 0) {
                await t.rollback();
                return res.status(409).json({ success: false, mensaje: mensajeConflicto });
            }

            const emp = req.empleadoVerificado;
            await ClientesCreditoHistorial.create({
                idCliente,
                accion,
                idEmpleado:     emp?.idEmpleado || null,
                nombreEmpleado: emp?.nombre || null,
                codigoEmpleado: emp?.codigoEmpleado || null,
                idUsuario:      req.usuario?.idUsuario || null
            }, { transaction: t });

            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        return res.json({ success: true, credito, empleado: req.empleadoVerificado?.nombre || null });
    } catch (e) {
        console.error(`${accion === 'otorgado' ? 'otorgarCreditoCliente' : 'suspenderCreditoCliente'}:`, e);
        return res.status(500).json({ success: false, mensaje: 'Error al actualizar el crédito.' });
    }
};

const otorgarCreditoCliente = (req, res) => _cambiarCreditoCliente(req, res, {
    credito: true,
    accion: 'otorgado',
    mensajeConflicto: 'Este cliente ya tiene crédito activo.'
});

const suspenderCreditoCliente = (req, res) => _cambiarCreditoCliente(req, res, {
    credito: false,
    accion: 'suspendido',
    mensajeConflicto: 'Este cliente ya no tiene crédito activo.'
});

// ─── VERIFICAR CÓDIGO DE EMPLEADO (sin efecto) ───────────────────────────────
// El modal de "otorgar crédito" necesita validar el código apenas se escribe, antes de
// dejar avanzar al modal de confirmación — antes cualquier texto pasaba, y recién fallaba
// al final contra /credito-disponible. verificarCodigoEmpleadoAdmin ya hace toda la
// verificación real (existe, no está suspendido/despedido, bloqueo de 5 intentos en 15
// min); acá solo se expone sin ejecutar ninguna acción, y comparte el mismo contador de
// intentos fallidos que el endpoint real — no es una puerta más barata para probar códigos.
const verificarCodigoEmpleadoCredito = (req, res) => {
    res.json({ success: true, empleado: req.empleadoVerificado });
};

// ─── CAMPOS REQUERIDOS PARA ASIGNAR CRÉDITO ──────────────────────────────────
// Antes de dejar que un cliente tenga cupo, tiene que estar identificable y ubicable —
// sin eso no hay a quién cobrarle ni adónde mandar un cobro. Empresa suma razón social,
// que para persona natural no aplica (el nombre ya sale de primer_nombre/primer_apellido,
// que numero_doc/tipoDocumento/email/telefono ya cubren igual que a una persona natural).
const _camposFaltantesParaCredito = (cliente, ubicacion) => {
    const faltan = [];
    if (!cliente.email?.trim())        faltan.push('correo electrónico');
    if (!cliente.telefono?.trim())     faltan.push('celular');
    if (!cliente.numero_doc?.trim())   faltan.push('número de identificación');
    if (!cliente.tipoDocumento)        faltan.push('tipo de identificación');
    if (!ubicacion?.idDepartamento)    faltan.push('departamento');
    if (!ubicacion?.idMunicipio)       faltan.push('municipio');
    if (!ubicacion?.direccion?.trim()) faltan.push('dirección');
    if (cliente.tipo_persona === 'J' && !cliente.razon_social?.trim())
        faltan.push('razón social');
    return faltan;
};

// ─── ASIGNAR CRÉDITO DISPONIBLE A UN CLIENTE ─────────────────────────────────
// Crea el cupo en CREDITO_DISPONIBLE_CLIENTE. Dos filtros antes de escribir: (1) el mismo
// permiso "Autorizacion de creditos" que otorgar/suspender crédito (tienePermisoCredito),
// y (2) que el cliente tenga los datos mínimos para cobrarle — sin eso un cupo es un
// número sin nadie detrás. El código de empleado (verificarCodigoEmpleadoAdmin, antes de
// llegar acá) es quién queda en `autorizo`; no se toma de ningún otro campo del body.
//
// Si es el primer cupo del cliente (CLIENTES.credito todavía en false), este endpoint
// también activa ese permiso general y lo deja en CLIENTES_CREDITO_HISTORIAL con la misma
// acción 'otorgado' que usa otorgarCreditoCliente — mismo `update` condicionado al estado
// esperado (CLAUDE.md §9) para que dos asignaciones a la vez no dupliquen la bitácora. Sin
// esto el botón del panel seguiría mostrando "Sin crédito" después de asignar el primer
// cupo, porque lee CLIENTES.credito, no esta tabla.
const asignarCreditoDisponibleCliente = async (req, res) => {
    const { idCliente } = req.params;
    const valor = parseFloat(req.body?.valorCreditoCliente);
    const tiempoCredito = parseInt(req.body?.tiempoCredito, 10);

    if (!Number.isFinite(valor) || valor <= 0)
        return res.status(400).json({ success: false, mensaje: 'El valor del crédito debe ser mayor a 0.' });
    if (!Number.isInteger(tiempoCredito) || tiempoCredito <= 0)
        return res.status(400).json({ success: false, mensaje: 'Indicá el plazo máximo (en días) sin abono para este crédito.' });

    try {
        if (!(await tienePermisoCredito(req.usuario)))
            return res.status(403).json({ success: false, mensaje: 'Sin autorización para asignar créditos.' });

        const cliente = await Clientes.findByPk(idCliente, {
            attributes: ['idCliente', 'tipo_persona', 'razon_social', 'email', 'telefono', 'numero_doc', 'tipoDocumento', 'credito'],
            raw: true
        });
        if (!cliente) return res.status(404).json({ success: false, mensaje: 'Cliente no encontrado.' });

        const ubicacion = await ClientesUbicacion.findOne({
            where: { idCliente, es_principal: true },
            attributes: ['idDepartamento', 'idMunicipio', 'direccion'],
            raw: true
        });

        const faltantes = _camposFaltantesParaCredito(cliente, ubicacion);
        if (faltantes.length)
            return res.status(422).json({
                success: false,
                mensaje: `El cliente no tiene los datos completos para asignar crédito. Falta: ${faltantes.join(', ')}.`,
                faltantes
            });

        // Un cliente puede tener varias filas tipo 'Saldo a Favor', pero nunca más de una
        // 'Credito' — esa fila es el cupo del cliente, no una transacción repetible. Crear
        // una segunda al reactivar (tras suspender) duplicaba el saldo en cualquier suma
        // sobre esta tabla (ej. validarCreditoTiendaJSON): el cliente parecía tener el cupo
        // viejo MÁS el nuevo. Reactivar/editar un crédito existente no pasa por acá.
        const yaTieneCredito = await CreditoDisponibleCliente.findOne({
            where: { idCliente, tipo: 'Credito' },
            attributes: ['idCreditoDisponible'],
            raw: true
        });
        if (yaTieneCredito)
            return res.status(409).json({
                success: false,
                mensaje: 'Este cliente ya tiene un crédito asignado. Para reactivarlo, usá el botón de crédito sin volver a ingresar un valor; para cambiar el cupo o el plazo, hay que editarlo directamente.'
            });

        const empleado = req.empleadoVerificado;
        let credito;

        const t = await db.transaction();
        try {
            credito = await CreditoDisponibleCliente.create({
                idCliente,
                valorCreditoCliente: valor,
                creditoDisponible:   valor,
                tiempoCredito,
                tipo:                'Credito',
                autorizo:            empleado?.idEmpleado || null
            }, { transaction: t });

            const [afectadas] = await Clientes.update(
                { credito: true },
                { where: { idCliente, credito: false }, transaction: t }
            );
            if (afectadas > 0) {
                await ClientesCreditoHistorial.create({
                    idCliente,
                    accion:         'otorgado',
                    idEmpleado:     empleado?.idEmpleado || null,
                    nombreEmpleado: empleado?.nombre || null,
                    codigoEmpleado: empleado?.codigoEmpleado || null,
                    idUsuario:      req.usuario?.idUsuario || null
                }, { transaction: t });
            }

            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        return res.json({
            success:              true,
            idCreditoDisponible:  credito.idCreditoDisponible,
            valorCreditoCliente:  valor,
            creditoDisponible:    valor,
            tiempoCredito,
            empleado:             empleado?.nombre || null
        });
    } catch (e) {
        // El chequeo `yaTieneCredito` de arriba es "leer y luego crear": dos peticiones casi
        // simultáneas (doble clic, dos pestañas) pueden las dos pasar esa lectura antes de
        // que cualquiera cree su fila. El índice único de la migración
        // seed/migracionUnicoCreditoDisponibleCliente.js es el candado real —esto solo
        // convierte ese rechazo en el mismo mensaje amigable de siempre, no en un 500.
        if (e.name === 'SequelizeUniqueConstraintError')
            return res.status(409).json({
                success: false,
                mensaje: 'Este cliente ya tiene un crédito asignado. Para reactivarlo, usá el botón de crédito sin volver a ingresar un valor; para cambiar el cupo o el plazo, hay que editarlo directamente.'
            });
        console.error('asignarCreditoDisponibleCliente:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al asignar el crédito.' });
    }
};

// deudaActual <= 0 → Pagado; si no y pasó el plazo (tiempoCredito, null = sin plazo
// definido, nunca entra en mora) → En mora; si no → Pendiente.
const _estadoCreditoFactura = (f, tiempoCredito) => {
    if (f.deudaActual <= 0) return 'pagado';
    if (tiempoCredito != null && f.diasTranscurridos > tiempoCredito) return 'en_mora';
    return 'pendiente';
};

// Mediana de días entre abonos consecutivos del cliente (todas sus facturas), bucketeada.
// "Sin abonos aún" con 0 o 1 abono — hace falta al menos dos para medir un intervalo.
const _frecuenciaAbonos = (fechasAbonosAsc) => {
    if (fechasAbonosAsc.length < 2) return 'Sin abonos aún';
    const gaps = [];
    for (let i = 1; i < fechasAbonosAsc.length; i++) {
        gaps.push((fechasAbonosAsc[i] - fechasAbonosAsc[i - 1]) / 86400000);
    }
    gaps.sort((a, b) => a - b);
    const mediana = gaps.length % 2
        ? gaps[(gaps.length - 1) / 2]
        : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
    if (mediana <= 9)  return 'Cada semana';
    if (mediana <= 20) return 'Cada quincena';
    if (mediana <= 40) return 'Cada mes';
    return 'Irregular';
};

// Reputación acumulada: qué fracción de las facturas de crédito históricas del cliente NO
// está en mora ahora mismo (`estadoCalculado` ya trae 'pagado'/'en_mora'/'pendiente' vía
// `_estadoCreditoFactura`). Reemplaza el valor fijo simulado ("Muy buena", 4.6) que había
// antes de tener suficiente historial de crédito para calibrar algo mejor.
//
// Limitación real, documentada a propósito: usa el estado ACTUAL de cada factura, no un
// historial de mora. Una factura que estuvo en mora y ya se pagó por completo cuenta como
// 'pagado' (neutral/bien) — no queda registrada la fecha exacta en que salió de mora, así
// que no se puede reconstruir ese episodio pasado con los datos que hoy se guardan.
const _calcularReputacion = (facturasTodas) => {
    if (!facturasTodas.length) return { etiqueta: 'Sin historial', puntaje: null };

    const enMora = facturasTodas.filter(f => f.estadoCalculado === 'en_mora').length;
    const puntaje = round2(Math.max(1, 5 - 4 * (enMora / facturasTodas.length)));

    let etiqueta;
    if (puntaje >= 4.5) etiqueta = 'Excelente';
    else if (puntaje >= 3.5) etiqueta = 'Muy buena';
    else if (puntaje >= 2.5) etiqueta = 'Buena';
    else if (puntaje >= 1.5) etiqueta = 'Regular';
    else etiqueta = 'Baja';

    return { etiqueta, puntaje };
};

const dashboardClienteCredito = async (req, res) => {
    const { idCliente } = req.params;
    const { pagina = 1, estado = 'todas', buscar = '' } = req.query;
    const limite = 5;

    try {
        const cliente = await Clientes.findByPk(idCliente, { raw: true });
        if (!cliente) return res.redirect('/admin/clientes');

        const creditoDisponible = await CreditoDisponibleCliente.findOne({
            where: { idCliente, tipo: 'Credito' },
            raw: true
        });
        // Esta página no tiene sentido sin un cupo asignado — el botón que trae acá
        // (panel-btn-credito en adminClientes.js) solo navega cuando ya hay uno.
        if (!creditoDisponible) return res.redirect('/admin/clientes');

        const [ubicacionRows, vendedorRows, abonosRows] = await Promise.all([
            ubicacionPrincipalCliente(idCliente),
            ultimoVendedorCliente(idCliente),
            db.query(`
                SELECT createdAt FROM ABONO_CLIENTE_CREDITOS
                WHERE idCliente = :idCliente ORDER BY createdAt ASC
            `, { replacements: { idCliente }, type: db.QueryTypes.SELECT })
        ]);

        const tiempoCredito = creditoDisponible.tiempoCredito;
        const facturasTodas = (await facturasCreditoCliente(idCliente)).map(f => ({
            ...f,
            estadoCalculado: _estadoCreditoFactura(f, tiempoCredito)
        }));

        const valorConsumido = round2(
            facturasTodas.reduce((s, f) => s + (f.deudaActual > 0 ? f.deudaActual : 0), 0)
        );
        const valorTotalCredito = parseFloat(creditoDisponible.valorCreditoCliente);
        const pctConsumido = valorTotalCredito > 0 ? (valorConsumido / valorTotalCredito) * 100 : 0;

        const fechasAbonos = abonosRows.map(a => new Date(a.createdAt));
        const diasDesdeUltimoAbono = fechasAbonos.length
            ? Math.floor((Date.now() - fechasAbonos[fechasAbonos.length - 1].getTime()) / 86400000)
            : null;

        const alertas = [];
        if (valorTotalCredito > 0 && pctConsumido >= 80 && facturasTodas.some(f => f.deudaActual > 0)) {
            alertas.push({
                tipo: 'cupo',
                titulo: 'Cerca del límite de cupo',
                descripcion: `El cliente ha consumido el ${pctConsumido.toFixed(0)}% de su cupo${diasDesdeUltimoAbono === null ? ' y no registra abonos' : ` y su último abono fue hace ${diasDesdeUltimoAbono} día${diasDesdeUltimoAbono !== 1 ? 's' : ''}`}.`,
                prioridad: 'alta'
            });
        }
        // Simulado — necesita historial de abonos de varios clientes para calibrar qué
        // cuenta como "variación" respecto al hábito de pago. Parámetros pendientes
        // (a diferencia de "Reputación acumulada" más abajo, que ya se calcula real).
        alertas.push({
            tipo: 'frecuencia_simulada',
            titulo: 'Variación en frecuencia de abono',
            descripcion: 'Este indicador todavía usa datos simulados — parámetros de cálculo pendientes.',
            prioridad: 'atencion'
        });

        // Filtro + búsqueda + paginación en JS: el conjunto ya está acotado a las facturas
        // de crédito de este cliente (nunca "todas las facturas del sistema").
        let facturasFiltradas = facturasTodas.slice().reverse(); // más reciente primero
        if (estado !== 'todas') facturasFiltradas = facturasFiltradas.filter(f => f.estadoCalculado === estado);
        const term = buscar.trim().toLowerCase();
        if (term) facturasFiltradas = facturasFiltradas.filter(f => f.nroFactura.toLowerCase().includes(term));

        const totalRegistros = facturasFiltradas.length;
        const totalPaginas   = Math.max(1, Math.ceil(totalRegistros / limite));
        const paginaActual   = Math.min(paginaPedida(pagina), totalPaginas);
        const facturasPagina = facturasFiltradas.slice((paginaActual - 1) * limite, paginaActual * limite);

        const contadores = {
            todas:      facturasTodas.length,
            en_mora:    facturasTodas.filter(f => f.estadoCalculado === 'en_mora').length,
            pendiente:  facturasTodas.filter(f => f.estadoCalculado === 'pendiente').length,
            pagado:     facturasTodas.filter(f => f.estadoCalculado === 'pagado').length
        };

        // Cuentas que pueden recibir el abono: las mismas que lista /admin/bankentities,
        // acotadas a las activas. Mismo orden que allá para que el operador las encuentre
        // donde las vio por última vez.
        const cuentasAbono = await CajasYBancos.findAll({
            attributes: ['idCajaBanco', 'nombreCajaBanco', 'tipo', 'referencia'],
            where: { estado: true },
            order: [['tipo', 'ASC'], ['nombreCajaBanco', 'ASC'], ['idCajaBanco', 'ASC']],
            raw: true
        });

        return res.render('./administrador/customers/views/creditoCliente', {
            pagina: 'Clientes',
            subPagina: 'Estado de crédito',
            cuentasAbono,
            currentPath: req.path,
            cliente,
            ubicacion: ubicacionRows[0] || null,
            vendedor: vendedorRows[0]?.vendedor?.trim() || null,
            creditoDisponible: {
                idCreditoDisponible: creditoDisponible.idCreditoDisponible,
                valorCreditoCliente: valorTotalCredito,
                creditoDisponible:   parseFloat(creditoDisponible.creditoDisponible),
                tiempoCredito
            },
            resumen: {
                valorTotalCredito,
                valorConsumido,
                pctConsumido,
                frecuenciaAbonos: _frecuenciaAbonos(fechasAbonos),
                diasDesdeUltimoAbono,
                reputacion: _calcularReputacion(facturasTodas)
            },
            alertas,
            facturas: facturasPagina,
            contadores,
            filtroEstado: estado,
            buscar,
            paginaActual,
            totalPaginas,
            totalRegistros
        });
    } catch (e) {
        console.error('dashboardClienteCredito:', e);
        return res.redirect('/admin/clientes');
    }
};

// ─── INFORME DE CRÉDITO (PDF) ────────────────────────────────────────────────
const generarInformeCreditoPDF = async (req, res) => {
    const { idCliente } = req.params;
    try {
        const cliente = await Clientes.findByPk(idCliente, { raw: true });
        const creditoDisponible = await CreditoDisponibleCliente.findOne({ where: { idCliente, tipo: 'Credito' }, raw: true });
        if (!cliente || !creditoDisponible) return res.status(404).send('Cliente o crédito no encontrado.');

        const facturas = (await facturasCreditoCliente(idCliente)).map(f => ({
            ...f,
            estadoCalculado: _estadoCreditoFactura(f, creditoDisponible.tiempoCredito)
        }));

        const nombreCliente = cliente.tipo_persona === 'J'
            ? (cliente.razon_social || '')
            : [cliente.primer_nombre, cliente.segundo_nombre, cliente.primer_apellido, cliente.segundo_apellido].filter(Boolean).join(' ');

        const W = 595.28, MARGIN = 40, CW = W - MARGIN * 2;
        const doc = new PDFDocument({ size: 'A4', margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="informe-credito-${cliente.numero_doc}.pdf"`);
        doc.pipe(res);

        try { doc.image(LOGO_PATH_ADMIN, MARGIN, MARGIN, { width: 48, height: 48 }); } catch {}
        doc.font('Helvetica-Bold').fontSize(16).text('Informe de crédito', MARGIN + 60, MARGIN + 8);
        doc.font('Helvetica').fontSize(9).fillColor('#64748b')
           .text(`Generado el ${new Date().toLocaleDateString('es-CO')}`, MARGIN + 60, MARGIN + 30);
        doc.fillColor('#000');
        doc.y = MARGIN + 60;

        doc.moveDown(1);
        doc.font('Helvetica-Bold').fontSize(12).text(nombreCliente || 'Cliente');
        doc.font('Helvetica').fontSize(9).fillColor('#475569')
           .text(`${cliente.tipoDocumento || 'CC'} ${cliente.numero_doc}`)
           .text(cliente.telefono ? `Tel: ${cliente.telefono}` : '')
           .text(cliente.email || '');
        doc.fillColor('#000');

        doc.moveDown(1);
        const resumenY = doc.y;
        doc.font('Helvetica-Bold').fontSize(10).text('Resumen del crédito', MARGIN, resumenY);
        doc.font('Helvetica').fontSize(9);
        doc.text(`Cupo total: ${pesos(creditoDisponible.valorCreditoCliente)}`);
        const consumido = facturas.reduce((s, f) => s + (f.deudaActual > 0 ? f.deudaActual : 0), 0);
        doc.text(`Consumido: ${pesos(consumido)}`);
        doc.text(`Plazo por desembolso: ${creditoDisponible.tiempoCredito != null ? creditoDisponible.tiempoCredito + ' días' : 'sin definir'}`);

        doc.moveDown(1);
        doc.font('Helvetica-Bold').fontSize(10).text('Facturas de crédito');
        doc.moveDown(0.3);

        const c1 = CW * 0.2, c2 = CW * 0.16, c3 = CW * 0.12, c4 = CW * 0.18, c5 = CW * 0.16, c6 = CW * 0.18;
        const fila = (y, cols, bold = false) => {
            doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
            let x = MARGIN;
            const anchos = [c1, c2, c3, c4, c5, c6];
            cols.forEach((txt, i) => {
                doc.text(String(txt), x, y, { width: anchos[i], align: i === 0 ? 'left' : 'right' });
                x += anchos[i];
            });
        };
        const ETIQUETAS = { pagado: 'Pagado', en_mora: 'En mora', pendiente: 'Pendiente' };

        let y = doc.y;
        fila(y, ['Factura', 'Fecha', 'Días', 'Original', 'Abonado', 'Deuda'], true);
        y += 14;
        doc.moveTo(MARGIN, y - 2).lineTo(MARGIN + CW, y - 2).strokeColor('#cbd5e1').lineWidth(0.5).stroke();

        for (const f of facturas) {
            if (y > 780) { doc.addPage(); y = MARGIN; }
            fila(y, [
                f.nroFactura,
                new Date(f.fechaEmision).toLocaleDateString('es-CO'),
                `${f.diasTranscurridos}d`,
                `${pesos(f.valorOriginal)}`,
                `${pesos(f.abonado)}`,
                `${pesos(f.deudaActual)} (${ETIQUETAS[f.estadoCalculado] || f.estadoCalculado})`
            ]);
            y += 14;
        }

        doc.end();
    } catch (e) {
        console.error('generarInformeCreditoPDF:', e);
        if (!res.headersSent) return res.status(500).send('Error al generar el informe.');
        res.end();
    }
};

// ─── AUMENTAR CUPO DE CRÉDITO ─────────────────────────────────────────────────
// Distinto de asignarCreditoDisponibleCliente (esa es la primera asignación, exige que no
// exista fila todavía): esto edita el valor de una fila ya existente. El nuevo valor tiene
// que ser mayor al actual — bajar el cupo es otra decisión, no "aumentar".
// Aumentar O disminuir el cupo asignado — antes solo admitía aumentar (nuevoValor tenía
// que ser mayor al actual). El único piso real es > 0: para dejar al cliente sin cupo
// existe "Suspender Crédito", que es una acción distinta (apaga CLIENTES.credito del
// todo, no solo baja el número). No se bloquea bajar el cupo por debajo de lo ya
// consumido — el disponible real (helpers/abonosCredito.js `creditoClienteResumen`) ya
// se calcula como max(0, cupo − consumido), así que solo deja el disponible en $0 hasta
// que el cliente abone, en vez de romper nada.
const modificarCreditoCliente = async (req, res) => {
    const { idCliente } = req.params;
    const nuevoValor = parseFloat(req.body?.valorCreditoCliente);

    if (!Number.isFinite(nuevoValor) || nuevoValor <= 0)
        return res.status(400).json({ success: false, mensaje: 'El nuevo cupo debe ser mayor a 0.' });

    try {
        if (!(await tienePermisoCredito(req.usuario)))
            return res.status(403).json({ success: false, mensaje: 'Sin autorización para modificar créditos.' });

        const credito = await CreditoDisponibleCliente.findOne({ where: { idCliente, tipo: 'Credito' } });
        if (!credito) return res.status(404).json({ success: false, mensaje: 'Este cliente no tiene un crédito asignado.' });

        const valorAnterior = parseFloat(credito.valorCreditoCliente);
        if (nuevoValor === valorAnterior)
            return res.status(400).json({ success: false, mensaje: 'El nuevo cupo es igual al actual — no hay nada que modificar.' });

        const empleado = req.empleadoVerificado;
        const t = await db.transaction();
        try {
            const delta = round2(nuevoValor - valorAnterior);
            await credito.update({
                valorCreditoCliente: nuevoValor,
                creditoDisponible:   round2(parseFloat(credito.creditoDisponible) + delta)
            }, { transaction: t });

            await CreditoDisponibleClienteHistorial.create({
                idCreditoDisponible: credito.idCreditoDisponible,
                idCliente,
                valorAnterior,
                valorNuevo: nuevoValor,
                idEmpleado:     empleado?.idEmpleado || null,
                nombreEmpleado: empleado?.nombre || null,
                codigoEmpleado: empleado?.codigoEmpleado || null,
                idUsuario:      req.usuario?.idUsuario || null
            }, { transaction: t });

            await t.commit();
        } catch (e) {
            if (!t.finished) await t.rollback().catch(() => {});
            throw e;
        }

        return res.json({ success: true, valorAnterior, valorNuevo: nuevoValor, empleado: empleado?.nombre || null });
    } catch (e) {
        console.error('modificarCreditoCliente:', e);
        return res.status(500).json({ success: false, mensaje: 'Error al aumentar el crédito.' });
    }
};

export {
    otorgarCreditoCliente,
    suspenderCreditoCliente,
    verificarCodigoEmpleadoCredito,
    asignarCreditoDisponibleCliente,
    dashboardClienteCredito,
    generarInformeCreditoPDF,
    modificarCreditoCliente
};
