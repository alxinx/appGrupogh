// Punto de venta · el cliente de la venta: buscar, crear o editar, y la marca de orden
// de facturación (OF).

import ciiuData from '../../json/ciiu.json';
import { bloqueadoPorPedidoWeb } from './orden.js';

const modalCliente    = document.getElementById('modal-cliente');
export const inputIdCliente  = document.getElementById('idCliente');
const btnAbrirCliente = document.getElementById('btn-abrir-modal-cliente');

// Snapshot del cliente genérico (render inicial) para poder volver a él tras cada venta
export const CLIENTE_GENERICO = {
    idCliente: inputIdCliente?.value || '0',
    nombre:    document.getElementById('cli-display-nombre')?.textContent?.trim() || 'Cliente Genérico',
    doc:       document.getElementById('cli-display-doc')?.textContent?.trim()    || ''
};

// ── Abrir / cerrar ────────────────────────────────────────────────────────
const abrirModalCliente = () => {
    if (bloqueadoPorPedidoWeb('cambiar el cliente')) return;
    if (!modalCliente) return;
    const h = document.getElementById('cli-id-hidden');
    if (h) h.value = inputIdCliente?.value || '0';
    modalCliente.classList.remove('hidden');
    modalCliente.classList.add('flex');
    modalCliente.querySelector('.bg-white')?.animate([
        { transform: 'scale(0.96)', opacity: 0 },
        { transform: 'scale(1)',    opacity: 1 }
    ], { duration: 180, easing: 'ease-out' });
};

// Se asigna más abajo, donde vive el interruptor oculto. Declararlo acá permite que
// el cierre del modal lo llame sin conocer sus detalles.
let resetearInterruptorOF = () => {};

// ── Marca OF de esta venta ────────────────────────────────────────────────
//
// La enciende el interruptor del formulario de cliente y viaja con la factura. Vive
// acá y no en el `checked` del control porque el control se esconde al cerrar el
// modal —hay que volver a descubrirlo— y la decisión no puede irse con él: se tomó
// para ESTA venta y tiene que llegar hasta que se facture.
//
// Se apaga sola al terminar la venta y al cambiar de cliente: heredarla a la orden
// siguiente marcaría facturas que nadie pidió marcar.
export let ventaOF = false;

// Un dato que cambia un documento fiscal no puede ser invisible. El distintivo aparece
// junto al cliente en cuanto se enciende.
const pintarMarcaOF = () => {
    const zona = document.getElementById('cli-display-nombre')?.parentElement;
    if (!zona) return;
    let chip = document.getElementById('pos-chip-of');
    if (!ventaOF) { chip?.remove(); return; }
    if (chip) return;
    chip = document.createElement('span');
    chip.id = 'pos-chip-of';
    chip.className = 'inline-flex items-center gap-1 px-2 py-0.5 mt-1 rounded-full bg-gh-primary/15 text-[10px] font-bold tracking-wider text-gh-primaryHover';
    chip.title = 'Esta factura se va a marcar como OF';
    chip.textContent = 'OF';
    zona.appendChild(chip);
};

export const marcarVentaOF = (valor) => { ventaOF = !!valor; pintarMarcaOF(); };

const cerrarModalCliente = () => {
    modalCliente?.classList.add('hidden');
    modalCliente?.classList.remove('flex');
    // El atajo vuelve a esconderse. Si quedara a la vista, dejaría de ser algo que se
    // descubre a propósito y pasaría a ser un control más del formulario — que es
    // justo lo que no queremos que sea.
    resetearInterruptorOF();
};

// ── Pestañas ──────────────────────────────────────────────────────────────
const TAB_ACTIVE   = ['bg-gh-primary/10', 'cli-tab-activa'];
// slate-500 y no gray-400: la pestaña que NO está activa sigue siendo un control
// que hay que poder leer para saber a dónde lleva.
const TAB_INACTIVE = ['text-slate-500'];

let tabActivo = 'natural'; // 'natural' | 'empresa'
// Documento del cliente existente cargado en el modal; null = se está creando uno nuevo.
let docClienteCargado = null;

