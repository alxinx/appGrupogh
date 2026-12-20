import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prendasDeLote, piezasDeLote, rolloCortado } from '../helpers/prendasCortadas.js';

// La cuenta de prendas de un lote en el tablero de lo cortado (admin/procesos).
// Receta: un body lleva 1 frente y 2 mangas por prenda; el trazo coloca 2 frentes y 4 mangas
// por capa en talla S → 2 prendas por capa.
const ref = {
    prendasPorCapa: { S: 2 }, faltanPiezas: false,
    piezas: [
        { idPieza: 1, nombre: 'FRENTE', talla: 'S', colocadas: 2, porPrenda: 1 },
        { idPieza: 2, nombre: 'MANGA', talla: 'S', colocadas: 4, porPrenda: 2 }
    ]
};

test('sin piezas anotadas, da lo del trazo: prendas por capa × capas', () => {
    assert.deepEqual(prendasDeLote(ref, [{ capas: 10, sacadas: null }, { capas: 5, sacadas: null }]), { S: 30 });
});

test('con el despiece anotado, cuenta las prendas completas que dan las piezas', () => {
    // 10 capas: se esperaban 20 frentes y 40 mangas; salieron 19 frentes y 37 mangas → 18 prendas.
    const sacadas = new Map([[1, 19], [2, 37]]);
    assert.deepEqual(prendasDeLote(ref, [{ capas: 10, sacadas }]), { S: 18 });
});

test('un rollo anotado y otro sin anotar: el segundo aporta lo del trazo', () => {
    const sacadas = new Map([[1, 19], [2, 40]]);
    // Frentes 19 + 10 = 29; mangas 40 + 20 = 60 → 29 prendas (las limita el frente).
    assert.deepEqual(prendasDeLote(ref, [{ capas: 10, sacadas }, { capas: 5, sacadas: null }]), { S: 29 });
});

test('si al trazo le faltan piezas de la prenda, no salen prendas completas', () => {
    assert.deepEqual(prendasDeLote({ ...ref, faltanPiezas: true }, [{ capas: 10, sacadas: null }]), {});
});

// Decidido con el dueño el 2026-12-19: un rollo pasa a "Cortadas" en cuanto el cortador guarda
// sus piezas, sin esperar a que la orden se registre en el panel.
test('un rollo está cortado al guardar sus piezas o al registrarse la orden', () => {
    assert.equal(rolloCortado({ piezasRegistradasEn: null }, { estado: 'borrador' }), false);
    assert.equal(rolloCortado({ piezasRegistradasEn: new Date() }, { estado: 'borrador' }), true);
    assert.equal(rolloCortado({ piezasRegistradasEn: null }, { estado: 'cortada' }), true);
});

test('las piezas de un lote: las anotadas de un rollo y las del trazo del otro', () => {
    const sacadas = new Map([[1, 19], [2, 37]]);
    assert.deepEqual(piezasDeLote(ref, [{ capas: 10, sacadas }, { capas: 5, sacadas: null }]), [
        { nombre: 'FRENTE', talla: 'S', cantidad: 19 + 10 },
        { nombre: 'MANGA', talla: 'S', cantidad: 37 + 20 }
    ]);
});
