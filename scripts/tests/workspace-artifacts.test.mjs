import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Run after the production ERP build. Check public federation artifacts rather than
// only the config source: a successful build can still leave browser imports unresolved.
const output = new URL('../../apps/mf-erp/dist/dental-erp-mfe1/browser/', import.meta.url);

test('ERP bundles theme imports or publishes every referenced theme secondary', () => {
  const entry = JSON.parse(readFileSync(new URL('remoteEntry.json', output), 'utf8'));
  const published = new Map();
  for (const shared of entry.shared) {
    if (shared.outFileName) published.set(shared.packageName, shared.outFileName);
    for (const [name, filename] of Object.entries(shared.entries ?? {})) published.set(name, filename);
  }
  const files = new Set(entry.exposes.map(item => item.outFileName));
  for (const [name, filename] of published) if (name.startsWith('@primeuix/themes')) files.add(filename);
  let checkedFiles = 0;
  for (const filename of files) {
    const source = readFileSync(new URL(filename, output), 'utf8');
    checkedFiles++;
    for (const match of source.matchAll(/(?:from\s*|import\s*\()\s*["'](@primeuix\/themes(?:\/[^"']*)?)["']/g)) {
      assert.ok(published.has(match[1]), `${filename} imports unpublished ${match[1]}`);
    }
  }
  assert.ok(checkedFiles >= 2, 'Must inspect the actual exposed route files, not only manifest names');
});
