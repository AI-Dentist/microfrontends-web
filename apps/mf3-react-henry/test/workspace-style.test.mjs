import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('clinical workspace styling is scoped to the app root and light only', () => {
  const tokens = read('styles/workspace-tokens.css');
  const theme = read('styles/theme.css');
  const layer = read('styles/workspace.css');
  assert.match(tokens, /^\.ws-clinical\s*\{/);
  assert.match(theme, /@import '\.\/workspace-tokens\.css'/);
  assert.doesNotMatch(theme, /prefers-color-scheme:\s*dark/);
  for (const css of [theme, layer]) assert.doesNotMatch(css, /(?:^|})\s*(?:html|body|:root)\b/m);
  assert.match(read('App.jsx'), /import '\.\/styles\/workspace\.css'/);
});

test('hosted mode renders a page heading instead of the standalone header and footer', () => {
  const app = read('App.jsx');
  assert.match(app, /app-container ws-clinical\$\{remoteContext \? ' hosted' : ''\}/);
  assert.match(app, /\{!remoteContext && <Header \/>\}/);
  assert.match(app, /\{!remoteContext && <Footer \/>\}/);
  assert.match(app, /<h1>Expediente clínico<\/h1>/);
});

test('module tabs keep every destination and expose the active page', () => {
  const nav = read('components/layout/Navigation.jsx');
  for (const tab of ['consulta', 'crear', 'actualizar', 'conectividad', 'gestion', 'consultas', 'abrir-consulta', 'atencion-consulta', 'odontograma', 'estudios']) {
    assert.ok(nav.includes(`onSelectTab('${tab}')`), tab);
  }
  assert.equal((nav.match(/aria-current=/g) || []).length, 10);
  assert.doesNotMatch(nav, /\((?:Iteración 5C|6F-1|6F-2|7F-2)\)/);
});