const TIPOS_EMPRESA  = new Set(['CC', 'NIT']);

const filtrarTipoDoc = (tab) => {
    const sel = document.getElementById('cli-tipo-doc');
    if (!sel) return;
    if (tab === 'empresa') {
        sel.querySelectorAll('option').forEach(o => {
            o.hidden = !TIPOS_EMPRESA.has(o.value);
        });
        if (!TIPOS_EMPRESA.has(sel.value)) sel.value = 'NIT';
    } else {
        sel.querySelectorAll('option').forEach(o => { o.hidden = false; });
    }
};

const switchTab = (tab) => {
    // Con un cliente cargado la pestaña la fija su tipo: cambiarla es cambiar el tipo
    // de persona, y eso lo edita un administrador. El guard deja pasar la llamada de
    // llenarFormCliente, que corre antes de bloquear.
    if (docClienteCargado !== null && tab !== tabActivo) return;
    tabActivo = tab;
    ['natural', 'empresa'].forEach(t => {
        const btn = document.getElementById(`tab-btn-${t}`);
        if (!btn) return;
        const esActivo = t === tab;
        TAB_ACTIVE.forEach(c  => btn.classList.toggle(c, esActivo));
        TAB_INACTIVE.forEach(c => btn.classList.toggle(c, !esActivo));
        modalCliente?.querySelectorAll(`.tab-${t}-content`).forEach(el => {
            el.classList.toggle('hidden', !esActivo);
        });
    });
    filtrarTipoDoc(tab);
    // La pestaña que aparece tiene que mostrar lo que ya se había escrito en la otra.
    sincronizarEspejos(true);
    actualizarHeaderModal();
};

// ── Espejos entre las dos pestañas ────────────────────────────────────────
//
// El tipo de documento, el número y la ubicación son el MISMO dato en persona y en
// empresa, pero cada pestaña los dibuja en su lugar. Duplicar los ids rompería
// `getElementById`, que devuelve el primero que encuentra, así que el campo real vive
// una sola vez —en la pestaña natural— y el de empresa es un espejo sin `name`: no
// viaja en el formulario, solo refleja y deja escribir.
//
// Sin esto, escribir el NIT en la pestaña de empresa no llegaría a guardarse.
const ESPEJOS = ['cli-tipo-doc', 'cli-numero-doc', 'cli-departamento', 'cli-municipio', 'cli-direccion'];

// Departamento y municipio (real + espejo) quedan buscables — window.enhanceSelectBuscable
// vive en helpers.js. Se guarda cada `refresh()` porque sincronizarEspejos mueve
// `.value`/`.innerHTML` directo sobre el <select>, sin pasar por el input de búsqueda que
// lo tapa, así que hay que avisarle a mano que lo que se ve puede haber cambiado.
const BUSCABLES = {};

const sincronizarEspejos = (desdeReal = true) => {
    ESPEJOS.forEach((id) => {
        const real   = document.getElementById(id);
        const espejo = document.getElementById(`${id}-espejo`);
        if (!real || !espejo) return;
        // Los `select` además copian sus opciones: el de municipios se repuebla por
        // AJAX al elegir departamento y el espejo tiene que seguirlo.
        if (real.tagName === 'SELECT' && desdeReal) espejo.innerHTML = real.innerHTML;
        const origen = desdeReal ? real : espejo;
        const destino = desdeReal ? espejo : real;
        if (destino.value !== origen.value) destino.value = origen.value;
        BUSCABLES[id]?.refresh();
        BUSCABLES[`${id}-espejo`]?.refresh();
    });
};

// ── Responsabilidad fiscal: R-99-PN excluye a las demás ──────────────────
//
// R-99-PN significa "no aplica ninguna". Declararla junto con "gran contribuyente" es
// una contradicción y la DIAN rechaza la factura, así que marcarla apaga y bloquea el
// resto — y marcar cualquier otra libera R-99-PN. La regla se aplica en el formulario
// porque es donde el operador la entiende; el servidor igual filtra lo que llega.
const aplicarReglaR99 = () => {
    const casillas = [...(modalCliente?.querySelectorAll('.cli-resp-chk') || [])];
    if (!casillas.length) return;
    const r99 = casillas.find(c => c.value === 'R-99-PN');
    const otrasMarcadas = casillas.some(c => c !== r99 && c.checked);

    casillas.forEach((c) => {
        const bloquear = (c === r99) ? otrasMarcadas : !!r99?.checked;
        c.disabled = bloquear;
        if (bloquear) c.checked = false;
        c.closest('.cli-resp')?.classList.toggle('cli-resp--inhabilitada', bloquear);
    });
};

