import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { UniqueConstraintError } from 'sequelize';
import { prepararBaseDePrueba, cerrarBase, llamar } from './bdPrueba.js';
import { Material } from '../models/index.js';
import { validarInsumo, erroresDuplicadoMaterial } from '../helpers/insumos.js';
import { nombreInsumoOcupado } from '../controller/produccionController.js';

// El nombre de un material es único (CLAUDE.md §6.1, índice uq_material_nombre): sin
// distinguir mayúsculas ni tildes, y con los espacios repetidos juntados antes de guardar.

before(prepararBaseDePrueba);
after(cerrarBase);

const crear = (codigoMaterial, nombre) => Material.create({ codigoMaterial, nombre, tipo: 'insumo', unidadConsumo: 'unidad' });
const choque = async (promesa) => {
    try { await promesa; } catch (e) { return e; }
    assert.fail('debía rechazarse por repetido');
};

test('dos materiales no se llaman igual, aunque cambien mayúsculas o tildes', async () => {
    const primero = await crear('8101', 'Tela Algodón Única');
    const e = await choque(crear('8102', 'tela algodon única'));
    assert.ok(e instanceof UniqueConstraintError);
    assert.deepEqual(Object.keys(erroresDuplicadoMaterial(e, { nombre: 'tela algodon única', codigoMaterial: '8102' })), ['nombre']);

    // Un código repetido sigue señalando el código, no el nombre.
    const e2 = await choque(crear('8101', 'Otro Nombre Distinto'));
    assert.deepEqual(Object.keys(erroresDuplicadoMaterial(e2, { nombre: 'Otro Nombre Distinto', codigoMaterial: '8101' })), ['codigoMaterial']);

    // La consulta del formulario lo ve ocupado, salvo para el propio material al editarlo.
    const ocupado = await llamar(nombreInsumoOcupado, { query: { nombre: '  TELA   algodon única ' } });
    assert.equal(ocupado.body.existe, true);
    const propio = await llamar(nombreInsumoOcupado, { query: { nombre: 'Tela Algodón Única', excluir: primero.idMaterial } });
    assert.equal(propio.body.existe, false);
});

test('el nombre se guarda recortado y con un solo espacio entre palabras', () => {
    const { datos } = validarInsumo({ codigoMaterial: '8103', nombre: '  Licra    negra  ', tipo: 'insumo', unidadConsumo: 'unidad' });
    assert.equal(datos.nombre.toLowerCase(), 'licra negra');
});
