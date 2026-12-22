import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { validatePublicRelease } from '../../apps/shell/src/erp-public-release.mjs';
import { spawnSync } from 'node:child_process';
import { generatePublicRelease } from '../platform-artifacts.mjs';
import * as platform from '../platform-artifacts.mjs';
import { createPublicInventory } from '../erp-public-inventory.mjs';
import * as inventoryApi from '../erp-public-inventory.mjs';

// Publisher declaration is not a security boundary against its publisher.
// This fixture models the supported init option; it does not prove production
// runtime binding. Resource completion and active-client guard readiness are
// separate gates; a release candidate must never claim runtime readiness.
const hash = value => createHash('sha256').update(value).digest('hex');
const shellBaseUrl = 'https://shell.example/';
const erpBaseUrl = 'https://erp.example/v1/';
const expression = 'import(TrustedTypes.createScriptURL(target))';
const files = {
  shell: {
    'index.html': '<script type="module" src="main.js"></script>',
    'main.js': 'import { initFederation } from "./runtime.js"; import { guard } from "./guard.js"; initFederation({}, { loadModuleFn: guard });',
    'guard.js': `const targets = new Set([${JSON.stringify(shellBaseUrl + 'main.js')}, ${JSON.stringify(shellBaseUrl + 'runtime.js')}, ${JSON.stringify(shellBaseUrl + 'guard.js')}, ${JSON.stringify(shellBaseUrl + 'extra.js')}, ${JSON.stringify(erpBaseUrl + 'routes.js')}, ${JSON.stringify(erpBaseUrl + 'shared.js')}]); export const guard = target => { if (!targets.has(target)) throw Error('Unknown target'); return globalThis.importShim(target); };`,
    'runtime.js': `export function initFederation(remotes, options = {}) { const fallback = target => ${expression}; return { loadModuleFn: options.loadModuleFn ?? fallback }; }`,
    'extra.js': 'export const extra = true;',
    'remoteEntry.json': JSON.stringify({ $version: 'v4', name: 'shell', shared: [], exposes: [] }),
  },
  erp: {
    'remoteEntry.json': JSON.stringify({ $version: 'v4', name: 'erp', shared: [{ packageName: 'shared', entries: { shared: 'shared.js' } }], exposes: [{ key: './Routes', outFileName: 'routes.js' }] }),
    'routes.js': 'import "./shared.js";', 'shared.js': 'export {};', 'styles.css': 'body { color: red }',
  },
};
const config = () => ({ schemaVersion: 1, remotes: [
  { id: 'erp', label: 'ERP', basePath: '/erp', kind: 'native-federation', entry: `${erpBaseUrl}remoteEntry.json`, styles: `${erpBaseUrl}styles.css`, apiBaseUrl: '/api/erp/graphql' },
  { id: 'operations', label: 'Operations', basePath: '/operations', kind: 'module', entry: 'https://ops.example/remote.js', styles: 'https://ops.example/remote.css', apiBaseUrl: '/api/operations' },
  { id: 'clinical', label: 'Clinical', basePath: '/clinical', kind: 'module', entry: 'https://clinical.example/remote.js', styles: 'https://clinical.example/remote.css', apiBaseUrl: '/api/clinical' },
] });
const mime = name => name.endsWith('.json') ? 'application/json' : name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript';
const canonical = inventory => JSON.stringify({ schemaVersion: inventory.schemaVersion, attestation: inventory.attestation, roots: inventory.roots, loaderSites: inventory.loaderSites });
function sign(inventory) { inventory.buildId = hash(canonical(inventory)); }
async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'public-inventory-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const shellDir = join(base, 'shell'), erpDir = join(base, 'erp');
  await Promise.all([mkdir(shellDir), mkdir(erpDir)]);
  for (const [root, directory] of [['shell', shellDir], ['erp', erpDir]]) {
    for (const [name, contents] of Object.entries(files[root])) await writeFile(join(directory, name), contents);
  }
  const roots = ['shell', 'erp'].map(root => ({ root, baseUrl: root === 'shell' ? shellBaseUrl : erpBaseUrl,
    files: Object.entries(files[root]).map(([path, contents]) => ({ path, sha256: hash(contents), mime: mime(path) })) }));
  const inventory = { schemaVersion: 1, attestation: 'publisher-public-complete-v1', roots, loaderSites: [{ root: 'shell', path: 'runtime.js', moduleSha256: hash(files.shell['runtime.js']), expressionSha256: hash(expression), adapter: 'native-federation-load-module-v1' }] };
  sign(inventory);
  return { base, shellDir, erpDir, shellBaseUrl, erpBaseUrl, config: config(), inventory };
}
async function snapshot(dir) {
  const result = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    result[entry.name] = entry.isDirectory() ? await snapshot(path) : entry.isSymbolicLink() ? 'symlink' : hash(await readFile(path));
  }
  return result;
}
async function rejectsUnchanged(options) {
  const before = await snapshot(options.base);
  await assert.rejects(() => generatePublicRelease(options));
  assert.deepEqual(await snapshot(options.base), before, 'rejection must not alter build files');
}

