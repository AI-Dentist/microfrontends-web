import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import { createAuthSession } from '../src/auth-session.mjs';
import { createOfflineSession } from '../src/offline-session.mjs';

const issuer = 'https://login.example/realm';
const oidc = { issuer, clientId: 'mf-erp', redirectUri: 'https://shell.example/auth/callback', postLogoutRedirectUri: 'https://shell.example/', scopes: ['openid'], apiAudiences: ['ms-erp'] };
const metadata = { issuer, authorization_endpoint: 'https://login.example/auth', token_endpoint: 'https://login.example/token', jwks_uri: 'https://login.example/certs', end_session_endpoint: 'https://login.example/logout' };
const key = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', key.publicKey), kid: 'test', alg: 'RS256', use: 'sig' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function sign(claims) {
  const data = `${encode({ alg: 'RS256', kid: 'test' })}.${encode(claims)}`;
  return data + '.' + Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(data))).toString('base64url');
}

/** Real auth session over synthetic in-memory OIDC; no network. */
function fixture({ issuerValue = issuer } = {}) {
  let time = 1_000_000, transaction, subject = 'person';
  const stored = new Map();
  const session = createAuthSession({
    oidc, pageUrl: 'https://shell.example/', crypto, now: () => time,
    storage: { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) },
    history: { replaceState() {} },
    navigate: href => { if (new URL(href).pathname === '/auth') transaction = JSON.parse([...stored.values()][0]); },
    setTimer: () => 0, clearTimer() {},
    fetch: async href => {
      if (href.endsWith('/.well-known/openid-configuration')) return { ok: true, json: async () => metadata };
      if (href === metadata.jwks_uri) return { ok: true, json: async () => ({ keys: [jwk] }) };
      const common = { iss: issuer, sub: subject, iat: Math.floor(time / 1000), exp: Math.floor(time / 1000) + 120 };
      return { ok: true, json: async () => ({ token_type: 'Bearer', refresh_token: 'synthetic-refresh',
        access_token: await sign({ ...common, aud: oidc.apiAudiences, azp: oidc.clientId, realm_access: { roles: [] } }),
        id_token: await sign({ ...common, aud: oidc.clientId, nonce: transaction.nonce }) }) };
    },
  });
  const offline = createOfflineSession(session, issuerValue);
  return {
    session, offline,
    advance: ms => { time += ms; },
    async signIn(next = 'person') {
      subject = next;
      await session.login('/');
      await session.callback(`${oidc.redirectUri}?code=synthetic-code&state=${transaction.state}`);
    },
  };
}
function watch(offline) {
  const calls = [];
  const unsubscribe = offline.subscribeSessionChange((...args) => calls.push(args));
  return { calls, unsubscribe };
}

test('context is null when signed out or without issuer', async () => {
  const f = fixture();
  assert.equal(f.offline.getOnlineContext(), null);
  const bare = fixture({ issuerValue: null });
  await bare.signIn();
  assert.equal(bare.offline.getOnlineContext(), null);
});

test('epoch stays the subject and the context carries a numeric sessionGeneration', async () => {
  const f = fixture();
  await f.signIn();
  const context = f.offline.getOnlineContext();
  assert.deepEqual(Object.keys(context).sort(), ['epoch', 'identityIssuer', 'identitySubject', 'sessionGeneration', 'token']);
  assert.equal(context.epoch, 'person');
  assert.equal(context.identitySubject, 'person');
  assert.equal(context.identityIssuer, issuer);
  assert.equal(context.token, f.session.getAccessToken());
  assert.equal(Number.isSafeInteger(context.sessionGeneration), true);
});

test('logout and re-login of the same subject changes generation but not epoch', async () => {
  const f = fixture();
  await f.signIn();
  const before = f.offline.getOnlineContext();
  await f.session.logout();
  await f.signIn();
  const after = f.offline.getOnlineContext();
  assert.notEqual(after.sessionGeneration, before.sessionGeneration);
  assert.equal(after.epoch, before.epoch);
});

test('principal switch changes generation', async () => {
  const f = fixture();
  await f.signIn('person');
  const before = f.offline.getOnlineContext();
  await f.signIn('other');
  const after = f.offline.getOnlineContext();
  assert.notEqual(after.sessionGeneration, before.sessionGeneration);
  assert.equal(after.epoch, 'other');
});

test('token refresh keeps generation and does not invalidate', async () => {
  const f = fixture();
  await f.signIn();
  const before = f.offline.getOnlineContext();
  const { calls } = watch(f.offline);
  f.advance(1000);
  await f.session.refresh();
  const after = f.offline.getOnlineContext();
  assert.notEqual(after.token, before.token);
  assert.equal(after.sessionGeneration, before.sessionGeneration);
  assert.equal(calls.length, 0);
});

test('subscribing does not invalidate; sign-in and logout each notify once without arguments', async () => {
  const f = fixture();
  const signedOut = watch(f.offline);
  assert.deepEqual(signedOut.calls, []);
  await f.signIn();
  assert.deepEqual(signedOut.calls, [[]]);
  const signedIn = watch(f.offline);
  assert.deepEqual(signedIn.calls, []);
  await f.session.logout();
  assert.deepEqual(signedOut.calls, [[], []]);
  assert.deepEqual(signedIn.calls, [[]]);
});

test('expiry notifies when observed and closes the context', async () => {
  const f = fixture();
  await f.signIn();
  const { calls } = watch(f.offline);
  f.advance(121_000);
  assert.equal(f.offline.getOnlineContext(), null);
  assert.equal(calls.length, 1);
});

test('unsubscribe stops notifications; a throwing listener does not block others or sign-out', async () => {
  const f = fixture();
  await f.signIn();
  const removed = watch(f.offline);
  removed.unsubscribe();
  f.offline.subscribeSessionChange(() => { throw Error('page failure'); });
  const kept = watch(f.offline);
  const states = [];
  f.session.subscribe(next => states.push(next.status));
  await f.session.logout();
  assert.equal(removed.calls.length, 0);
  assert.equal(kept.calls.length, 1);
  assert.equal(states.at(-1), 'unauthenticated');
  assert.equal(f.session.getAccessToken(), null);
});