// ── Preview en tiempo real del encabezado del modal ───────────────────────
const actualizarHeaderModal = () => {
    const elNombre     = document.getElementById('cli-modal-nombre');
    const elDocDisplay = document.getElementById('cli-modal-doc-display');
    if (!elNombre || !elDocDisplay) return;

    const tipoDoc = document.getElementById('cli-tipo-doc')?.value || '';
    const numDoc  = document.getElementById('cli-numero-doc')?.value?.trim() || '';

    // El subtítulo dice qué hacer mientras el formulario está vacío, y pasa a decir a
    // QUIÉN se le está escribiendo apenas hay documento. Un rótulo fijo con la
    // instrucción se vuelve ruido cuando ya se está a mitad de la carga.
    let instruccion;
    if (tabActivo === 'empresa') {
        const razon = document.getElementById('cli-razon-social')?.value?.trim();
        elNombre.textContent = razon || 'Nueva empresa';
        instruccion = 'Completa la información para registrar una empresa';
    } else {
        const pn = document.getElementById('cli-primer-nombre')?.value?.trim()    || '';
        const pa = document.getElementById('cli-primer-apellido')?.value?.trim()  || '';
        elNombre.textContent = [pn, pa].filter(Boolean).join(' ') || 'Nuevo cliente';
        instruccion = 'Completa la información para registrar un nuevo cliente';
    }

    elDocDisplay.textContent = numDoc ? `${tipoDoc} ${numDoc}` : instruccion;
};

// ── Cascade departamento → municipios ─────────────────────────────────────
const cargarMunicipios = async (deptoId, selectedId = '') => {
    const sel = document.getElementById('cli-municipio');
    if (!sel || !deptoId) return;
    sel.innerHTML = '<option value="">Cargando...</option>';
    BUSCABLES['cli-municipio']?.refresh();
    try {
        const resp = await fetch(`/store/json/municipios/${deptoId}`);
        const data = await resp.json();
        // (el espejo se repuebla al final, con `sincronizarEspejos`)
        sel.innerHTML = '<option value="">Seleccionar...</option>' +
            data.map(m => `<option value="${m.id}"${m.id === selectedId ? ' selected' : ''}>${m.nombre}</option>`).join('');
    } catch {
        sel.innerHTML = '<option value="">Error al cargar</option>';
    }
    // El espejo de la pestaña de empresa recibe la misma lista: si no, ahí el
    // selector de ciudad se queda vacío después de elegir departamento.
    sincronizarEspejos(true);
};

// ── Autocomplete CIIU ─────────────────────────────────────────────────────
const ciiuMap = new Map(ciiuData.map(c => [c.codigo, c.descripcion]));

// ── Cliente existente: la tienda solo edita nombre, email, ciudad y dirección ──
//
// El resto (documento, teléfono, datos tributarios, RUT) lo edita un administrador.
// Esto es solo para que el formulario no mienta: el servidor ignora esos campos en
// una edición aunque lleguen (guardarCliente).
const CAMPOS_SOLO_ADMIN = ['cli-tipo-doc', 'cli-telefono-n', 'cli-telefono-e', 'cli-digito-verif',
    'cli-regimen', 'cli-ciiu', 'cli-desc-ciiu', 'cli-fecha-rut', 'cli-rut-file'];