test('attested finite native graph includes declared assets and has deterministic content-bound version', async t => {
  const o = await fixture(t);
  const result = await generatePublicRelease(o);
  assert.match(result.version, /^[a-f0-9]{64}$/);
  assert.deepEqual(await generatePublicRelease(o), result);
  for (const root of o.inventory.roots) for (const file of root.files) {
    const asset = result.assets.find(a => a.url === root.baseUrl + file.path);
    assert.ok(asset, `${root.root}/${file.path}`);
    assert.equal(asset.sha256, file.sha256);
  }
  assert.ok(result.assets.some(a => a.url === shellBaseUrl + 'extra.js'));
  const targets = o.inventory.roots.flatMap(root => root.files.filter(file => file.mime === 'text/javascript').map(file => root.baseUrl + file.path)).sort();
  assert.deepEqual(result.runtimePolicy, { adapter: 'native-federation-load-module-v1', targets });
  assert.equal(Object.hasOwn(result, 'runtimeReady'), false);
  const changed = structuredClone(o);
  changed.config.remotes[0].label = 'ERP changed';
  assert.notEqual((await generatePublicRelease(changed)).version, result.version);
});

const azureShell = 'https://20-83-242-208.sslip.io/';
const azureErp = azureShell + 'remotes/erp/';
async function azureFixture(t, shellBase = azureShell, erpBase = azureErp) {
  const o = await fixture(t);
  o.shellBaseUrl = shellBase;
  o.erpBaseUrl = erpBase;
  o.config.remotes[0].entry = erpBase + 'remoteEntry.json';
  o.config.remotes[0].styles = erpBase + 'styles.css';
  const roots = o.inventory.roots.map(({ root, files }) => ({ root, baseUrl: root === 'shell' ? shellBase : erpBase,
    directory: root === 'shell' ? o.shellDir : o.erpDir, files: files.map(f => f.path) }));
  return { o, roots, create: () => createPublicInventory({ roots, loaderSites: o.inventory.loaderSites, attestation: inventoryApi.publicAttestation }) };
}

test('Azure inventory, draft, release and consumer bind exact same-origin ownership', async t => {
  const { o, roots, create } = await azureFixture(t);
  roots.reverse(); // ownership is independent of inventory order
  const draft = await platform.inspectPublicReleaseDraft(o);
  assert.deepEqual(draft.issues, []);
  assert.deepEqual(draft.computedSites.map(s => s.url), [azureShell + 'runtime.js']);
  const inventory = await create();
  const release = await generatePublicRelease({ ...o, inventory });
  for (const root of inventory.roots) for (const file of root.files) {
    assert.deepEqual(release.assets.find(a => a.url === root.baseUrl + file.path)?.sha256, file.sha256);
  }
  assert.deepEqual(await validatePublicRelease(release, release.publicBootConfig, azureShell + 'offline/erp'), release);
  const wrong = structuredClone(release);
  wrong.publicBootConfig.remotes[0].entry = azureShell + 'remoteEntry.json';
  await assert.rejects(() => validatePublicRelease(wrong, release.publicBootConfig, azureShell), /Public configuration mismatch/);
  await assert.rejects(() => generatePublicRelease({ ...o, inventory: undefined }), /Azure public release requires inventory/);
});

test('Azure inventory rejects shell declarations for ERP or reserved sibling URLs without changing files', async t => {
  const { o, roots, create } = await azureFixture(t);
  for (const prefix of ['remotes/erp', 'remotes/erp-looking', 'remotes/clinical']) {
    await mkdir(join(o.shellDir, prefix), { recursive: true });
    const path = `${prefix}/shadow.js`;
    await writeFile(join(o.shellDir, path), 'export {};');
    roots[0].files.push(path);
    const before = await snapshot(o.base);
    await assert.rejects(create, /Invalid Azure asset owner/);
    assert.deepEqual(await snapshot(o.base), before);
    roots[0].files.pop();
  }
});

