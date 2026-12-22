import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMs3Service } from '../src/api/ms3Api.js';

const appDir = resolve(import.meta.dirname, '..');
let JSDOM;
try { ({ JSDOM } = createRequire(resolve(appDir, '../mf-erp/package.json'))('jsdom')); } catch { /* skipped below */ }
const skip = JSDOM ? false : 'jsdom is not available from apps/mf-erp';

// Values copied from MS3 ml_service/models/model_card.json.
const card = () => ({
  datosSinteticos: true, evaluadoEn: '2026-11-10T02:15:52.530298+00:00',
  modelos: {
    no_show_prediction: { tipo: 'RandomForestClassifier', muestras_totales: 2000, muestras_evaluacion: 400,
      metricas: { accuracy: 0.69, precision: 0.6012, recall: 0.6242, f1_score: 0.6125, roc_auc: 0.7389 } },
    patient_clustering: { tipo: 'KMeans', muestras_totales: 800, k: 3,
      clusters: ['Frecuente y Puntual', 'Riesgo de Abandono / Inconstante', 'Atención Esporádica / Urgencias'],
      metricas: { silhouette_score: 0.5027 } },
    stock_clustering: { tipo: 'KMeans', muestras_totales: 350, k: 3,
      clusters: ['Alta Rotación Crítica', 'Consumo Estándar', 'Baja Rotación'], metricas: { silhouette_score: 0.3177 } },
  },
});
const ok = data => ({ success: true, data });
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); };

test('getModelCard reads ml/model-card under the same base as ml/clusters', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ok(card()) };
  });
  const service = createMs3Service({ apiBaseUrl: 'https://host.example/agenda' });
  assert.deepEqual(await service.getModelCard(), ok(card()));
  assert.deepEqual(urls, ['https://host.example/agenda/ml/model-card']);
});

let dom;
let ModelosMl;
let Vue;
const globals = ['window', 'document', 'Document', 'Node', 'Element', 'HTMLElement', 'Event', 'MutationObserver', 'SVGElement'];
test.before(async () => {
  if (!JSDOM) return;
  dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  for (const key of globals) Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
  const filename = resolve(appDir, 'src/components/ModelosMl.vue');
  if (!existsSync(filename)) return;
  const require = createRequire(resolve(appDir, 'package.json'));
  const { parse, compileScript } = require('@vue/compiler-sfc');
  const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  const vueUrl = asModule(readFileSync(require.resolve('vue/dist/vue.runtime.esm-browser.js'), 'utf8'));
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename });
  const source = compileScript(descriptor, { id: 'modelos', inlineTemplate: true }).content
    .replace(/\bfrom\s+(['"])([^'"]+)\1/g, (match, quote, specifier) => `from '${specifier === 'vue' ? vueUrl
      : pathToFileURL(resolve(dirname(filename), specifier)).href}'`);
  Vue = await import(vueUrl);
  ({ default: ModelosMl } = await import(asModule(source)));
});
test.after(() => {
  dom?.window.close();
  for (const key of globals) delete globalThis[key];
});

function mount(...replies) {
  assert.ok(ModelosMl, 'src/components/ModelosMl.vue exists');
  let calls = 0;
  const makeService = () => ({ getModelCard: async () => {
    calls++;
    const next = await replies.shift();
    if (next instanceof Error) throw next;
    return next;
  } });
  const service = Vue.shallowRef(makeService());
  const container = document.createElement('div');
  document.body.append(container);
  const app = Vue.createApp({ render: () => Vue.h(ModelosMl, { service: service.value }) });
  app.mount(container);
  const details = container.querySelector('details');
  const text = () => container.textContent.replace(/\s+/g, ' ');
  return { container, details, text, app, calls: () => calls,
    open: async (value = true) => { details.open = value; await settle(); },
    replaceService: async () => { service.value = makeService(); await settle(); },
    row: name => [...container.querySelectorAll('tbody tr')]
      .find(tr => tr.querySelector('th').textContent.includes(name))?.querySelector('td').textContent.trim() };
}

test('the panel is collapsed, requests only on first open and then warns about synthetic data', { skip }, async () => {
  const view = mount(ok(card()));
  await settle();
  assert.equal(view.details.open, false);
  assert.equal(view.details.querySelector('summary').textContent, 'Cómo se evaluaron los modelos');
  assert.equal(view.calls(), 0);
  await view.open();
  assert.match(view.text(), /datos sintéticos: estas cifras no miden el desempeño clínico/);
  await view.open(false);
  await view.open();
  assert.equal(view.calls(), 1);
});

