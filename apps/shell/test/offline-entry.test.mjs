import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/bootstrap.ts', import.meta.url), 'utf8');

test('the offline route receives the shell-lifetime offline session', () => {
  const created = source.indexOf('createOfflineSession(authSession');
  assert.ok(created > 0 && created < source.indexOf('const buildRoutes'), 'created once per bootstrap, before any route tree');
  assert.match(source, /getOnlineContext: offline\.getOnlineContext,/u);
  assert.match(source, /subscribeSessionChange: offline\.subscribeSessionChange,/u);
});
