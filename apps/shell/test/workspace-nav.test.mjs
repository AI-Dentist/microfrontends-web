import test from 'node:test';
import assert from 'node:assert/strict';
import { groups, activeLink } from '../src/workspace-nav.mjs';

test('workspace navigation contains the requested real routes', () => {
  assert.deepEqual(groups.map(group => [group.label, group.links.map(link => [link.label, link.path])]), [
    ['Resumen', [['Resumen', '/erp/dashboard'], ['Indicadores', '/erp/kpis']]],
    ['Finanzas', [['Cobros', '/erp/billing']]],
    ['Pacientes y catálogos', [['Pacientes', '/erp/catalogs/patients'], ['Médicos y consultorios', '/erp/catalogs/doctors'], ['Aranceles', '/erp/catalogs/services'], ['Empresa y seguridad', '/erp/catalogs/company']]],
    ['Operaciones', [['Agenda', '/operations/citas'], ['Horarios', '/operations/horarios'], ['Inventario', '/operations/stock']]],
    ['Clínica', [['Atención clínica', '/clinical/consultas'], ['Historias clínicas', '/clinical/consulta'], ['Odontograma', '/clinical/odontograma'], ['Estudios', '/clinical/estudios']]],
    ['Inteligencia', [['Agente y reportes', '/erp/agent-console']]],
    ['Sin conexión', [['Trabajo sin conexión', '/offline/erp']]],
  ]);
  const icons = groups.flatMap(group => group.links.map(link => link.icon));
  assert.equal(new Set(icons).size, icons.length);
});

test('active link uses longest segment prefix and ignores query and fragment', () => {
  assert.equal(activeLink('/clinical/consultas/123?x=1#details')?.label, 'Atención clínica');
  assert.equal(activeLink('/clinical/consulta/123')?.label, 'Historias clínicas');
  assert.equal(activeLink('/clinical/consultas-extra'), undefined);
  assert.equal(activeLink('/unknown'), undefined);
});