test('Azure inventory cannot claim an ERP loader site under the shell root', async t => {
  const { o, roots } = await azureFixture(t);
  const contents = files.shell['runtime.js'];
  await writeFile(join(o.erpDir, 'foreign-runtime.js'), contents);
  roots[1].files.push('foreign-runtime.js');
  const loaderSites = [{ ...o.inventory.loaderSites[0], path: 'remotes/erp/foreign-runtime.js' }];
  const before = await snapshot(o.base);
  await assert.rejects(() => createPublicInventory({ roots, loaderSites, attestation: inventoryApi.publicAttestation }), /Invalid inventory loader site/);
  assert.deepEqual(await snapshot(o.base), before);
});

test('Azure graph refuses cross-owner dependencies even if the destination is a declared asset', async t => {
  const { o, create } = await azureFixture(t);
  await writeFile(join(o.erpDir, 'routes.js'), 'import "/main.js";');
  const before = await snapshot(o.base);
  await assert.rejects(() => platform.inspectPublicReleaseDraft(o), /Cross-root Azure public reference/);
  const inventory = await create();
  await assert.rejects(() => generatePublicRelease({ ...o, inventory }), /Cross-root Azure public reference/);
  assert.deepEqual(await snapshot(o.base), before);
});

test('Azure inventory still rejects alternate overlapping roots and overlapping on-disk directories', async t => {
  for (const [shellBase, erpBase] of [[azureShell, azureShell + 'remotes/erp-looking/'], ['https://another.example/', 'https://another.example/remotes/erp/']]) {
    const { o, create } = await azureFixture(t, shellBase, erpBase);
    await assert.rejects(create, /Invalid inventory roots/);
    const inventory = structuredClone(o.inventory);
    inventory.roots.forEach(root => { root.baseUrl = root.root === 'shell' ? shellBase : erpBase; });
    sign(inventory);
    await assert.rejects(() => generatePublicRelease({ ...o, inventory }), /Invalid inventory roots/);
  }
  const { o, roots } = await azureFixture(t);
  await assert.rejects(() => platform.inspectPublicReleaseDraft({ ...o, erpBaseUrl: azureErp.replace('sslip.io', 'SSLIP.IO') }), /Invalid Azure public base URLs/);
  await mkdir(join(o.shellDir, 'nested'));
  const nested = [{ ...roots[0], files: [] }, { ...roots[1], directory: join(o.shellDir, 'nested'), files: [] }];
  await assert.rejects(() => createPublicInventory({ roots: nested, loaderSites: [], attestation: inventoryApi.publicAttestation }), /Invalid inventory roots/);
});

test('publisher creates inventory from explicit files of both build roots', async t => {
  const o = await fixture(t);
  const roots = o.inventory.roots.map(root => ({ root: root.root, baseUrl: root.baseUrl, directory: root.root === 'shell' ? o.shellDir : o.erpDir, files: root.files.map(file => file.path) }));
  const inventory = await createPublicInventory({ roots, loaderSites: o.inventory.loaderSites, attestation: 'publisher-public-complete-v1' });
  assert.deepEqual(inventory, o.inventory);
  assert.deepEqual(await generatePublicRelease({ ...o, inventory }), await generatePublicRelease(o));
  await assert.rejects(() => createPublicInventory({ roots, loaderSites: [], attestation: 'not-attested' }), /attestation/);
});

test('invalid inventory rejects before literal graph traversal', async t => {
  const o = await fixture(t);
  await writeFile(join(o.shellDir, 'runtime.js'), 'export {};');
  o.inventory.roots[0].files.find(f => f.path === 'runtime.js').sha256 = hash('export {};');
  o.inventory.loaderSites = [];
  o.inventory.attestation = 'not-attested'; sign(o.inventory);
  const before = await snapshot(o.base);
  await assert.rejects(() => generatePublicRelease(o), /inventory attestation/i);
  assert.deepEqual(await snapshot(o.base), before);
});

