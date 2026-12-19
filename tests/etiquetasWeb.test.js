// Etiquetas de marketing de la tienda web: se pegan tal como las entregan Google y Meta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerEtiquetaWeb } from '../helpers/etiquetasWeb.js';

const PIXEL_META = `<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){};}(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '123');
</script>
<noscript><img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=123&ev=PageView&noscript=1"/></noscript>
<!-- End Meta Pixel Code -->`;

const GTAG = `<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('config', 'G-X');
</script>`;

test('acepta el código tal como lo entregan Meta y Google', () => {
    for (const script of [PIXEL_META, GTAG]) {
        const { datos, error } = leerEtiquetaWeb({ nombre: 'Etiqueta', script, tipo: 'meta', posicion: 'header', activo: 'true' });
        assert.equal(error, undefined);
        assert.equal(datos.script, script.trim());
        assert.equal(datos.posicion, 'header');
        assert.equal(datos.activo, true);
    }
});

test('acepta JavaScript suelto, también con comparaciones', () => {
    assert.equal(leerEtiquetaWeb({ nombre: 'GTM', script: 'for(var i=0;i<a.length;i++){}' }).error, undefined);
});

test('rechaza HTML que no es de seguimiento', () => {
    assert.ok(leerEtiquetaWeb({ nombre: 'x', script: '<div>hola</div>' }).error);
    assert.ok(leerEtiquetaWeb({ nombre: 'x', script: '<script>a()</script><div>x</div>' }).error);
});

test('exige nombre y normaliza tipo y posición desconocidos', () => {
    assert.ok(leerEtiquetaWeb({ script: 'a()' }).error);
    const { datos } = leerEtiquetaWeb({ nombre: '  x  ', tipo: 'tiktok', posicion: 'arriba' });
    assert.deepEqual(datos, { nombre: 'x', tipo: 'otro', script: null, activo: false, posicion: 'body' });
});
