import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { displayCode, displayFeatures } from '../src/display-labels.mjs';

const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');

test('appointment states use readable captions without changing their codes or plain captions', () => {
  assert.equal(displayCode('NO_ASISTIO'), 'No asistió');
  assert.equal(displayCode('EN_PROCESO'), 'En proceso');
  assert.equal(displayCode('COMPLETADA'), 'COMPLETADA');
  assert.match(app, /\{\{ displayCode\(c\.estado\) \}\}/);
});

test('all five ML feature readouts display useful captions and leave API inputs untouched', () => {
  const features = Object.freeze(['edad', 'dias_promedio_entre_citas', 'gasto_total_estimado', 'costo_unitario', 'otra_variable']);
  assert.equal(displayFeatures(features), 'Edad, Días promedio entre citas, Gasto total estimado, Costo unitario, Otra variable');
  assert.equal(displayFeatures([]), '');
  assert.deepEqual(features, ['edad', 'dias_promedio_entre_citas', 'gasto_total_estimado', 'costo_unitario', 'otra_variable']);
  const readouts = app.match(/<p[^>]+data-(?:prediction-imputed|cluster-imputed|cluster-estimated)[^>]*>[^<]+<\/p>/g);
  assert.equal(readouts?.length, 5);
  for (const readout of readouts) assert.match(readout, /\{\{ displayFeatures\(.+\) \}\}/);
});