test('native options-provider factory declared fallback yields conditional candidate', async t => {
  const o = await fixture(t);
  const expression = 'import(policy(name).createScriptURL(target))';
  const contents = `export const provider = (name = 'nfo') => ({ loadModuleFn: target => ${expression}, setImportMapFn: map => map, reloadBrowserFn: () => {} });`;
  await writeFile(join(o.shellDir, 'runtime.js'), contents);
  o.inventory.roots[0].files.find(f => f.path === 'runtime.js').sha256 = hash(contents);
  Object.assign(o.inventory.loaderSites[0], { moduleSha256: hash(contents), expressionSha256: hash(expression) }); sign(o.inventory);
  const result = await generatePublicRelease(o);
  assert.equal(result.runtimePolicy.adapter, 'native-federation-load-module-v1');
  assert.equal(Object.hasOwn(result, 'runtimeReady'), false);
});

test('CLI accepts inventory candidate and rejects invalid inventory before output', async t => {
  const o = await fixture(t), configPath = join(o.base, 'config.json'), inventoryPath = join(o.base, 'inventory.json'), output = join(o.base, 'release.json');
  await writeFile(configPath, JSON.stringify(o.config)); await writeFile(inventoryPath, JSON.stringify(o.inventory));
  const args = ['scripts/platform-artifacts.mjs', '--shell-dir', o.shellDir, '--erp-dir', o.erpDir, '--shell-base-url', shellBaseUrl, '--erp-base-url', erpBaseUrl, '--config', configPath, '--output', output, '--inventory', inventoryPath];
  const run = () => spawnSync(process.execPath, args, { encoding: 'utf8' });
  const success = run(); assert.equal(success.status, 0, success.stderr); assert.equal(success.stdout, ''); assert.equal(success.stderr, '');
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), await generatePublicRelease(o));
  const badOutput = join(o.base, 'invalid-release.json'); args[args.indexOf(output)] = badOutput;
  o.inventory.attestation = 'invalid'; sign(o.inventory); await writeFile(inventoryPath, JSON.stringify(o.inventory));
  const rejected = run(); assert.equal(rejected.status, 1); assert.equal(rejected.stdout, ''); assert.match(rejected.stderr, /inventory attestation/i);
  await assert.rejects(() => readFile(badOutput), { code: 'ENOENT' });
});

test('owned ORT publisher targets are the exact four runtime paths and root fallback', () => {
  const paths = inventoryApi.ownedOrtPublicAssetPaths();
  assert.deepEqual(paths, [
    'onnx/ort-wasm-simd-threaded.mjs', 'onnx/ort-wasm-simd-threaded.wasm',
    'onnx/ort-wasm-simd-threaded.asyncify.mjs', 'onnx/ort-wasm-simd-threaded.asyncify.wasm',
    'ort-wasm-simd-threaded.asyncify.wasm',
  ]);
  paths.pop();
  assert.equal(inventoryApi.ownedOrtPublicAssetPaths().length, 5);
});

