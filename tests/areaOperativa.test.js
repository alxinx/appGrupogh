import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararBaseDePrueba, cerrarBase } from './bdPrueba.js';
import { rolDeCargo, validarDatosEmpleado, AREAS_OPERATIVAS } from '../helpers/empleados.js';
import { redireccion } from '../helpers/redireccion.js';

// Área operativa de un empleado (decidido con el dueño el 2026-12-01): un operario elige
// corte, confección o despacho, y solo corte recibe acceso, por el portal del operador.

before(prepararBaseDePrueba);
after(cerrarBase);

const empleadoBase = {
    PrimerNombre: 'Ana', PrimerApellido: 'Pérez', TipoDocumento: 'CC', NumeroDocumento: '1020304050',
    emailEmpleado: 'ana.perez@ejemplo.co', fechaIngreso: '2026-12-01', fechaNacimiento: '1995-01-01',
    tipoContrato: '1', departamentoSelect: '05', ciudadSelect: '05001'
};

test('las áreas operativas son corte, confección y despacho', () => {
    assert.deepEqual(AREAS_OPERATIVAS, ['corte', 'confeccion', 'despacho']);
});

test('solo el operario de corte tiene acceso, con rol OPERADOR', () => {
    assert.equal(rolDeCargo('operario', 'corte'), 'OPERADOR');
    assert.equal(rolDeCargo('operario', 'confeccion'), null);
    assert.equal(rolDeCargo('operario', 'despacho'), null);
    assert.equal(rolDeCargo('operario', null), null);
    assert.equal(rolDeCargo('operario', 'constructor'), null);
    // Los demás cargos siguen igual, tengan o no un área de sobra.
    assert.equal(rolDeCargo('vendedor'), 'STORE');
    assert.equal(rolDeCargo('administrativo', 'corte'), 'ADMIN');
    assert.equal(rolDeCargo('otro', 'corte'), null);
});

test('el operador entra a su portal', () => {
    assert.equal(redireccion('OPERADOR'), '/operador/inicio');
});

test('un operario sin área (o con una inventada) no pasa la validación', async () => {
    const sinArea = await validarDatosEmpleado({ ...empleadoBase, cargo: 'operario' });
    assert.ok(sinArea.errores?.areaOperativa);
    const inventada = await validarDatosEmpleado({ ...empleadoBase, cargo: 'operario', areaOperativa: 'pintura' });
    assert.ok(inventada.errores?.areaOperativa);
});

test('el área se guarda solo para un operario', async () => {
    const corte = await validarDatosEmpleado({ ...empleadoBase, cargo: 'operario', areaOperativa: 'corte' });
    assert.equal(corte.errores, undefined);
    assert.equal(corte.datos.areaOperativa, 'corte');

    // Un administrativo que llega con un área de sobra (un POST armado a mano) la pierde.
    const admin = await validarDatosEmpleado({ ...empleadoBase, cargo: 'administrativo', areaOperativa: 'corte' });
    assert.equal(admin.errores, undefined);
    assert.equal(admin.datos.areaOperativa, null);
});
