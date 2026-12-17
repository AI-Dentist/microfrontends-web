import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
test('workspace styling stays scoped and both entries load it', () => {
  const app = read('App.vue');
  const css = read('style.css');
  assert.match(app, /class="container ws-operations"/);
  assert.match(css, /workspace-tokens\.css/);
  assert.match(read('main.js'), /style\.css/);
  assert.match(app, /<style src="\.\/style\.css"><\/style>/);
  assert.match(read('workspace-tokens.css'), /^\.ws-operations\s*\{/);
  assert.doesNotMatch(css, /(?:^|})\s*(?:html|body|:root)\b/m);
});
test('all views retain navigation and horizontally scrollable tables', () => {
  const app = read('App.vue');
  for (const tab of ['citas', 'horarios', 'stock']) assert.match(app, new RegExp(`selectTab\\('${tab}'\\)`));
  assert.equal((app.match(/class="table-wrap"/g) || []).length, 3);
  assert.match(app, /data-spending-real/);
  assert.match(app, /data-spending-estimated/);
  assert.match(read('components/CitaForm.vue'), /v-if="hosted"/);
  assert.match(read('components/CitaForm.vue'), /v-else v-model="cita\.paciente_id"/);
});