test('publisher inventory accepts only valid WebAssembly bytes for public wasm', async t => {
  const o = await fixture(t);
  const wasm = join(o.erpDir, 'runtime.wasm');
  await writeFile(wasm, Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  const roots = o.inventory.roots.map(root => ({ root: root.root, baseUrl: root.baseUrl, directory: root.root === 'shell' ? o.shellDir : o.erpDir, files: root.files.map(file => file.path) }));
  roots[1].files.push('runtime.wasm');
  const create = () => createPublicInventory({ roots, loaderSites: o.inventory.loaderSites, attestation: 'publisher-public-complete-v1' });
  const inventory = await create();
  assert.equal(inventory.roots[1].files.find(file => file.path === 'runtime.wasm').mime, 'application/wasm');
  await writeFile(wasm, '<html>not wasm</html>');
  await assert.rejects(create, /MIME content mismatch/);
});

test('publisher draft reports computed sites without making a candidate', async t => {
  const o = await fixture(t);
  const draft = await platform.inspectPublicReleaseDraft(o);
  assert.equal(draft.kind, 'publisher-draft');
  assert.equal(Object.hasOwn(draft, 'version'), false);
  assert.equal(Object.hasOwn(draft, 'runtimeReady'), false);
  assert.ok(draft.assets.some(asset => asset.url === shellBaseUrl + 'runtime.js'));
  assert.equal(draft.computedSites.length, 1);
  assert.equal(draft.computedSites[0].expression, expression);
  assert.equal(draft.computedSites[0].expressionSha256, hash(expression));
  await assert.rejects(() => generatePublicRelease({ ...o, inventory: undefined }), /computed import/i);
});

test('publisher draft traverses es-module-shims HTML without changing strict mode', async t => {
  const o = await fixture(t);
  await writeFile(join(o.shellDir, 'index.html'), '<script type="esms-options">{"shimMode":true}</script><script type="module-shim" src="main.js"></script>');
  const draft = await platform.inspectPublicReleaseDraft(o);
  assert.ok(draft.assets.some(asset => asset.url === shellBaseUrl + 'main.js'));
  await assert.rejects(() => generatePublicRelease({ ...o, inventory: undefined }), /Unsupported script type/);
});

test('publisher draft CLI prints a draft without writing release output', async t => {
  const o = await fixture(t), configPath = join(o.base, 'config.json');
  await writeFile(configPath, JSON.stringify(o.config));
  const before = await snapshot(o.base);
  const run = spawnSync(process.execPath, ['scripts/platform-artifacts.mjs', '--inspect-draft', '--shell-dir', o.shellDir, '--erp-dir', o.erpDir, '--shell-base-url', shellBaseUrl, '--erp-base-url', erpBaseUrl, '--config', configPath], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr); assert.equal(run.stderr, '');
  const result = JSON.parse(run.stdout);
  assert.equal(result.kind, 'publisher-draft'); assert.equal(Object.hasOwn(result, 'version'), false);
  assert.deepEqual(await snapshot(o.base), before);
});

test('publisher draft labels structural native and configured-remote sites only as pending', async t => {
  const o = await fixture(t);
  const native = 'import(policy(name).createScriptURL(target))';
  await writeFile(join(o.shellDir, 'runtime.js'), `export const provider = name => ({ loadModuleFn: target => ${native}, setImportMapFn: m => m, reloadBrowserFn: () => {} });`);
  await writeFile(join(o.shellDir, 'main.js'), 'import "./runtime.js"; export const load = () => import(this.remote.entry);');
  const draft = await platform.inspectPublicReleaseDraft(o);
  assert.equal(draft.computedSites.find(s => s.expression === native).pendingContract, 'native-federation-load-module-v1');
  assert.equal(draft.computedSites.find(s => s.expression === 'import(this.remote.entry)').pendingContract, 'configured-module-remotes-v1');
  assert.equal(Object.hasOwn(draft, 'runtimePolicy'), false);
});

test('publisher draft records a missing graph edge and remains incomplete', async t => {
  const o = await fixture(t);
  await writeFile(join(o.erpDir, 'routes.js'), 'import "./missing.js";');
  const draft = await platform.inspectPublicReleaseDraft(o);
  assert.ok(draft.issues.some(issue => issue.url === erpBaseUrl + 'missing.js' && issue.code === 'missing-asset'));
  assert.equal(Object.hasOwn(draft, 'version'), false);
  await assert.rejects(() => generatePublicRelease({ ...o, inventory: undefined }));
});

test('publisher permits public compiled component configuration code', async t => {
  const o = await fixture(t), contents = 'export const componentConfig = {};';
  await writeFile(join(o.erpDir, 'primeng_config.ABC123.js'), contents);
  o.inventory.roots[1].files.push({path:'primeng_config.ABC123.js',sha256:hash(contents),mime:'text/javascript'});sign(o.inventory);
  assert.ok((await generatePublicRelease(o)).assets.some(a=>a.url.endsWith('/primeng_config.ABC123.js')));
});

test('publisher accepts the standard public SVG font doctype', async t => {
  const o = await fixture(t), contents = '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>';
  await writeFile(join(o.erpDir, 'font.svg'), contents);
  o.inventory.roots[1].files.push({path:'font.svg',sha256:hash(contents),mime:'image/svg+xml'});sign(o.inventory);
  assert.ok((await generatePublicRelease(o)).assets.some(a=>a.url.endsWith('/font.svg')));
});

test('publisher permits public compiled GraphQL code but not API paths', async t => {
  const o = await fixture(t), contents = 'export const publicCode = true;';
  await writeFile(join(o.erpDir, 'graphql.ABC123.js'), contents);
  o.inventory.roots[1].files.push({path:'graphql.ABC123.js',sha256:hash(contents),mime:'text/javascript'});sign(o.inventory);
  assert.ok((await generatePublicRelease(o)).assets.some(a=>a.url.endsWith('/graphql.ABC123.js')));
});

test('publisher rejects private fields embedded in federation JSON', async t => {
  const o = await fixture(t), path = join(o.shellDir, 'remoteEntry.json');
  const contents = JSON.stringify({ $version: 'v4', name: 'shell', shared: [], exposes: [], accessToken: 'SYNTHETIC' });
  await writeFile(path, contents);
  o.inventory.roots[0].files.find(f => f.path === 'remoteEntry.json').sha256 = hash(contents);
  sign(o.inventory);
  await assert.rejects(() => generatePublicRelease(o), /metadata|privacy|field/iu);
});

test('strict baseline rejects computed imports without inventory', async t => {
  const o = await fixture(t); delete o.inventory;
  await rejectsUnchanged(o);
});

test('inventory does not authorize an undesignated computed import', async t => {
  const o = await fixture(t);
  const contents = 'export const arbitrary = x => import(x);';
  await writeFile(join(o.erpDir, 'routes.js'), contents);
  o.inventory.roots[1].files.find(f => f.path === 'routes.js').sha256 = hash(contents);
  sign(o.inventory);
  await rejectsUnchanged(o);
});

test('inventory rejects a declared computed site without the adapter option contract', async t => {
  const o = await fixture(t);
  const contents = `export const load = target => ${expression};`;
  await writeFile(join(o.shellDir, 'runtime.js'), contents);
  o.inventory.roots[0].files.find(f => f.path === 'runtime.js').sha256 = hash(contents);
  o.inventory.loaderSites[0].moduleSha256 = hash(contents);
  sign(o.inventory);
  await rejectsUnchanged(o);
});

for (const [name, mutate] of [
  ['missing publisher attestation', o => { delete o.inventory.attestation; sign(o.inventory); }],
  ['stale file digest', o => { o.inventory.roots[0].files[0].sha256 = '0'.repeat(64); sign(o.inventory); }],
  ['arbitrary build id', o => { o.inventory.buildId = '1'.repeat(64); }],
  ['duplicate root', o => { o.inventory.roots.push(structuredClone(o.inventory.roots[0])); sign(o.inventory); }],
  ['unknown schema key', o => { o.inventory.token = 'synthetic'; sign(o.inventory); }],
  ['unknown external base', o => { o.inventory.roots[1].baseUrl = 'https://unknown.example/'; sign(o.inventory); }],
  ['authentication path', o => { o.inventory.roots[1].files[1].path = 'auth/session.js'; sign(o.inventory); }],
  ['API path', o => { o.inventory.roots[1].files[1].path = 'api/data.js'; sign(o.inventory); }],
  ['source map', o => { o.inventory.roots[1].files[1].path = 'routes.js.map'; sign(o.inventory); }],
  ['private filename', o => { o.inventory.roots[1].files[1].path = 'private-config.js'; sign(o.inventory); }],
  ['MIME masquerade', o => { o.inventory.roots[1].files[1].mime = 'image/png'; sign(o.inventory); }],
  ['missing declared federation target', o => { o.inventory.roots[1].files = o.inventory.roots[1].files.filter(f => f.path !== 'shared.js'); sign(o.inventory); }],
  ['mismatched loader module digest', o => { o.inventory.loaderSites[0].moduleSha256 = '0'.repeat(64); sign(o.inventory); }],
  ['mismatched loader expression digest', o => { o.inventory.loaderSites[0].expressionSha256 = '0'.repeat(64); sign(o.inventory); }],
]) test(`inventory rejects ${name} without output changes`, async t => {
  const o = await fixture(t); mutate(o);
  const before = await snapshot(o.base);
  await assert.rejects(() => generatePublicRelease(o), error => {
    assert.doesNotMatch(error.message, /Unresolved computed import/);
    return true;
  });
  assert.deepEqual(await snapshot(o.base), before);
});

test('inventory rejects a declared symlink escaping its root', async t => {
  const o = await fixture(t);
  try { await symlink(join(o.shellDir, 'extra.js'), join(o.erpDir, 'escape.js')); }
  catch (error) { if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) { t.skip(`symlink unavailable: ${error.code}`); return; } throw error; }
  o.inventory.roots[1].files.push({ path: 'escape.js', sha256: hash(files.shell['extra.js']), mime: 'text/javascript' });
  sign(o.inventory); await rejectsUnchanged(o);
});

