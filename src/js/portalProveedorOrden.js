import { adminSSE } from './sseCompartido.js';
import { opcionesConfirmacion, cabeceraConfirmacion, avisoConfirmacion } from './modalConfirmacion.js';
import { escaparHtml as esc } from './escaparHtml.js';

// Tarjeta "Portal del proveedor" del detalle de una orden de compra
// (views/administrador/produccion/ordenCompraDetalle.pug). Envía o reenvía el enlace (al correo
// de la ficha o a otro, solo para esta orden), lo copia y lo desactiva. Las reglas las decide el servidor (helpers/portalProveedor.js); acá solo se
// revisa la forma del motivo antes de mandarlo, y el servidor lo vuelve a revisar.
// También avisa en vivo cuando el proveedor envía su despacho (CLAUDE.md §13).
(function () {
    const aviso = document.getElementById('aviso-despacho');
    const idOrdenPagina = document.getElementById('form-orden-detalle')?.dataset.idOrden;
    if (aviso && idOrdenPagina) {
        document.getElementById('btn-ver-despacho')?.addEventListener('click', () => window.location.reload());
        adminSSE().on('despacho_proveedor', (e) => {
            try {
                const data = JSON.parse(e.data);
                if (data.idOrdenCompra !== idOrdenPagina) return;
                document.getElementById('aviso-despacho-texto').textContent = `${data.proveedor} acaba de enviar su despacho: ${data.resumen}.`;
                aviso.classList.remove('hidden');
            } catch { /* evento mal formado: el operador lo ve al recargar */ }
        });
    }
})();

