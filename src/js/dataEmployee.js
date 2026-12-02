import { tituloLista as tc } from '../../helpers/textoLista.js';
(function () {
    // Referencias al DOM
    const idTypeSelect = document.getElementById('TipoDocumento');
    const idNumberInput = document.getElementById('NumeroDocumento');
    const emailInput = document.getElementById('emailEmpleado');
    const form = document.getElementById('formularioEmpleado');
    const filePhoto = document.getElementById('upload-foto');
    const fileDocs = document.getElementById('upload-images');
    const previewContainer = document.getElementById('preview-container');
    const guardarBtn = document.getElementById('guardar');
    const photoIconContainer = document.querySelector('.inputUpload_mini .fi-rr-mode-portrait')?.parentElement;

    // ID del empleado en modo edición (vacío en modo nuevo)
    const empleadoId = form?.dataset.empleadoId || '';

    // ── Bloquear formulario si el empleado tiene estado inactivo ─────────────────
    const bloqueado = form?.dataset.bloqueado === 'true';
    if (bloqueado) {
        // Deshabilitar todos los controles excepto btnCambiarEstado y campos hidden
        const controles = form.querySelectorAll('input:not([type="hidden"]), select, textarea, button');
        controles.forEach(el => {
            if (el.id !== 'btnCambiarEstado') el.disabled = true;
        });

        // Banner de aviso en la parte superior del panel
        const panel = document.getElementById('panelDatosEmp');
        if (panel) {
            const banner = document.createElement('div');
            banner.className = 'col-span-12 flex items-center gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-2';
            banner.innerHTML = `<i class="fi-rr-lock text-red-500 text-base flex-shrink-0"></i>
                <span class="text-sm font-medium text-red-700">Este empleado no está activo. Solo puedes modificar su estado desde el botón <strong>Modificar Estado</strong>.</span>`;
            panel.insertBefore(banner, panel.firstChild);
        }
    }

    // Referencias para Sede y Cargo
    const cargoSelect = document.getElementById('cargo');
    const sedeSelect = document.getElementById('idPuntoDeVenta');

    const dtDocs = new DataTransfer();

    // 1. VALIDACIÓN ASINCRÓNICA DE DOCUMENTO
    const checkDocumento = async () => {
        const tipo = idTypeSelect.value;
        const numero = idNumberInput.value.trim();
        if (tipo && numero.length > 3) {
            try {
                const url = `/admin/json/personal/documento/${tipo}/${numero}${empleadoId ? '?exclude=' + empleadoId : ''}`;
                const response = await fetch(url);
                const data = await response.json();
                if (data.exists) {
                    Swal.fire({ icon: 'error', title: '¡Documento Duplicado!', text: data.mensaje || 'Este empleado ya se encuentra registrado.', confirmButtonColor: '#7e22ce' });
                    idNumberInput.value = '';
                }
            } catch (error) { console.error(error); }
        }
    };

    idNumberInput.addEventListener('blur', checkDocumento);
    idTypeSelect.addEventListener('change', checkDocumento);

    // 2. VALIDACIÓN ASINCRÓNICA DE EMAIL
    emailInput.addEventListener('blur', async function () {
        const email = this.value.trim();
        if (email.length > 5) {
            try {
                const url = `/admin/json/personal/email/${email}${empleadoId ? '?exclude=' + empleadoId : ''}`;
                const response = await fetch(url);
                const data = await response.json();
                if (data.exists) {
                    Swal.fire({ icon: 'error', title: '¡Email Duplicado!', text: 'Este correo ya está en uso por otro empleado o es el usuario de acceso de otra persona.', confirmButtonColor: '#7e22ce' });
                    this.value = '';
                }
            } catch (error) { console.error(error); }
        }
    });

    // 3. FOTO: preview en edición / cambio de icono en nuevo
    if (filePhoto) {
        filePhoto.addEventListener('change', function () {
            if (!this.files?.[0]) return;
            const previewImg = document.getElementById('preview-foto-empleado');
            if (previewImg) {
                // Modo edición: actualizar la imagen directamente
                const reader = new FileReader();
                reader.onload = e => { previewImg.src = e.target.result; };
                reader.readAsDataURL(this.files[0]);
            } else if (photoIconContainer) {
                // Modo nuevo: cambiar el icono
                photoIconContainer.innerHTML = '<i class="fi-rr-thumbs-up text-3xl"></i>';
                photoIconContainer.classList.add('text-green-500');
                photoIconContainer.classList.remove('text-purple-500');
            }
        });
    }

    // 4. DOCUMENTOS: PREVISUALIZACIÓN
    if (fileDocs) {
        fileDocs.addEventListener('change', function (e) {
            const newFiles = Array.from(e.target.files);
            if (dtDocs.files.length + newFiles.length > 10) {
                Swal.fire({ icon: 'warning', title: 'Límite excedido', text: 'Máximo 10 archivos.', confirmButtonColor: '#7e22ce' });
                return;
            }
            newFiles.forEach(file => dtDocs.items.add(file));
            fileDocs.files = dtDocs.files;
            renderPreviews();
        });
    }

    function renderPreviews() {
        if (!previewContainer) return;
        previewContainer.innerHTML = '';
        Array.from(dtDocs.files).forEach((file, index) => {
            const isImage = file.type.startsWith('image/');
            const div = document.createElement('div');
            div.className = "relative w-24 h-24 rounded-xl border border-gray-200 overflow-hidden shadow-sm flex flex-col items-center justify-center p-1 bg-white group hover:border-purple-400 transition-colors";

            const deleteBtn = document.createElement('button');
            deleteBtn.className = "absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-20";
            deleteBtn.innerHTML = '<i class="fi-rr-cross-small"></i>';
            deleteBtn.onclick = (e) => { e.preventDefault(); removeFile(index); };
            div.appendChild(deleteBtn);

            if (isImage) {
                const reader = new FileReader();
                reader.onload = (e) => {
                    const img = document.createElement('img');
                    img.src = e.target.result;
                    img.className = "w-full h-full object-cover rounded-lg";
                    div.insertBefore(img, div.firstChild);
                };
                reader.readAsDataURL(file);
            } else {
                let iconClass = "fi-rr-file text-gray-400";
                if (file.type === 'application/pdf') iconClass = "fi-rr-file-pdf text-red-500";
                div.insertAdjacentHTML('afterbegin', `<i class="${iconClass} text-3xl mb-1 mt-2"></i>`);
            }
            previewContainer.appendChild(div);
        });
    }

    function removeFile(index) {
        const newDt = new DataTransfer();
        Array.from(dtDocs.files).forEach((file, i) => { if (i !== index) newDt.items.add(file); });
        dtDocs.items.clear();
        Array.from(newDt.files).forEach(f => dtDocs.items.add(f));
        fileDocs.files = dtDocs.files;
        renderPreviews();
    }

    // 5. FORMATO SALARIO EN MILES (tiempo real)
    const salarioInput = document.getElementById('salarioBase');
    if (salarioInput) {
        salarioInput.addEventListener('input', function () {
            const raw = this.value.replace(/\D/g, '');
            this.value = raw ? parseInt(raw, 10).toLocaleString('es-CO') : '';
        });
    }

    // 6. ENVÍO DEL FORMULARIO
    if (form) {
        form.addEventListener('submit', async function (e) {
            e.preventDefault();
            if (bloqueado) return;

            // Validaciones básicas requeridas
            const required = ['PrimerNombre', 'PrimerApellido', 'TipoDocumento', 'NumeroDocumento', 'fechaNacimiento', 'direccionResidencia', 'emailEmpleado', 'telefonoContacto', 'tipoContrato', 'cargo', 'salarioBase'];

            const cargo = cargoSelect.value;
            if (cargo === 'vendedor' || cargo === 'bodega') required.push('idPuntoDeVenta');
            // El servidor también la exige (helpers/empleados.js validarDatosEmpleado).
            if (cargo === 'operario') required.push('areaOperativa');

            let valid = true;
            required.forEach(id => {
                const el = document.getElementById(id) || document.getElementsByName(id)[0];
                if (!el || !el.value) { el?.classList.add('border-red-500'); valid = false; }
                else el?.classList.remove('border-red-500');
            });

            if (!valid) {
                Swal.fire({ icon: 'warning', title: 'Faltan datos 🧐', text: 'Debes llenar todos los datos obligatorios.', confirmButtonColor: '#7e22ce' });
                return;
            }

            const formData = new FormData(form);

            // Serializar permisos como JSON para evitar problemas con bracket notation en multer
            const permisosPayload = [];
            for (const [idRecurso, acciones] of Object.entries(_estadoGlobal)) {
                acciones.forEach(idAccion => {
                    permisosPayload.push({ idRecurso, idAccion });
                });
            }
            formData.set('permisosJSON', JSON.stringify(permisosPayload));

            guardarBtn.disabled = true;
            guardarBtn.innerHTML = '<i class="fi-rr-spinner animate-spin"></i> Guardando...';

            try {
                const response = await fetch(form.action || window.location.pathname, {
                    method: 'POST',
                    body: formData
                });
                if (!response.headers.get('content-type')?.includes('application/json')) {
                    window.location.href = '/admin/login';
                    return;
                }
                const result = await response.json();
                if (result.success) {
                    await Swal.fire({ icon: 'success', title: empleadoId ? '¡Empleado Actualizado!' : '¡Empleado Guardado!', text: result.mensaje, confirmButtonColor: '#7e22ce' });
                    window.location.href = empleadoId ? window.location.pathname : '/admin/personal';
                } else {
                    throw new Error(result.mensaje);
                }
            } catch (error) {
                Swal.fire({ icon: 'error', title: 'Error', text: error.message, confirmButtonColor: '#7e22ce' });
            } finally {
                guardarBtn.disabled = false;
                guardarBtn.innerHTML = '<i class="fi-rr-disk"></i> Guardar Empleado';
            }
        });
    }

    // 6. DEPTO / CIUDAD (Default Antioquia/Medellin) — buscables (window.enhanceSelectBuscable, helpers.js)
    const deptoSelect = document.getElementById('departamentoSelect');
    const ciudadSelect = document.getElementById('ciudadSelect');

    const deptoBuscable  = window.enhanceSelectBuscable?.(deptoSelect, { placeholder: 'Escribe o elige un departamento' });
    const ciudadBuscable = window.enhanceSelectBuscable?.(ciudadSelect, { placeholder: 'Escribe o elige una ciudad' });

    const loadCiudades = async (deptoId, selectedCiudadId = null) => {
        if (!deptoId || !ciudadSelect) return;
        try {
            const res = await fetch(`/admin/json/municipios/${deptoId}`);
            const municipios = await res.json();
            ciudadSelect.innerHTML = '<option value="">Selecciona Ciudad</option>';
            municipios.forEach(m => {
                const opt = document.createElement('option');
                opt.value = m.id;
                opt.textContent = m.nombre;
                if (m.id == selectedCiudadId) opt.selected = true;
                ciudadSelect.appendChild(opt);
            });
            ciudadSelect.disabled = false;
        } catch (err) { console.error(err); }
        ciudadBuscable?.refresh();
    };

    if (deptoSelect) {
        deptoSelect.addEventListener('change', (e) => loadCiudades(e.target.value));

        // Si ya hay departamento seleccionado (modo edición), carga sus ciudades manteniendo la ciudad actual
        if (!deptoSelect.value) {
            deptoSelect.value = '05';
            deptoBuscable?.refresh();
            loadCiudades('05', '05001');
        } else {
            loadCiudades(deptoSelect.value, ciudadSelect?.value || null);
        }
    }

    // 7. LÓGICA CONDICIONAL DE SEDE
    if (cargoSelect && sedeSelect) {
        cargoSelect.addEventListener('change', function () {
            const cargo = this.value;
            if (cargo === 'vendedor' || cargo === 'bodega') {
                sedeSelect.disabled = false;
                sedeSelect.parentElement.classList.remove('opacity-50'); // Si tuviera opacidad
            } else {
                sedeSelect.disabled = true;
                sedeSelect.value = '';
                sedeSelect.parentElement.classList.add('opacity-50');
            }
        });

        // Disparar inicialmente si ya hay un valor (ej: al recargar con errores)
        if (cargoSelect.value === 'vendedor' || cargoSelect.value === 'bodega') {
            sedeSelect.disabled = false;
        }
    }

    // 7.1 ÁREA OPERATIVA: solo para "Operativo". Deshabilitada, el select no viaja en el
    // formulario, así que un cargo distinto nunca manda un área vieja.
    const campoAreaOperativa = document.getElementById('campoAreaOperativa');
    const areaOperativaSelect = document.getElementById('areaOperativa');
    const avisoAreaCorte = document.getElementById('avisoAreaCorte');
    const actualizarAreaOperativa = () => {
        if (!cargoSelect || !campoAreaOperativa || !areaOperativaSelect) return;
        const esOperario = cargoSelect.value === 'operario';
        campoAreaOperativa.hidden = !esOperario;
        areaOperativaSelect.disabled = !esOperario;
        if (!esOperario) areaOperativaSelect.value = '';
        if (avisoAreaCorte) avisoAreaCorte.hidden = !(esOperario && areaOperativaSelect.value === 'corte');
    };
    cargoSelect?.addEventListener('change', actualizarAreaOperativa);
    areaOperativaSelect?.addEventListener('change', actualizarAreaOperativa);
    actualizarAreaOperativa();

    // 8. SECCIÓN DE PERMISOS SEGÚN CARGO
    const seccionPermisos        = document.getElementById('seccionPermisos');
    const permisosVendedor       = document.getElementById('permisosVendedor');
    const permisosAdministrativo = document.getElementById('permisosAdministrativo');
    const permisosBodega         = document.getElementById('permisosBodega');

    const mapaPermisos = {
        vendedor:       permisosVendedor,
        administrativo: permisosAdministrativo,
        bodega:         permisosBodega,
    };

    // Estado de permisos — debe declararse aquí para evitar TDZ cuando actualizarPermisos
    // se llama inmediatamente en el init de la página (antes del bloque 9 más abajo)
    const GH_PRIMARY_HOVER = '#E24C95';
    const GH_GRAY_BORDER   = '#E5E7EB';
    const _estadoGlobal = {};
    let   _accionesGlobal = null;
    const _panelIds = {
        administrativo: { pills: 'pillsAdministrativo', acciones: 'accionesAdministrativo', titulo: 'tituloAccionesAdmin',      toggle: 'toggleTodosAdmin',      checkboxes: 'checkboxesAccionesAdmin'      },
        vendedor:        { pills: 'pillsVendedor',        acciones: 'accionesVendedor',        titulo: 'tituloAccionesVendedor',   toggle: 'toggleTodosVendedor',   checkboxes: 'checkboxesAccionesVendedor'   },
        bodega:          { pills: 'pillsBodega',          acciones: 'accionesBodega',          titulo: 'tituloAccionesBodega',     toggle: 'toggleTodosBodega',     checkboxes: 'checkboxesAccionesBodega'     },
    };
    const _panelState = {
        administrativo: { cargado: false, activo: null },
        vendedor:        { cargado: false, activo: null },
        bodega:          { cargado: false, activo: null },
    };

    function actualizarPermisos(cargo) {
        Object.values(mapaPermisos).forEach(el => { if (el) el.style.display = 'none'; });

        const panel = mapaPermisos[cargo];
        if (panel && seccionPermisos) {
            seccionPermisos.style.display = 'block';
            panel.style.display = 'block';
            initPermisosPanel(cargo);
        } else if (seccionPermisos) {
            seccionPermisos.style.display = 'none';
        }
    }

    if (cargoSelect) {
        cargoSelect.addEventListener('change', function () { actualizarPermisos(this.value); });
        actualizarPermisos(cargoSelect.value);
    }

    // 9. PILLS DE PERMISOS — SISTEMA GENÉRICO (administrativo / vendedor / bodega)
    const GH_PRIMARY_SOFT = '#FDE7F2';

    function applyPillStyle(btn, isActive) {
        const hasPerms = (_estadoGlobal[btn.dataset.id] || new Set()).size > 0;
        btn.className = 'pill-admin inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all';
        if (isActive) {
            btn.style.cssText = `background:${GH_PRIMARY_HOVER};color:#fff;border:1px solid ${GH_PRIMARY_HOVER};box-shadow:0 2px 8px rgba(226,76,149,0.35);`;
        } else if (hasPerms) {
            btn.style.cssText = `background:${GH_PRIMARY_SOFT};color:${GH_PRIMARY_HOVER};border:1px solid ${GH_PRIMARY_HOVER};`;
        } else {
            btn.style.cssText = `background:${GH_GRAY_BORDER};color:#4B5563;border:1px solid ${GH_GRAY_BORDER};`;
        }
    }

    async function initPermisosPanel(tipo) {
        const state = _panelState[tipo];
        const ids   = _panelIds[tipo];
        if (!state || !ids) return;
        if (state.cargado) return;
        state.cargado = true;

        const pillsBox = document.getElementById(ids.pills);
        if (!pillsBox) return;
        pillsBox.innerHTML = '<span class="text-xs text-gray-400 italic">Cargando...</span>';

        try {
            // Cargar acciones una sola vez para todos los paneles
            if (!_accionesGlobal) {
                const resA = await fetch('/admin/json/permisos/acciones');
                _accionesGlobal = await resA.json();
            }

            const resR = await fetch(`/admin/json/permisos/recursos/${tipo}`);
            const recursos = await resR.json();

            const preloaded = window.__PERMISOS_EMPLEADO__ || [];
            recursos.forEach(r => {
                if (!_estadoGlobal[r.idRecurso]) {
                    _estadoGlobal[r.idRecurso] = new Set(
                        preloaded.filter(p => p.idRecurso === r.idRecurso).map(p => p.idAccion)
                    );
                }
            });

            renderPillsPanel(tipo, recursos);
        } catch (e) {
            pillsBox.innerHTML = '<span class="text-xs text-red-400">Error al cargar permisos</span>';
        }
    }

    function renderPillsPanel(tipo, recursos) {
        const ids = _panelIds[tipo];
        const box = document.getElementById(ids.pills);
        box.innerHTML = '';

        if (!recursos.length) {
            box.innerHTML = '<span class="text-xs text-gray-400 italic">Sin recursos configurados</span>';
            return;
        }

        recursos.forEach(r => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.id   = r.idRecurso;
            btn.dataset.tipo = tipo;
            btn.innerHTML = `<i class="fi-rr-layers" style="font-size:10px"></i> ${r.nombreRecurso}`;
            btn.addEventListener('click', () => onPillClick(btn, r, tipo));
            box.appendChild(btn);
            applyPillStyle(btn, false);
        });
    }

    function onPillClick(btn, recurso, tipo) {
        const ids       = _panelIds[tipo];
        const state     = _panelState[tipo];
        const accionesBox = document.getElementById(ids.acciones);

        if (state.activo === recurso.idRecurso) {
            state.activo = null;
            applyPillStyle(btn, false);
            accionesBox.style.display = 'none';
            return;
        }

        // Desactivar todos los pills del mismo panel
        document.querySelectorAll(`.pill-admin[data-tipo="${tipo}"]`).forEach(p => applyPillStyle(p, false));

        state.activo = recurso.idRecurso;

        // Pre-marcar READ la primera vez que se abre este pill
        if (_estadoGlobal[recurso.idRecurso].size === 0) {
            const readAccion = _accionesGlobal.find(a => a.nombreAccion.toUpperCase() === 'READ');
            if (readAccion) _estadoGlobal[recurso.idRecurso].add(readAccion.idAccion);
        }

        applyPillStyle(btn, true);

        document.getElementById(ids.titulo).textContent = recurso.nombreRecurso;
        renderCheckboxesPanel(tipo, recurso.idRecurso);
        accionesBox.style.display = 'block';
    }

    function syncTogglePanel(tipo, idRecurso) {
        const ids    = _panelIds[tipo];
        const toggle = document.getElementById(ids.toggle);
        if (!toggle) return;
        const total   = _accionesGlobal.length;
        const marcados = _estadoGlobal[idRecurso].size;
        toggle.checked       = marcados === total;
        toggle.indeterminate = marcados > 0 && marcados < total;
        toggle.style.accentColor = GH_PRIMARY_HOVER;
    }

    function renderCheckboxesPanel(tipo, idRecurso) {
        const ids = _panelIds[tipo];
        const box = document.getElementById(ids.checkboxes);
        box.innerHTML = '';
        const seleccionados = _estadoGlobal[idRecurso] || new Set();

        _accionesGlobal.forEach(accion => {
            const label = document.createElement('label');
            label.className = 'flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-100 bg-white hover:border-pink-200 hover:bg-pink-50 cursor-pointer transition-colors select-none';

            const input = document.createElement('input');
            input.type    = 'checkbox';
            input.value   = '1';
            input.checked = seleccionados.has(accion.idAccion);
            input.className = 'w-4 h-4 cursor-pointer';
            input.style.accentColor = GH_PRIMARY_HOVER;

            input.addEventListener('change', () => {
                if (input.checked) _estadoGlobal[idRecurso].add(accion.idAccion);
                else _estadoGlobal[idRecurso].delete(accion.idAccion);

                syncTogglePanel(tipo, idRecurso);

                const pillBtn = document.querySelector(`.pill-admin[data-id="${idRecurso}"]`);
                if (pillBtn) applyPillStyle(pillBtn, true);
            });

            const span = document.createElement('span');
            span.className = 'text-sm text-gray-700';
            span.textContent = accion.nombreAccion;

            label.appendChild(input);
            label.appendChild(span);
            box.appendChild(label);
        });

        const toggle = document.getElementById(ids.toggle);
        if (toggle) {
            toggle.onchange = () => {
                box.querySelectorAll('input[type="checkbox"]').forEach((cb, i) => {
                    cb.checked = toggle.checked;
                    const id = _accionesGlobal[i]?.idAccion;
                    if (id) {
                        if (toggle.checked) _estadoGlobal[idRecurso].add(id);
                        else _estadoGlobal[idRecurso].delete(id);
                    }
                });
                const pillBtn = document.querySelector(`.pill-admin[data-id="${idRecurso}"]`);
                if (pillBtn) applyPillStyle(pillBtn, true);
            };
            syncTogglePanel(tipo, idRecurso);
        }
    }

    // 10. ELIMINAR DOCUMENTOS (modo edición)
    document.querySelectorAll('.btn-delete-doc').forEach(btn => {
        btn.addEventListener('click', async function () {
            const idDoc  = this.dataset.id;
            const nombre = this.dataset.nombre;

            const confirm = await Swal.fire({
                icon: 'warning',
                title: '¿Eliminar documento?',
                text: `"${nombre}" se eliminará permanentemente.`,
                showCancelButton: true,
                confirmButtonColor: '#ef4444',
                cancelButtonColor: '#6b7280',
                confirmButtonText: 'Sí, eliminar',
                cancelButtonText: 'Cancelar',
            });
            if (!confirm.isConfirmed) return;

            try {
                const fd = new FormData();
                const res  = await fetch(`/admin/personal/documentos/eliminar/${idDoc}`, { method: 'POST', body: fd });
                const data = await res.json();
                if (data.success) {
                    this.closest('[data-doc-id]').remove();
                    Swal.fire({ icon: 'success', title: 'Eliminado', timer: 1200, showConfirmButton: false });
                } else {
                    throw new Error(data.mensaje);
                }
            } catch (e) {
                Swal.fire({ icon: 'error', title: 'Error', text: e.message });
            }
        });
    });

    // ── Cambiar estado del empleado ──────────────────────────────────────────────
    const btnCambiarEstado = document.getElementById('btnCambiarEstado');
    if (btnCambiarEstado && empleadoId) {
        const modal          = document.getElementById('modalEstadoEmpleado');
        const selectEstado   = document.getElementById('selectEstadoEmpleado');
        const btnConfirmar   = document.getElementById('btnConfirmarEstado');
        const txtConfirmar   = document.getElementById('txtConfirmarEstado');
        const btnCancelar    = document.getElementById('btnCancelarEstado');

        const estadoLabels = {
            activo:      'Reactivar Empleado',
            suspendido:  'Suspender Acceso',
            despedido:   'Marcar como Despedido',
            vacaciones:  'Enviar a Vacaciones',
            enfermedad:  'Registrar Incapacidad',
            licencia:    'Registrar Licencia',
            otro:        'Aplicar Otro Estado',
        };

        const abrirModal = () => {
            const estadoActual = form?.dataset.estadoActual || '';
            selectEstado.value = estadoActual;
            if (estadoActual) {
                btnConfirmar.disabled = false;
                txtConfirmar.textContent = estadoLabels[estadoActual] || estadoActual;
            } else {
                btnConfirmar.disabled = true;
                txtConfirmar.textContent = 'Selecciona una acción';
            }
            modal.classList.remove('hidden');
        };
        const cerrarModal = () => modal.classList.add('hidden');

        btnCambiarEstado.addEventListener('click', abrirModal);
        btnCancelar.addEventListener('click', cerrarModal);
        modal.addEventListener('click', (e) => { if (e.target === modal) cerrarModal(); });

        selectEstado.addEventListener('change', () => {
            const val = selectEstado.value;
            if (val) {
                btnConfirmar.disabled = false;
                txtConfirmar.textContent = estadoLabels[val] || val;
            } else {
                btnConfirmar.disabled = true;
                txtConfirmar.textContent = 'Selecciona una acción';
            }
        });

        btnConfirmar.addEventListener('click', async () => {
            const estado = selectEstado.value;
            if (!estado) return;
            cerrarModal();

            const { isConfirmed } = await Swal.fire({
                icon: 'warning',
                title: '¿Confirmas el cambio?',
                html: `El empleado quedará como <strong>${estadoLabels[estado] || estado}</strong>.<br>
                       <small class="text-gray-500">${estado !== 'activo' ? 'Se bloqueará el acceso al sistema.' : 'Se restaurará el acceso al sistema.'}</small>`,
                showCancelButton: true,
                confirmButtonColor: '#ef4444',
                confirmButtonText: 'Sí, confirmar',
                cancelButtonText: 'Cancelar',
            });

            if (!isConfirmed) return;

            try {
                const response = await fetch(`/admin/personal/estado/${empleadoId}`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ estado }),
                });

                if (!response.headers.get('content-type')?.includes('application/json')) {
                    window.location.href = '/admin/login';
                    return;
                }

                const data = await response.json();
                if (data.success) {
                    await Swal.fire({
                        icon: 'success',
                        title: '¡Estado actualizado!',
                        text: data.mensaje,
                        timer: 2000,
                        showConfirmButton: false,
                    });
                    window.location.reload();
                } else {
                    throw new Error(data.mensaje);
                }
            } catch (e) {
                Swal.fire({ icon: 'error', title: 'Error', text: e.message });
            }
        });
    }

    // Tab switching for employee edit form
    const tabBtns = document.querySelectorAll('.tab-emp-btn');
    if (tabBtns.length) {
        let statsLoaded = false;

        const cargarStatsEmpleado = async () => {
            if (statsLoaded) return;
            const form = document.getElementById('formularioEmpleado');
            const idEmpleado = form?.dataset.empleadoId;
            if (!idEmpleado) return;

            const fmtCOP = n => '$' + Math.round(n).toLocaleString('es-CO');

            try {
                const r    = await fetch(`/admin/api/personal/${idEmpleado}/stats-mes`);
                const data = await r.json();
                if (!data.success) return;

                const elVentas   = document.getElementById('stat-emp-ventas');
                const elFacturas = document.getElementById('stat-emp-facturas');
                const elTicket   = document.getElementById('stat-emp-ticket');
                const elProds    = document.getElementById('stat-emp-productos');

                if (elVentas)   elVentas.textContent   = fmtCOP(data.totalVendido);
                if (elFacturas) elFacturas.textContent  = data.nroFacturas;
                if (elTicket)   elTicket.textContent    = fmtCOP(data.ticketPromedio);

                if (elProds) {
                    if (!data.topProductos.length) {
                        elProds.innerHTML = '<p class="text-xs text-slate-300 text-center py-4">Sin ventas este mes.</p>';
                    } else {
                        const maxUnidades = Math.max(...data.topProductos.map(p => p.unidades), 1);
                        elProds.innerHTML = data.topProductos.map((p, i) => {
                            const pct = Math.round((p.unidades / maxUnidades) * 100);
                            const medals = ['🥇','🥈','🥉','4','5'];
                            return `
                            <div class="flex items-center gap-3">
                                <span class="text-sm w-5 text-center flex-shrink-0">${medals[i]}</span>
                                <div class="flex-1 min-w-0">
                                    <p class="text-xs font-semibold text-slate-700 truncate">${tc(p.nombreProducto)}</p>
                                    <div class="mt-0.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <div class="h-full rounded-full transition-all duration-700" style="width:${pct}%;background-color:#EC5FA3"></div>
                                    </div>
                                </div>
                                <span class="text-[10px] text-slate-400 flex-shrink-0 text-right">
                                    ${p.unidades} uds<br>
                                    <span class="text-gh-primaryHover font-bold">${fmtCOP(p.totalProducto)}</span>
                                </span>
                            </div>`;
                        }).join('');
                    }
                }

                statsLoaded = true;
            } catch (_) {}
        };

        tabBtns.forEach(btn => {
            btn.addEventListener('click', function () {
                const target = this.dataset.tab;
                tabBtns.forEach(b => {
                    b.classList.remove('border-pink-500', 'text-pink-600', 'font-semibold');
                    b.classList.add('border-transparent', 'text-gray-400', 'font-medium');
                });
                this.classList.add('border-pink-500', 'text-pink-600', 'font-semibold');
                this.classList.remove('border-transparent', 'text-gray-400', 'font-medium');
                document.getElementById('panelDatosEmp').style.display = target === 'datos' ? '' : 'none';
                document.getElementById('panelStatsEmp').style.display = target === 'stats' ? '' : 'none';
                if (target === 'stats') cargarStatsEmpleado();
            });
        });
    }

})();