test('owned ORT accepts only the audited release-bound worker pair and import', () => {
  const expressionSha256 = '4bbdec37cc76f91eda7a44be508fc2222145d558a547e0ed7a6ac55ee671736c';
  for (const moduleSha256 of [
    'f0cf7d8e643812bf2111e3a05b959b90d90fc41f1f77785ede87837cdc6c7f4e',
    '42353cf20f569533bda916de01de7ff890a9471638cb1f874a26ef21be112f60',
  ]) {
    const site = { root: 'erp', moduleSha256, expressionSha256 };
    assert.equal(inventoryApi.reviewedLoaderContract(site), 'owned-ort-wasm-paths-v1');
    assert.equal(inventoryApi.reviewedLoaderContract({ ...site, root: 'shell' }), null);
    assert.equal(inventoryApi.reviewedLoaderContract({ ...site, expressionSha256: '0'.repeat(64) }), null);
  }
  for (const moduleSha256 of [
    'f529a1be17c97404a932dd90ec27e6e46900904116ae8106bfab9d890cf00fb7',
    '21f18e2e314fee916db8650cbc9321db4027e56f476938bc2eaf0b5abb98d7f6',
    'ece7884788fc1435f694e0d89038d4579523a0a8407681a78e156bcdbc7c9407',
  ]) assert.equal(inventoryApi.reviewedLoaderContract({ root: 'erp', moduleSha256, expressionSha256 }), null);
});