const AVISO_NORMAL = document.getElementById('cli-aviso-titulo')?.textContent || '';
const AVISO_EDICION = 'Cliente registrado: desde la tienda solo se cambian nombre, email, ciudad y dirección. El resto lo edita un administrador.';
const bloquearCamposAdmin = (doc) => {
    docClienteCargado = doc;
    const bloquear = doc !== null;
    CAMPOS_SOLO_ADMIN.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = bloquear;
    });
    modalCliente?.querySelectorAll('.cli-trib-sw, .cli-resp-chk').forEach(el => { el.disabled = bloquear; });
    modalCliente?.querySelectorAll('.cli-trib, .cli-resp, .cli-archivo, .cli-tab')
        .forEach(el => el.classList.toggle('cli-bloqueado', bloquear));
    const titulo = document.getElementById('cli-aviso-titulo');
    if (titulo) titulo.textContent = bloquear ? AVISO_EDICION : AVISO_NORMAL;
    // R-99-PN deshabilita a las demás por su cuenta: al liberar hay que reaplicarla.
    if (!bloquear) aplicarReglaR99();
};

// ── Llenar formulario cuando se encuentra cliente ─────────────────────────
const llenarFormCliente = (cli) => {
    const fill = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };

    fill('cli-tipo-doc',   cli.tipoDocumento);
    fill('cli-numero-doc', cli.numero_doc);

    const esEmpresa = cli.tipo_persona === 'J' || cli.tipoDocumento === 'NIT';
    bloquearCamposAdmin(null);   // libera la pestaña por si quedó otro cliente cargado
    switchTab(esEmpresa ? 'empresa' : 'natural');

    if (esEmpresa) {
        fill('cli-razon-social', cli.razon_social);
        fill('cli-digito-verif', cli.digito_verif);
        fill('cli-email-e',      cli.email);
        fill('cli-telefono-e',   cli.telefono);
        const trib = cli.tributario?.[0];
        if (trib) {
            fill('cli-regimen',   trib.regimen_fiscal);
            fill('cli-ciiu',      trib.ciiu);
            fill('cli-desc-ciiu', trib.descripcion_ciiu);
            fill('cli-fecha-rut', trib.fecha_rut);
            ['gran_contribuyente','autorretenedor','agente_retencion','obligado_aduanero'].forEach(n => {
                const el = modalCliente?.querySelector(`[name="${n}"]`);
                if (el) el.checked = !!trib[n];
            });
            // Los códigos llegan como "O-13,O-15".
            const declarados = String(trib.responsabilidad_fiscal || '').split(',').map(c => c.trim());
            modalCliente?.querySelectorAll('.cli-resp-chk').forEach(chk => {
                chk.checked = declarados.includes(chk.value);
            });
            aplicarReglaR99();
        }
    } else {
        fill('cli-primer-nombre',    cli.primer_nombre);
        fill('cli-segundo-nombre',   cli.segundo_nombre);
        fill('cli-primer-apellido',  cli.primer_apellido);
        fill('cli-segundo-apellido', cli.segundo_apellido);
        fill('cli-email-n',    cli.email);
        fill('cli-telefono-n', cli.telefono);
    }

    const ub = cli.ubicaciones?.[0];
    if (ub) {
        const deptoSel = document.getElementById('cli-departamento');
        if (deptoSel) deptoSel.value = ub.idDepartamento || '';
        BUSCABLES['cli-departamento']?.refresh();
        if (ub.idDepartamento) cargarMunicipios(ub.idDepartamento, ub.idMunicipio);
        fill('cli-direccion', ub.direccion);
    }

    const h = document.getElementById('cli-id-hidden');
    if (h) h.value = cli.idCliente;

    bloquearCamposAdmin(String(cli.numero_doc || '').trim());
    actualizarHeaderModal();
};

