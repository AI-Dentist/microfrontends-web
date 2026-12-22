import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groups, activeLink } from '../src/workspace-nav.mjs';

const shellSource = readFileSync(new URL('../src/bootstrap.ts', import.meta.url), 'utf8');

test('workspace navigation contains the requested real routes', () => {
  assert.deepEqual(groups.map(group => [group.label, group.links.map(link => [link.label, link.path])]), [
    ['Resumen', [['Resumen', '/erp/dashboard'], ['Indicadores', '/erp/kpis']]],
    ['Finanzas', [['Cobros', '/erp/billing']]],
    ['Pacientes y catálogos', [['Pacientes', '/erp/catalogs/patients'], ['Médicos y consultorios', '/erp/catalogs/doctors'], ['Aranceles', '/erp/catalogs/services'], ['Empresa y seguridad', '/erp/catalogs/company']]],
    ['Operaciones', [['Agenda', '/operations/citas'], ['Horarios', '/operations/horarios'], ['Inventario', '/operations/stock']]],
    ['Clínica', [['Consultas', '/clinical/consultas'], ['Historias clínicas', '/clinical/consulta'], ['Odontograma', '/clinical/odontograma'], ['Estudios', '/clinical/estudios']]],
    ['Inteligencia', [['Agente y reportes', '/erp/agent-console'], ['Supervisor de negocio', '/erp/supervisor']]],
    ['Sin conexión', [['Trabajo sin conexión', '/offline/erp']]],
  ]);
  const icons = groups.flatMap(group => group.links.map(link => link.icon));
  assert.equal(new Set(icons).size, icons.length);
});

test('the supervisor has a distinct ADMIN link in the hosted menu', () => {
  assert.equal(activeLink('/erp/supervisor')?.label, 'Supervisor de negocio');
  assert.equal(activeLink('/erp/agent-console')?.label, 'Agente y reportes');
  assert.ok(shellSource.includes("@if (link.path !== '/erp/supervisor' || auth.state().roles.includes('ADMIN'))"));
});

test('active link uses longest segment prefix and ignores query and fragment', () => {
  assert.equal(activeLink('/clinical/consultas/123?x=1#details')?.label, 'Consultas');
  assert.equal(activeLink('/clinical/consulta/123')?.label, 'Historias clínicas');
  assert.equal(activeLink('/clinical/consultas-extra'), undefined);
  assert.equal(activeLink('/unknown'), undefined);
});

test('Shell template isolates the mobile drawer from the background and provides a close button', () => {
  for (const tag of ['<a class="skip-link"', '<header class="topbar"', '<main id="main"']) {
    const start = shellSource.indexOf(tag);
    assert.ok(start >= 0, tag);
    assert.match(shellSource.slice(start, shellSource.indexOf('>', start)), /\[attr\.inert\]="drawerOpen\(\) \? '' : null"/, tag);
  }
  assert.match(shellSource, /<aside\b[^>]*\[attr\.aria-modal\]="drawerOpen\(\) \? 'true' : null"/);
  assert.match(shellSource, /<button #drawerClose\b[^>]*aria-label="Cerrar menú"/);
});

test('login template keeps the offline ERP route reachable when the identity provider is unreachable', () => {
  const login = shellSource.slice(shellSource.indexOf('<div class="login-layout">'), shellSource.indexOf('class Login'));
  assert.match(login, /<\/section>\s*<\/div>/);
  assert.match(login, /<p class="login-offline"><a routerLink="\/offline\/erp">Trabajo sin conexión<\/a><\/p>\s*<\/section>/);
  assert.match(shellSource, /@Component\(\{ standalone: true, imports: \[RouterLink\], template: `\s*<div class="login-layout">/);
});

test('public home template offers the offline ERP route to signed-out users', () => {
  const home = shellSource.slice(shellSource.indexOf('@Component'), shellSource.indexOf('class Home'));
  assert.match(home, /@if \(!auth\.authenticated\(\)\)\s*\{\s*<p><a routerLink="\/offline\/erp">Trabajo sin conexión<\/a><\/p>/);
});