(function () {
    const card = document.getElementById('card-portal');
    if (!card) return;

    // Las ventanas son las del panel (modalConfirmacion.js, CLAUDE.md §4.1.2): cabecera tintada,
    // detalle en filas, aviso, campo y botones "Volver" + acción.
    const { idOrden, numero, proveedor, correo, enviadoA, reenvio } = card.dataset;
    const motivoMax = Number(card.dataset.motivoMax) || 300;
    const base = `/admin/insumos/compra/${encodeURIComponent(idOrden)}/portal`;

    const enviarJson = async (ruta, cuerpo) => {
        const r = await fetch(`${base}/${ruta}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cuerpo || {})
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.success) throw new Error(data.mensaje || 'No se pudo completar la acción.');
        return data;
    };

    const contexto = `${esc(numero)} · ${esc(proveedor)}`;

    // El enlace en un campo de solo lectura con su botón de copiar (después de enviar, o
    // cuando el navegador no deja copiar directo).
    const ventanaEnlace = ({ variante, icono, badge, texto, url }) => Swal.fire(opcionesConfirmacion({
        variante,
        html: `
            <div class="gh-conf-html">
                ${cabeceraConfirmacion({ icono, badge, contexto })}
                <div class="gh-conf-aviso"><i class="fi fi-rr-info"></i><span>${esc(texto)}</span></div>
                <p class="gh-conf-campo-label">Enlace del proveedor</p>
                <div class="gh-conf-campo" style="display:flex;gap:.5rem">
                    <input id="enlace-portal" readonly class="gh-conf-input" style="font-size:.75rem" value="${esc(url)}">
                    <button type="button" id="copiar-enlace-portal" class="gh-conf-btn gh-conf-cancelar" style="flex:0 0 auto;padding:0 1rem">Copiar</button>
                </div>
                <p class="gh-conf-estado" style="color:#64748B">Si el proveedor lo pide por WhatsApp, cópialo aquí o después con "Copiar enlace".</p>
            </div>`,
        showCancelButton: false,
        confirmButtonText: 'Listo',
        didOpen: () => {
            const campo = document.getElementById('enlace-portal');
            campo.select();
            document.getElementById('copiar-enlace-portal').addEventListener('click', async (ev) => {
                try { await navigator.clipboard.writeText(campo.value); } catch { campo.select(); document.execCommand('copy'); }
                ev.currentTarget.textContent = 'Copiado';
            });
        }
    }));

    // ── Copiar enlace: el mismo que le llegó al proveedor (el servidor lo guarda cifrado) ──
    // Safari solo deja escribir al portapapeles dentro del clic: se le entrega la PROMESA del
    // enlace (ClipboardItem) en vez de esperar la respuesta y escribir después. Si el navegador
    // no deja copiar, el enlace se muestra para copiarlo a mano.
    const btnCopiar = document.getElementById('btn-copiar-portal');
    btnCopiar?.addEventListener('click', async () => {
        const texto = btnCopiar.querySelector('[data-texto]');
        btnCopiar.disabled = true;
        const pedido = enviarJson('copiar').then(d => d.url);
        try {
            if (window.ClipboardItem && navigator.clipboard?.write) {
                await navigator.clipboard.write([new ClipboardItem({ 'text/plain': pedido.then(u => new Blob([u], { type: 'text/plain' })) })]);
            } else {
                await navigator.clipboard.writeText(await pedido);
            }
            texto.textContent = 'Enlace copiado';
            setTimeout(() => { texto.textContent = 'Copiar enlace'; }, 2200);
        } catch {
            let url;
            try { url = await pedido; } catch (e) {
                await avisoConfirmacion({ variante: 'egreso', icono: 'fi-rr-exclamation', badge: 'No se pudo copiar', contexto: e.message });
                return;
            }
            await ventanaEnlace({ variante: 'neutro', icono: 'fi-rr-copy-alt', badge: 'Copia el enlace', texto: 'El navegador no dejó copiarlo solo: cópialo desde aquí.', url });
        } finally {
            btnCopiar.disabled = false;
        }
    });

    // ── Enviar o reenviar ──────────────────────────────────────────────────────────────
    // El correo viene con el de la ficha y se puede cambiar para ESTE envío (la ficha del
    // proveedor no cambia). El servidor lo valida y lo deja en el historial.
    const RE_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const CORREO_ID = 'portal-correo';
    document.getElementById('btn-enviar-portal')?.addEventListener('click', async () => {
        const esReenvio = reenvio === '1';
        const { isConfirmed, value } = await Swal.fire(opcionesConfirmacion({
            variante: 'neutro',
            html: `
                <div class="gh-conf-html">
                    ${cabeceraConfirmacion({ icono: 'fi-rr-paper-plane', badge: esReenvio ? 'Reenviar enlace' : 'Enviar al proveedor', contexto })}
                    <dl class="gh-conf-detalle">
                        <div class="gh-conf-fila"><dt>Orden</dt><dd>${esc(numero)}</dd></div>
                        <div class="gh-conf-fila"><dt>Proveedor</dt><dd>${esc(proveedor)}</dd></div>
                        ${esReenvio && enviadoA ? `<div class="gh-conf-fila"><dt>Último envío</dt><dd>${esc(enviadoA)}</dd></div>` : ''}
                    </dl>
                    <div class="gh-conf-aviso${esReenvio ? ' gh-conf-aviso--alerta' : ''}"><i class="fi ${esReenvio ? 'fi-rr-link-slash' : 'fi-rr-info'}"></i>
                        <span>Le llega un correo con un enlace personal para ver la orden y registrar su despacho.${esReenvio ? ' El enlace anterior deja de servir.' : ''}</span></div>
                    <p class="gh-conf-campo-label">Correo al que se envía *</p>
                    <div class="gh-conf-campo"><input id="${CORREO_ID}" type="email" class="gh-conf-input" maxlength="150" autocomplete="off" placeholder="correo@proveedor.com" value="${esc(correo || '')}"></div>
                    <p class="gh-conf-estado" style="color:#64748B">Si lo cambias, solo se usa para esta orden: la ficha del proveedor no cambia.</p>
                </div>`,
            showCancelButton: true,
            confirmButtonText: esReenvio ? 'Reenviar enlace' : 'Enviar enlace',
            cancelButtonText: 'Volver',
            showLoaderOnConfirm: true,
            allowOutsideClick: () => !Swal.isLoading(),
            didOpen: () => document.getElementById(CORREO_ID)?.focus(),
            preConfirm: async () => {
                const destino = String(document.getElementById(CORREO_ID)?.value || '').trim();
                if (!RE_CORREO.test(destino) || destino.length > 150) { Swal.showValidationMessage('Escribe un correo válido.'); return false; }
                try { return await enviarJson('enviar', { correo: destino }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
            }
        }));
        if (!isConfirmed || !value) return;
        await ventanaEnlace(value.enviado
            ? { variante: 'ingreso', icono: 'fi-rr-check', badge: 'Enlace enviado', texto: value.mensaje, url: value.url }
            : { variante: 'egreso', icono: 'fi-rr-exclamation', badge: 'El correo no salió', texto: value.mensaje, url: value.url });
        window.location.reload();
    });

    // ── Desactivar el enlace (motivo obligatorio, queda en el historial) ─────────────────
    const MOTIVO_ID = 'portal-motivo';
    document.getElementById('btn-revocar-portal')?.addEventListener('click', async () => {
        const { isConfirmed } = await Swal.fire(opcionesConfirmacion({
            variante: 'egreso',
            html: `
                <div class="gh-conf-html">
                    ${cabeceraConfirmacion({ icono: 'fi-rr-link-slash', badge: 'Desactivar enlace', contexto })}
                    <dl class="gh-conf-detalle">
                        ${enviadoA ? `<div class="gh-conf-fila"><dt>Enviado a</dt><dd>${esc(enviadoA)}</dd></div>` : ''}
                    </dl>
                    <div class="gh-conf-aviso gh-conf-aviso--alerta"><i class="fi fi-rr-exclamation"></i>
                        <span>El proveedor ya no podrá abrir la orden con ese enlace. Puedes enviarle uno nuevo cuando quieras.</span></div>
                    <p class="gh-conf-campo-label">Motivo *</p>
                    <div class="gh-conf-campo"><textarea id="${MOTIVO_ID}" class="gh-conf-input" rows="3" maxlength="${motivoMax}" placeholder="Por qué se desactiva"></textarea></div>
                    <p class="gh-conf-estado" style="color:#64748B">Queda en el historial de la orden.</p>
                </div>`,
            showCancelButton: true,
            confirmButtonText: 'Desactivar enlace',
            cancelButtonText: 'Volver',
            showLoaderOnConfirm: true,
            allowOutsideClick: () => !Swal.isLoading(),
            didOpen: () => document.getElementById(MOTIVO_ID)?.focus(),
            preConfirm: async () => {
                const motivo = String(document.getElementById(MOTIVO_ID)?.value || '').trim();
                if (motivo.length < 3) { Swal.showValidationMessage('Escribe el motivo.'); return false; }
                if (motivo.length > motivoMax) { Swal.showValidationMessage(`Máximo ${motivoMax} caracteres.`); return false; }
                try { return await enviarJson('revocar', { motivo }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
            }
        }));
        if (!isConfirmed) return;
        await avisoConfirmacion({ variante: 'ingreso', icono: 'fi-rr-check', badge: 'Enlace desactivado', contexto: `${numero}: el proveedor ya no puede abrirlo.` });
        window.location.reload();
    });
})();