// ── Volver al cliente genérico (tras finalizar una venta) ─────────────────
export const resetCliente = () => {
    // Volver al consumidor final apaga la marca: se decidió para el cliente que se
    // estaba cargando, no para la caja.
    marcarVentaOF(false);
    if (inputIdCliente) inputIdCliente.value = CLIENTE_GENERICO.idCliente;
    const elNombre = document.getElementById('cli-display-nombre');
    const elDoc    = document.getElementById('cli-display-doc');
    if (elNombre) elNombre.textContent = CLIENTE_GENERICO.nombre;
    if (elDoc)    elDoc.textContent    = CLIENTE_GENERICO.doc;
    const elPedidoWebInfo = document.getElementById('cli-pedido-web-info');
    if (elPedidoWebInfo) { elPedidoWebInfo.textContent = ''; elPedidoWebInfo.classList.add('hidden'); }

    const idHidden = document.getElementById('cli-id-hidden');
    if (idHidden) idHidden.value = CLIENTE_GENERICO.idCliente;

    ['cli-numero-doc', 'cli-primer-nombre', 'cli-segundo-nombre', 'cli-primer-apellido', 'cli-segundo-apellido',
     'cli-email-n', 'cli-telefono-n', 'cli-razon-social', 'cli-digito-verif', 'cli-email-e', 'cli-telefono-e',
     'cli-regimen', 'cli-ciiu', 'cli-desc-ciiu', 'cli-fecha-rut', 'cli-direccion'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });

    const tipoDocSel = document.getElementById('cli-tipo-doc');
    if (tipoDocSel) tipoDocSel.value = 'CC';

    const deptoSel = document.getElementById('cli-departamento');
    if (deptoSel) deptoSel.value = '';
    BUSCABLES['cli-departamento']?.refresh();
    const munSel = document.getElementById('cli-municipio');
    if (munSel) munSel.innerHTML = '<option value="">Seleccionar...</option>';
    BUSCABLES['cli-municipio']?.refresh();
    // El resto de campos (numero_doc, dirección, etc.) todavía se limpia más abajo —
    // sincronizarEspejos corre al final, en switchTab('natural'), para no copiarle al
    // espejo un valor que está a punto de borrarse acá mismo.

    modalCliente?.querySelectorAll('[name="gran_contribuyente"], [name="autorretenedor"], [name="agente_retencion"], [name="obligado_aduanero"]')
        .forEach(el => { el.checked = false; });
    modalCliente?.querySelectorAll('.cli-resp-chk').forEach(el => { el.checked = false; });
    aplicarReglaR99();

    const rutFile = document.getElementById('cli-rut-file');
    if (rutFile) rutFile.value = '';
    document.getElementById('cli-rut-nombre')?.classList.add('hidden');
    document.getElementById('cli-rut-nombre-vacio')?.classList.remove('hidden');

    bloquearCamposAdmin(null);
    switchTab('natural');
};

// ── Búsqueda async por documento ─────────────────────────────────────────
let docTimer = null;
const inputNumDoc = document.getElementById('cli-numero-doc');
const docLoader   = document.getElementById('cli-doc-loader');

