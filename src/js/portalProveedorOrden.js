import { adminSSE } from './sseCompartido.js';

// Tarjeta "Portal del proveedor" del detalle de una orden de compra
// (views/administrador/produccion/ordenCompraDetalle.pug). Envía o reenvía el enlace y lo
// desactiva. Las reglas las decide el servidor (helpers/portalProveedor.js); acá solo se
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

    const { idOrden, numero, correo, reenvio } = card.dataset;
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

    const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // El enlace solo se puede ver ahora: en la base queda su huella, no el enlace.
    const mostrarEnlace = (data) => Swal.fire({
        icon: data.enviado ? 'success' : 'warning',
        title: data.enviado ? 'Enlace enviado' : 'El correo no salió',
        html: `<p class="text-sm text-slate-600 mb-3">${escapar(data.mensaje)}</p>
               <p class="text-xs text-slate-400 mb-1 text-left">Si el proveedor lo pide por WhatsApp, cópialo ahora: después no se vuelve a mostrar.</p>
               <div class="flex gap-2">
                   <input id="enlace-portal" readonly class="field-text text-xs flex-1" value="${escapar(data.url)}">
                   <button type="button" id="copiar-enlace-portal" class="btn btn-secondary btn-sm text-xs">Copiar</button>
               </div>`,
        confirmButtonText: 'Listo',
        confirmButtonColor: '#E24C95',
        didOpen: () => {
            document.getElementById('copiar-enlace-portal').addEventListener('click', async (ev) => {
                const campo = document.getElementById('enlace-portal');
                try { await navigator.clipboard.writeText(campo.value); } catch { campo.select(); document.execCommand('copy'); }
                ev.currentTarget.textContent = 'Copiado';
            });
        }
    });

    document.getElementById('btn-enviar-portal')?.addEventListener('click', async () => {
        const esReenvio = reenvio === '1';
        const { isConfirmed, value } = await Swal.fire({
            title: esReenvio ? `¿Reenviar el enlace de ${numero}?` : `¿Enviar ${numero} al proveedor?`,
            html: `Le llega un correo a <strong>${escapar(correo)}</strong> con un enlace personal para ver la orden.`
                + (esReenvio ? '<br><br>El enlace anterior deja de servir.' : ''),
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: esReenvio ? 'Reenviar' : 'Enviar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#E24C95',
            showLoaderOnConfirm: true,
            allowOutsideClick: () => !Swal.isLoading(),
            preConfirm: async () => {
                try { return await enviarJson('enviar'); } catch (e) { Swal.showValidationMessage(e.message); return false; }
            }
        });
        if (!isConfirmed || !value) return;
        await mostrarEnlace(value);
        window.location.reload();
    });

    document.getElementById('btn-revocar-portal')?.addEventListener('click', async () => {
        const { isConfirmed } = await Swal.fire({
            title: '¿Desactivar el enlace?',
            html: 'El proveedor ya no podrá abrir la orden con ese enlace. Puedes enviarle uno nuevo cuando quieras.',
            icon: 'warning',
            input: 'textarea',
            inputLabel: 'Motivo',
            inputPlaceholder: 'Por qué se desactiva',
            inputAttributes: { maxlength: String(motivoMax) },
            showCancelButton: true,
            confirmButtonText: 'Desactivar',
            cancelButtonText: 'Cancelar',
            confirmButtonColor: '#ec4899',
            showLoaderOnConfirm: true,
            allowOutsideClick: () => !Swal.isLoading(),
            preConfirm: async (texto) => {
                const motivo = String(texto || '').trim();
                if (motivo.length < 3) { Swal.showValidationMessage('Escribe el motivo.'); return false; }
                if (motivo.length > motivoMax) { Swal.showValidationMessage(`Máximo ${motivoMax} caracteres.`); return false; }
                try { return await enviarJson('revocar', { motivo }); } catch (e) { Swal.showValidationMessage(e.message); return false; }
            }
        });
        if (!isConfirmed) return;
        await Swal.fire({ icon: 'success', title: 'Enlace desactivado', timer: 1300, showConfirmButton: false });
        window.location.reload();
    });
})();