test('real card values are shown with plain Spanish labels', { skip }, async () => {
  const view = mount(ok(card()));
  await view.open();
  assert.deepEqual([...view.container.querySelectorAll('h4')].map(h => h.textContent),
    ['Random Forest: predice inasistencias', 'K-Means: agrupa pacientes', 'K-Means: agrupa insumos']);
  assert.equal(view.row('Exactitud'), '69,0 %');
  assert.equal(view.row('Precisión'), '60,1 %');
  assert.equal(view.row('Sensibilidad'), '62,4 %');
  assert.equal(view.row('Puntaje F1'), '61,3 %');
  assert.equal(view.row('Área bajo la curva ROC'), '0,739');
  assert.match(view.text(), /2\.?000 muestras, 400 reservadas para evaluación/);
  assert.match(view.text(), /800 muestras, k = 3 grupos/);
  assert.match(view.text(), /350 muestras, k = 3 grupos/);
  for (const name of card().modelos.patient_clustering.clusters.concat(card().modelos.stock_clustering.clusters)) {
    assert.ok(view.text().includes(name), name);
  }
  assert.match(view.text(), /Coeficiente de silueta: 0,503/);
  assert.match(view.text(), /Coeficiente de silueta: 0,318/);
  assert.match(view.text(), /10 de noviembre de 2026/);
});

test('missing or non-finite values read «Sin dato», never zero', { skip }, async () => {
  const data = card();
  delete data.evaluadoEn;
  Object.assign(data.modelos.no_show_prediction.metricas, { accuracy: undefined, precision: null, recall: NaN, f1_score: '0.6', roc_auc: 0 });
  data.modelos.patient_clustering.metricas = {};
  delete data.modelos.stock_clustering;
  const view = mount(ok(data));
  await view.open();
  for (const name of ['Exactitud', 'Precisión', 'Sensibilidad', 'Puntaje F1']) assert.equal(view.row(name), 'Sin dato', name);
  assert.equal(view.row('Área bajo la curva ROC'), '0,000', 'a real zero stays visible');
  assert.match(view.text(), /Fecha de evaluación: Sin dato/);
  assert.match(view.text(), /Coeficiente de silueta: Sin dato/);
  assert.match(view.text(), /Sin dato muestras, k = Sin dato grupos/);
});

test('a failure shows a message without numbers and retry loads the card', { skip }, async () => {
  const view = mount(new Error('secret backend detail'), ok(card()));
  await view.open();
  assert.match(view.container.querySelector('[role=alert]').textContent, /No se pudieron cargar las métricas/);
  assert.doesNotMatch(view.text(), /secret|Exactitud|Sin dato/);
  view.container.querySelector('button').click();
  await settle();
  assert.equal(view.calls(), 2);
  assert.equal(view.container.querySelector('[role=alert]'), null);
  assert.equal(view.row('Exactitud'), '69,0 %');
});

test('an unavailable or unrecognised 200 body is not rendered as metrics', { skip }, async () => {
  for (const body of [{ success: false, code: 'ML_SERVICE_UNAVAILABLE', data: card() }, ok({}), ok(null)]) {
    const view = mount(body);
    await view.open();
    assert.ok(view.container.querySelector('[role=alert]'));
    assert.equal(view.container.querySelector('table'), null);
    assert.match(view.text(), /datos sintéticos/);
  }
});

test('a late response from a replaced service is discarded', { skip }, async () => {
  let release;
  const stale = card();
  stale.modelos.no_show_prediction.metricas.accuracy = 0.11;
  const view = mount(new Promise(resolve => { release = resolve; }), ok(card()));
  await view.open();
  await view.replaceService();
  release(ok(stale));
  await settle();
  assert.equal(view.row('Exactitud'), '69,0 %');
});

test('a response arriving after unmount is discarded', { skip }, async (t) => {
  let release;
  const view = mount(new Promise(resolve => { release = resolve; }));
  await view.open();
  const warn = t.mock.method(console, 'warn');
  view.app.unmount();
  release(ok(card()));
  await settle();
  assert.equal(view.container.textContent, '');
  assert.equal(warn.mock.callCount(), 0);
});