export function iniciarClienteVenta() {
    btnAbrirCliente?.addEventListener('click', abrirModalCliente);
    modalCliente?.addEventListener('click', (e) => { if (e.target === modalCliente) cerrarModalCliente(); });
    modalCliente?.querySelectorAll('.btn-cerrar-modal-cliente').forEach(b => b.addEventListener('click', cerrarModalCliente));

    document.getElementById('tab-btn-natural')?.addEventListener('click', () => switchTab('natural'));
    document.getElementById('tab-btn-empresa')?.addEventListener('click', () => switchTab('empresa'));
    ['cli-departamento', 'cli-municipio'].forEach((base) => {
        const placeholder = base === 'cli-departamento' ? 'Escribe o elige un departamento' : 'Escribe o elige una ciudad';
        [base, `${base}-espejo`].forEach((elId) => {
            const el = document.getElementById(elId);
            if (el) BUSCABLES[elId] = window.enhanceSelectBuscable?.(el, { placeholder });
        });
    });

    ESPEJOS.forEach((id) => {
        const real   = document.getElementById(id);
        const espejo = document.getElementById(`${id}-espejo`);
        if (!real || !espejo) return;
        // Lo que se escribe en el espejo se copia al real y se dispara su evento, para que
        // la búsqueda por documento y la carga de municipios corran igual que si el
        // operador hubiera escrito en la pestaña natural.
        espejo.addEventListener('input',  () => { real.value = espejo.value; real.dispatchEvent(new Event('input',  { bubbles: true })); });
        espejo.addEventListener('change', () => { real.value = espejo.value; real.dispatchEvent(new Event('change', { bubbles: true })); });
        real.addEventListener('input',  () => sincronizarEspejos(true));
        real.addEventListener('change', () => sincronizarEspejos(true));
    });

    modalCliente?.addEventListener('change', (e) => {
        if (e.target.classList?.contains('cli-resp-chk')) aplicarReglaR99();
    });

    // ── Interruptor oculto: pasar a Empresa sin retipear ─────────────────────
    //
    // Tres clics sobre el aviso del pie descubren un switch "OF". Encenderlo salta a la
    // pestaña de empresa llevándose lo que ya se escribió.
    //
    // Está escondido a propósito: el camino normal para registrar una empresa son las
    // pestañas de arriba, y un control más a la vista en un formulario de doce campos es
    // ruido para el 99% de las veces. Esto es un atajo para quien empezó a cargar una
    // persona y a mitad de camino descubre que le están facturando a una empresa.
    {
        const aviso   = document.getElementById('cli-aviso');
        const envase  = document.getElementById('cli-of-wrap');
        const sw      = document.getElementById('cli-of-switch');
        const rotulo  = document.getElementById('cli-of-label');
        const subtexto = document.getElementById('cli-aviso-sub');

        // Contador propio y no el `detail` del evento: `detail` cuenta clics del navegador
        // con SU ventana de tiempo, que en algunos equipos es demasiado corta para tres
        // seguidos. Acá la ventana es explícita.
        let clics = 0, reloj = null;

        aviso?.addEventListener('click', () => {
            if (envase && !envase.classList.contains('hidden')) return;   // ya está afuera
            clearTimeout(reloj);
            clics += 1;
            reloj = setTimeout(() => { clics = 0; }, 600);
            if (clics < 3) return;

            clics = 0;
            envase?.classList.remove('hidden');
            envase?.classList.add('flex');
        });

        // Traslada a la pestaña de empresa lo que ya se escribió en la de persona. El
        // documento y la ubicación no se copian: ya son el mismo campo vía espejo.
        const heredarDatos = () => {
            const val = (id) => document.getElementById(id)?.value?.trim() || '';
            const set = (id, v) => { const el = document.getElementById(id); if (el && v && !el.value.trim()) el.value = v; };

            // Nombre y apellidos armando la razón social: es lo que el operador ya tecleó
            // y casi siempre es el nombre con el que la empresa está registrada.
            const nombre = [val('cli-primer-nombre'), val('cli-segundo-nombre'),
                            val('cli-primer-apellido'), val('cli-segundo-apellido')]
                            .filter(Boolean).join(' ');
            set('cli-razon-social', nombre);
            set('cli-email-e',    val('cli-email-n'));
            set('cli-telefono-e', val('cli-telefono-n'));
            return nombre || val('cli-email-n') || val('cli-telefono-n');
        };

        // Vuelve a esconder el atajo y a poner el contador en cero: la próxima vez hay que
        // descubrirlo de nuevo. NO toca la pestaña ni los campos — de eso se encarga el
        // reseteo del formulario, y borrar datos desde acá sería una sorpresa.
        //
        // Tampoco apaga `ventaOF`: esconder el control no es deshacer la decisión. Se
        // apaga al terminar la venta o al cambiar de cliente.
        resetearInterruptorOF = () => {
            clearTimeout(reloj);
            clics = 0;
            envase?.classList.add('hidden');
            envase?.classList.remove('flex');
            if (sw) sw.checked = false;
            if (rotulo) rotulo.textContent = 'OF';
            subtexto?.classList.add('hidden');
        };

        sw?.addEventListener('change', () => {
            const encendido = sw.checked;
            if (rotulo) rotulo.textContent = encendido ? 'ON' : 'OF';

            // Lo que el interruptor decide de verdad: esta factura se marca OF. El salto a
            // la pestaña de empresa es la consecuencia práctica —una OF casi siempre se
            // emite a una empresa— y es lo que se ve; la marca es lo que queda.
            marcarVentaOF(encendido);

            if (!encendido) {
                switchTab('natural');
                subtexto?.classList.add('hidden');
                return;
            }

            const hubo = heredarDatos();
            switchTab('empresa');
            if (subtexto) {
                // Se dice qué se trajo: mover datos sin avisar deja al operador sin saber
                // si tiene que volver a escribirlos.
                subtexto.textContent = hubo
                    ? 'Se pasaron a Empresa los datos que ya habías escrito. Revisá la razón social.'
                    : 'Cambiado a Empresa.';
                subtexto.classList.remove('hidden');
            }
        });
    }

    ['cli-primer-nombre', 'cli-primer-apellido', 'cli-razon-social'].forEach(id =>
        document.getElementById(id)?.addEventListener('input', actualizarHeaderModal)
    );
    document.getElementById('cli-numero-doc')?.addEventListener('input', (e) => {
        const el = e.target;
        const pos = el.selectionStart - (el.value.length - el.value.replace(/\s/g, '').length);
        el.value = el.value.replace(/\s/g, '');
        el.setSelectionRange(pos, pos);
        actualizarHeaderModal();
    });
    document.getElementById('cli-tipo-doc')?.addEventListener('change',   actualizarHeaderModal);

    document.getElementById('cli-departamento')?.addEventListener('change', (e) => {
        if (e.target.value) cargarMunicipios(e.target.value);
        else {
            const sel = document.getElementById('cli-municipio');
            if (sel) sel.innerHTML = '<option value="">— selecciona un departamento —</option>';
            BUSCABLES['cli-municipio']?.refresh();
        }
    });

    document.getElementById('cli-ciiu')?.addEventListener('input', (e) => {
        const codigo = e.target.value.trim();
        const descEl = document.getElementById('cli-desc-ciiu');
        if (!descEl) return;
        const desc = ciiuMap.get(codigo);
        if (desc) {
            descEl.value = desc;
            descEl.classList.add('text-gh-primary');
        } else {
            if (descEl.value === (ciiuMap.get(codigo) ?? '')) descEl.value = '';
            descEl.classList.remove('text-gh-primary');
        }
    });

    // ── Espacio en primer nombre salta a segundo nombre ──────────────────────
    document.getElementById('cli-primer-nombre')?.addEventListener('keydown', (e) => {
        if (e.key !== ' ') return;
        e.preventDefault();
        document.getElementById('cli-segundo-nombre')?.focus();
    });

    // ── Nombre archivo RUT ────────────────────────────────────────────────────
    document.getElementById('cli-rut-file')?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        const el   = document.getElementById('cli-rut-nombre');
        if (!el) return;
        const vacio = document.getElementById('cli-rut-nombre-vacio');
        if (file) { el.textContent = file.name; el.classList.remove('hidden'); vacio?.classList.add('hidden'); }
        else       { el.classList.add('hidden');                              vacio?.classList.remove('hidden'); }
    });

    inputNumDoc?.addEventListener('input', () => {
        clearTimeout(docTimer);
        const val = inputNumDoc.value.trim();
        // Otro documento ya no es el cliente cargado: es un alta, con todos los campos.
        if (docClienteCargado !== null && val !== docClienteCargado) bloquearCamposAdmin(null);
        if (val.length < 5) return;
        docLoader?.classList.remove('hidden');
        docTimer = setTimeout(async () => {
            try {
                const resp = await fetch(`/store/json/clientes/buscar?doc=${encodeURIComponent(val)}`);
                const data = await resp.json();
                if (data.success && data.cliente) {
                    llenarFormCliente(data.cliente);
                    window.showToast?.('Cliente encontrado — datos cargados', 'success');
                }
            } catch { /* silencioso */ }
            finally { docLoader?.classList.add('hidden'); }
        }, 500);
    });

    // ── Guardar cliente ───────────────────────────────────────────────────────
    document.getElementById('btn-guardar-cliente')?.addEventListener('click', async () => {
        const idCliModal   = document.getElementById('cli-id-hidden')?.value || inputIdCliente?.value || '0';
        const esEmpresa    = tabActivo === 'empresa';
        const getVal       = (id) => document.getElementById(id)?.value?.trim() || '';
        const getChk       = (name) => (modalCliente?.querySelector(`[name="${name}"]`)?.checked ? 'true' : 'false');

        const numerDoc = getVal('cli-numero-doc');
        if (!numerDoc) { window.showToast?.('El número de documento es requerido', 'warning'); return; }

        // Departamento y ciudad son obligatorios. El servidor igual los valida contra el
        // DANE; esto solo evita el viaje de ida y vuelta.
        const deptoSel = document.getElementById('cli-departamento');
        const munSel   = document.getElementById('cli-municipio');
        if (!deptoSel?.value) { window.showToast?.('Selecciona el departamento del cliente', 'warning'); return; }
        if (!munSel?.value)   { window.showToast?.('Selecciona la ciudad del cliente', 'warning'); return; }

        const fd = new FormData();
        fd.append('idCliente',      idCliModal);
        fd.append('tipo_persona',   esEmpresa ? 'J' : 'N');
        fd.append('tipoDocumento', getVal('cli-tipo-doc'));
        fd.append('numero_doc',     numerDoc);

        if (esEmpresa) {
            fd.append('razon_social',     getVal('cli-razon-social'));
            fd.append('digito_verif',     getVal('cli-digito-verif'));
            fd.append('email',            getVal('cli-email-e'));
            fd.append('telefono',         getVal('cli-telefono-e'));
            fd.append('regimen_fiscal',   getVal('cli-regimen'));
            fd.append('ciiu',             getVal('cli-ciiu'));
            fd.append('descripcion_ciiu', getVal('cli-desc-ciiu'));
            fd.append('fecha_rut',        getVal('cli-fecha-rut'));
            fd.append('gran_contribuyente', getChk('gran_contribuyente'));
            fd.append('autorretenedor',     getChk('autorretenedor'));
            fd.append('agente_retencion',   getChk('agente_retencion'));
            fd.append('obligado_aduanero',  getChk('obligado_aduanero'));
            // Una entrada por código marcado: el servidor las recibe como arreglo. Si no
            // hay ninguna se manda vacío, que allá se guarda como nulo — "no declarado" no
            // es lo mismo que declarar R-99-PN.
            modalCliente?.querySelectorAll('.cli-resp-chk:checked')
                .forEach(chk => fd.append('responsabilidad_fiscal', chk.value));
        } else {
            fd.append('primer_nombre',    getVal('cli-primer-nombre'));
            fd.append('segundo_nombre',   getVal('cli-segundo-nombre'));
            fd.append('primer_apellido',  getVal('cli-primer-apellido'));
            fd.append('segundo_apellido', getVal('cli-segundo-apellido'));
            fd.append('email',    getVal('cli-email-n'));
            fd.append('telefono', getVal('cli-telefono-n'));
        }

        // Solo los códigos DANE: los nombres los resuelve el servidor desde el catálogo.
        fd.append('idDepartamento', deptoSel.value);
        fd.append('idMunicipio',    munSel.value);
        fd.append('direccion',      getVal('cli-direccion'));

        const rutFile = document.getElementById('cli-rut-file')?.files?.[0];
        if (rutFile) fd.append('rut', rutFile);

        const btn = document.getElementById('btn-guardar-cliente');
        btn.disabled = true;
        const txtOrig = btn.textContent;
        btn.textContent = 'Guardando...';

        try {
            const resp = await fetch('/store/clientes/guardar', {
                method:  'POST',
            
                body:    fd
            });
            const data = await resp.json();
            if (!data.success) throw new Error(data.mensaje || 'Error al guardar');

            if (inputIdCliente) inputIdCliente.value = data.idCliente;
            const elNombre = document.getElementById('cli-display-nombre');
            const elDoc    = document.getElementById('cli-display-doc');
            if (elNombre) elNombre.textContent = data.nombre;
            if (elDoc)    elDoc.textContent    = data.documento;

            window.showToast?.('Cliente guardado correctamente', 'success');
            cerrarModalCliente();
        } catch (err) {
            window.showToast?.(err.message || 'Error al guardar el cliente', 'error');
        } finally {
            btn.disabled    = false;
            btn.textContent = txtOrig;
        }
    });
}
