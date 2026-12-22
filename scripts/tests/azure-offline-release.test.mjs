import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { writeProductionConfig } from '../../deploy/azure/write-platform-config.mjs';

const read = file => readFileSync(new URL(`../../deploy/azure/${file}`, import.meta.url), 'utf8');

function stage(source, name) {
  return source.split(/^FROM /m).find(part => part.split(/\r?\n/, 1)[0].endsWith(` AS ${name}`)) ?? '';
}

const erpBrowser = '/workspace/apps/mf-erp/dist/dental-erp-mfe1/browser';

test('Azure publishes the owned ONNX runtime once, before either image consumes the ERP browser output', () => {
  const source = read('Dockerfile');
  const erp = stage(source, 'erp-build');
  const build = erp.indexOf('RUN pnpm run build');
  const publisherCopy = erp.indexOf('COPY scripts/erp-public-inventory.mjs /workspace/scripts/erp-public-inventory.mjs');
  const publish = erp.indexOf("await publishOwnedOrtRuntime('apps/mf-erp/dist/dental-erp-mfe1/browser')");
  assert.ok(build >= 0 && publisherCopy > build && publish > publisherCopy, erp);
  assert.match(erp, /import \{ publishOwnedOrtRuntime \} from '\/workspace\/scripts\/erp-public-inventory\.mjs'/);
  assert.equal(source.match(/await publishOwnedOrtRuntime\(/g)?.length, 1);
  assert.ok(stage(source, 'shell-build').includes(`COPY --from=erp-build ${erpBrowser}/ /workspace/artifacts/erp/`));
  assert.ok(stage(source, 'mf-erp-web').includes(`COPY --from=erp-build ${erpBrowser}/ /usr/share/nginx/html/remotes/erp/`));
});

test('Azure generates the release after production config with the exact artifact inputs', () => {
  const shell = stage(read('Dockerfile'), 'shell-build');
  assert.ok(shell.includes('COPY --from=erp-build /workspace/apps/mf-erp/node_modules/ /workspace/apps/mf-erp/node_modules/'));
  const config = shell.indexOf('RUN node /workspace/deploy/azure/write-platform-config.mjs');
  const release = shell.indexOf('RUN node /workspace/deploy/azure/package-erp-release.mjs /workspace/artifacts/erp /workspace/apps/shell/dist/shell/browser');
  assert.ok(config >= 0 && release > config, shell);
});

test('Azure release command rejects an unaudited computed module and leaves any prior release intact', async t => {
  const root = await mkdtemp(join(tmpdir(), 'azure-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const erp = join(root, 'erp'), shell = join(root, 'shell');
  await Promise.all([mkdir(erp), mkdir(shell)]);
  for (const [dir, name] of [[erp, 'dental-erp-mfe1'], [shell, 'shell']]) {
    await writeFile(join(dir, 'remoteEntry.json'), JSON.stringify({ $version: 'v4', name, shared: [], exposes: [] }));
  }
  await writeFile(join(erp, 'styles-REAL.css'), 'body{}');
  await writeFile(join(shell, 'index.html'), '<script type="module" src="main.js"></script>');
  await writeFile(join(shell, 'main.js'), 'export const load = x => import(x);');
  await writeProductionConfig(erp, shell);
  const path = join(shell, 'erp-public-release.json');
  const run = () => spawnSync(process.execPath, ['deploy/azure/package-erp-release.mjs', erp, shell], { encoding: 'utf8' });
  for (const prior of [false, true]) {
    if (prior) await writeFile(path, 'retained release');
    const result = run();
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Azure ERP release generation failed: Unreviewed runtime: shell/main.js\n');
    if (prior) assert.equal(await readFile(path, 'utf8'), 'retained release');
    else await assert.rejects(() => readFile(path), { code: 'ENOENT' });
  }
  await writeFile(join(shell, 'main.js'), 'export {};');
  const missing = run();
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, '');
  assert.equal(missing.stderr, 'Azure ERP release generation failed: Missing Azure public runtime contract\n');
  assert.equal(await readFile(path, 'utf8'), 'retained release');
});

test('Azure serves the release endpoint as no-store JSON or a real 404', () => {
  assert.match(read('shell.nginx.conf'), /location = \/erp-public-release\.json\s*\{\s*add_header Cache-Control "no-store" always;\s*try_files \$uri =404;\s*\}/);
  assert.match(read('shell.nginx.conf'), /include \/etc\/nginx\/mime\.types;/);
});

test('Azure serves the root ERP service worker as non-cacheable JavaScript, not SPA HTML', () => {
  assert.match(read('shell.nginx.conf'), /location = \/erp-sw\.js\s*\{\s*types\s*\{\s*application\/javascript js;\s*\}\s*add_header Cache-Control "no-store" always;\s*try_files \$uri =404;\s*\}/);
});

test('Azure sets explicit MIME types for the install manifest and ERP fonts that the worker verifies', () => {
  assert.match(read('shell.nginx.conf'), /location = \/manifest\.webmanifest\s*\{\s*types\s*\{\s*application\/manifest\+json webmanifest;\s*\}\s*try_files \$uri =404;/);
  assert.match(read('erp.nginx.conf'), /font\/ttf ttf;/);
  assert.match(read('erp.nginx.conf'), /application\/vnd\.ms-fontobject eot;/);
});

test('Azure preserves strict ERP remote routing and the existing worker and ONNX MIME mappings', () => {
  const erp = read('erp.nginx.conf');
  assert.match(erp, /include \/etc\/nginx\/mime\.types;/);
  assert.match(erp, /types\s*\{[^}]*application\/wasm wasm;[^}]*application\/javascript mjs;/);
  assert.match(erp, /location \^~ \/remotes\/erp\/\s*\{\s*try_files \$uri =404;/);
  assert.match(erp, /add_header Access-Control-Allow-Origin "https:\/\/20-83-242-208\.sslip\.io" always;/);
  assert.doesNotMatch(erp, /\/index\.html/);
});