test('reviewed runtime profiles admit only their audited emitted implementations', async () => {
  const {reviewedLoaderContract} = await import('../erp-public-inventory.mjs');
  const oldBuild = {root:'shell', moduleSha256:'e1f90709d486cdb65a502f532ab2a944cf8a723465c67ef55786ebeadac6e778', expressionSha256:'ec0649c24ca93a4e8c82784d28ecfd1fd58e765ed3e5295c2f85bb1b9b5b5bbf'};
  const t3Build = {...oldBuild, moduleSha256:'eb6ba47c379b2a7f95051924674a09441bcb1a133498760673f25b7df39eda07'};
  assert.equal(reviewedLoaderContract(oldBuild), 'configured-module-remotes-v1');
  assert.equal(reviewedLoaderContract(t3Build), 'configured-module-remotes-v1');
  const currentShell = {...t3Build, moduleSha256:'0c2381759ee8776dd921417bf14fe21d58cab0414530c422979d0c5df839a0f3'};
  assert.equal(reviewedLoaderContract(currentShell), 'configured-module-remotes-v1');
  assert.equal(reviewedLoaderContract({...currentShell, root:'erp'}), null);
  assert.equal(reviewedLoaderContract({...currentShell, expressionSha256:'0'.repeat(64)}), null);
  const sessionShell = {...t3Build, moduleSha256:'9344c98a92ffaf89892e4522dcadca2cf00d56f6f1c6191031f107fc64ad0bb0'};
  assert.equal(reviewedLoaderContract(sessionShell), 'configured-module-remotes-v1');
  // Linux image build: only the emitted name of one byte-identical import differs from sessionShell.
  const linuxShell = {...sessionShell, moduleSha256:'56f116e652a01fed40e07df01b2732fcab92d47cc0700b0f1fa36ee4b785165a'};
  assert.equal(reviewedLoaderContract(linuxShell), 'configured-module-remotes-v1');
  const supervisorShell = {...linuxShell, moduleSha256:'9f4724d43da1cb240562d889bc6dc0113efd5873c51877ca19feb138266648da'};
  assert.equal(reviewedLoaderContract(supervisorShell), 'configured-module-remotes-v1');
  assert.equal(reviewedLoaderContract({...supervisorShell, root:'erp'}), null);
  assert.equal(reviewedLoaderContract({...supervisorShell, expressionSha256:'0'.repeat(64)}), null);
  assert.equal(reviewedLoaderContract({...linuxShell, root:'erp'}), null);
  assert.equal(reviewedLoaderContract({...linuxShell, expressionSha256:'0'.repeat(64)}), null);
  assert.equal(reviewedLoaderContract({...sessionShell, root:'erp'}), null);
  assert.equal(reviewedLoaderContract({...sessionShell, expressionSha256:'0'.repeat(64)}), null);
  // The generator separately rejects a declaration that names a different adapter
  // than the audited profile; this helper only identifies the audited implementation.
  for (const altered of [
    {...t3Build, moduleSha256:'0'.repeat(64)},
    {...t3Build, expressionSha256:'1'.repeat(64)},
    {...t3Build, root:'erp'},
  ]) assert.equal(reviewedLoaderContract(altered), null);
});
