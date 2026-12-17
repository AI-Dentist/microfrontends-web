// Every form control in the operations forms must expose an accessible name (WCAG 1.3.1 / 4.1.2):
// a visible <label> next to a control is not associated with it unless wired explicitly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of ['CitaForm.vue', 'HorarioForm.vue', 'MovimientoForm.vue', 'CitaAcciones.vue']) {
  test(`${file}: every input and select has an accessible name`, () => {
    const template = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8').split('<script')[0];
    const controls = template.match(/<(input|select|textarea)\b[^>]*>/g) ?? [];
    assert.ok(controls.length > 0);
    const unnamed = controls.filter(tag => !/\baria-label="[^"]+"/.test(tag) && !/type="checkbox"/.test(tag));
    assert.deepEqual(unnamed, []);
  });
}
