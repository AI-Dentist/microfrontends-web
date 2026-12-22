// Offline workspace orchestration: activation, unlock and retirement.
// No API credential is stored; the PIN never leaves this device.
import {activateOnlineGrant} from './activation.mjs';
import {OfflineVault, workspaceScopeId} from './vault.mjs';
import {createIndexedStore, readDeviceMeta, writeDeviceMeta} from './indexed-store.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const newId = () => crypto.randomUUID();
const coded = code => Object.assign(Error(code), { code });
export class OfflineWorkspace {
  #indexedDB; #clock; #getOnlineContext; #endpoint; #fetcher; #meta = null; #vault = null; #listeners = new Set();
  constructor({indexedDB, clock, getOnlineContext, endpoint, fetcher = globalThis.fetch}) {
    if (!indexedDB || typeof getOnlineContext !== 'function' || typeof clock?.wall !== 'function' || typeof clock?.mono !== 'function') throw Error('InvalidOfflineWorkspace');
    this.#indexedDB = indexedDB; this.#clock = clock; this.#getOnlineContext = getOnlineContext; this.#endpoint = endpoint; this.#fetcher = fetcher;
  }
  #emit(state) { for (const listener of this.#listeners) { try { listener(state); } catch { /* a listener cannot break the vault */ } } }
  #identity() {
    try {
      const value = this.#getOnlineContext();
      return value && typeof value.identityIssuer === 'string' && typeof value.identitySubject === 'string'
        ? {issuer: value.identityIssuer, subject: value.identitySubject, epoch: value.epoch} : null;
    } catch { return null; }
  }
  /** Device meta is a non-secret locator; it never contains identity, tokens or plaintext. */
  async #device() {
    if (!this.#meta) this.#meta = await readDeviceMeta(this.#indexedDB);
    return this.#meta;
  }
  /** The record is the source of truth: repair a locator that disagrees with it. */
  async #reconcile(meta) {
    if (!meta?.scopeId) return meta;
    let record = null;
    try { record = await createIndexedStore(this.#indexedDB, meta.scopeId).load(); } catch { return meta; }
    if (!record) { const repaired = { ...meta, scopeId: null, retired: false }; try { await writeDeviceMeta(this.#indexedDB, repaired); this.#meta = repaired; return repaired; } catch { return repaired; } }
    if (meta.retired) {
      if (!record.retired) {
        // Another tab may have completed an authenticated relink. Never retire
        // the current record based on a cached locator from an older session.
        const current = await readDeviceMeta(this.#indexedDB);
        if (current?.scopeId === meta.scopeId && !current.retired) {
          this.#meta = current;
          return current;
        }
        if (current?.scopeId === meta.scopeId && current.retired) {
          try { await createIndexedStore(this.#indexedDB, meta.scopeId).retire(); } catch {}
        }
      }
      return meta;
    }
    if (record.retired) {
      const repaired = { ...meta, retired: true };
      try { await writeDeviceMeta(this.#indexedDB, repaired); this.#meta = repaired; return repaired; } catch { return meta; }
    }
    return meta;
  }
  async status() {
    const meta = await this.#reconcile(await this.#device());
    if (!meta?.scopeId) return Object.freeze({status: 'unconfigured', capabilities: Object.freeze([]), actorVerified: false});
    if (meta.retired && !this.#vault) return Object.freeze({status: 'retired', capabilities: Object.freeze([]), actorVerified: false});
    const vault = this.#vault;
    if (vault) {
      await vault.verify();
      const state = vault.state();
      return Object.freeze({...state, actorVerified: Boolean(this.#identity()), ...(state.status === 'unlocked' ? {expiresAtMs: vault.expiresAtMs} : {})});
    }
    return Object.freeze({status: 'locked', capabilities: Object.freeze([]), actorVerified: false, requiresPin: true, expiresAtMs: this.#vault?.expiresAtMs ?? null, reason: this.#vault?.lastLockReason ?? null});
  }
  subscribe(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  /** Explicit online activation. Requires a live authenticated host session. */
  async activate(pin, {durationSeconds = 28800, workspaceId, deviceId} = {}) {
    const generation = this.#lockGeneration;
    const online = this.#getOnlineContext();
    if (!online) throw coded('OFFLINE_ACTIVATION_REQUIRED');
    const existing = await this.#device();
    // A retained record must go through the documented recovery path.
    if (existing?.retired) throw coded('OFFLINE_RETIRED');
    const device = existing ?? {
      workspaceId: workspaceId ?? newId(), deviceId: deviceId ?? newId(),
    };
    if (!existing?.scopeId) {
      try {
        await writeDeviceMeta(this.#indexedDB, { workspaceId: device.workspaceId, deviceId: device.deviceId, scopeId: null, retired: false });
      } catch (err) {
        throw (err?.code?.startsWith?.('OFFLINE_') ? err : coded('OFFLINE_STORAGE_FAILED'));
      }
      this.#meta = { workspaceId: device.workspaceId, deviceId: device.deviceId, scopeId: null, retired: false };
    }
    const provisioned = await activateOnlineGrant({
      endpoint: this.#endpoint, getOnlineContext: this.#getOnlineContext, workspaceId: device.workspaceId,
      deviceId: device.deviceId, durationSeconds, nowMs: () => this.#clock.wall(), fetcher: this.#fetcher,
    });
    const scopeId = await workspaceScopeId(provisioned.binding);
    const vault = new OfflineVault({store: createIndexedStore(this.#indexedDB, scopeId), scopeId, clock: this.#clock, getIdentity: () => this.#identity()});
    try { await vault.activate(provisioned, pin); }
    catch (error) {
      this.#meta = existing ?? null;
      if (!existing?.scopeId) {
        await vault.purge().catch(() => {});
        await writeDeviceMeta(this.#indexedDB, { workspaceId: device.workspaceId, deviceId: device.deviceId, scopeId: null, retired: false }).catch(() => {});
      } else {
        await writeDeviceMeta(this.#indexedDB, existing).catch(() => {});
      }
      throw error;
    }
    try { await writeDeviceMeta(this.#indexedDB, { workspaceId: device.workspaceId, deviceId: device.deviceId, scopeId, retired: false }); }
    catch (err) {
      if (!existing?.scopeId || existing.scopeId !== scopeId) {
        await vault.purge().catch(() => {});
      }
      throw (err?.code?.startsWith?.('OFFLINE_') ? err : coded('OFFLINE_STORAGE_FAILED'));
    }
    this.#meta = {...device, scopeId, retired: false};
    return this.#finishAccess(vault, generation);
  }
  async unlock(pin) {
    const generation = this.#lockGeneration;
    const meta = await this.#device();
    if (!meta?.scopeId) throw coded('OFFLINE_UNCONFIGURED');
    if (meta.retired) throw coded('OFFLINE_RETIRED');
    const vault = new OfflineVault({store: createIndexedStore(this.#indexedDB, meta.scopeId), scopeId: meta.scopeId, clock: this.#clock, getIdentity: () => this.#identity()});
    await vault.unlock(pin);
    return this.#finishAccess(vault, generation);
  }
  /** Re-links a retained record after the original owner authenticates again online. */
  async reactivate(pin, { durationSeconds = 28800 } = {}) {
    const generation = this.#lockGeneration;
    const online = this.#getOnlineContext();
    if (!online) throw coded('OFFLINE_ACTIVATION_REQUIRED');
    const device = await this.#reconcile(await this.#device());
    if (!device?.scopeId || !device.retired) throw coded('OFFLINE_UNCONFIGURED');
    this.#vault?.lock();
    const provisioned = await activateOnlineGrant({
      endpoint: this.#endpoint, getOnlineContext: this.#getOnlineContext, workspaceId: device.workspaceId,
      deviceId: device.deviceId, durationSeconds, nowMs: () => this.#clock.wall(), fetcher: this.#fetcher,
    });
    const scopeId = await workspaceScopeId(provisioned.binding);
    if (scopeId !== device.scopeId) throw coded('OFFLINE_GRANT_INVALID');
    const vault = new OfflineVault({ store: createIndexedStore(this.#indexedDB, scopeId), scopeId, clock: this.#clock, getIdentity: () => this.#identity() });
    await vault.relink(provisioned, pin);
    await writeDeviceMeta(this.#indexedDB, { workspaceId: device.workspaceId, deviceId: device.deviceId, scopeId, retired: false });
    this.#meta = { ...device, retired: false };
    return this.#finishAccess(vault, generation);
  }
  /** Renews an expired workspace with the same scope; requires a live online session. */
  async renew(pin, { durationSeconds = 28800 } = {}) {
    const generation = this.#lockGeneration;
    const online = this.#getOnlineContext();
    if (!online) throw coded('OFFLINE_ACTIVATION_REQUIRED');
    const device = await this.#reconcile(await this.#device());
    if (!device?.scopeId) throw coded('OFFLINE_UNCONFIGURED');
    if (device.retired) throw coded('OFFLINE_RETIRED');
    const provisioned = await activateOnlineGrant({
      endpoint: this.#endpoint, getOnlineContext: this.#getOnlineContext, workspaceId: device.workspaceId,
      deviceId: device.deviceId, durationSeconds, nowMs: () => this.#clock.wall(), fetcher: this.#fetcher,
    });
    if (await workspaceScopeId(provisioned.binding) !== device.scopeId) throw coded('OFFLINE_GRANT_INVALID');
    const vault = new OfflineVault({ store: createIndexedStore(this.#indexedDB, device.scopeId), scopeId: device.scopeId, clock: this.#clock, getIdentity: () => this.#identity() });
    await vault.renew(provisioned, pin);
    return this.#finishAccess(vault, generation);
  }
  /** Explicit destructive action: destroys the encrypted record. */
  async purge() {
    this.#lockGeneration++;
    this.#vault?.lock();
    const meta = await this.#device();
    if (meta?.scopeId) await new OfflineVault({ store: createIndexedStore(this.#indexedDB, meta.scopeId), scopeId: meta.scopeId, clock: this.#clock, getIdentity: () => this.#identity() }).purge();
    await writeDeviceMeta(this.#indexedDB, { workspaceId: meta?.workspaceId ?? null, deviceId: meta?.deviceId ?? null, scopeId: null, retired: false });
    this.#meta = null; this.#vault = null;
    const state = await this.status(); this.#emit(state); return state;
  }
  #cacheVault() { if (!this.#vault) throw coded('OFFLINE_LOCKED'); return this.#vault; }
  async putCachedRecord(category,id,value,guard) { return this.#cacheVault().putCachedRecord(category,id,value,guard); }
  /** All records or none: one encrypted commit. */
  async putCachedRecords(records,guard) { return this.#cacheVault().putCachedRecords(records,guard); }
  async getCachedRecord(category,id) { return this.#cacheVault().getCachedRecord(category,id); }
  async getCachedRecordWithMetadata(category,id) { return this.#cacheVault().getCachedRecordWithMetadata(category,id); }
  async listCachedRecords(category) { return this.#cacheVault().listCachedRecords(category); }
  #lockGeneration = 0;
  async #finishAccess(vault, generation) {
    // A lock can arrive during PIN verification or the final IndexedDB read.
    if (generation !== this.#lockGeneration) return vault.lock();
    // Only verified access replaces the current session; a failed attempt keeps it.
    const previous = this.#vault;
    this.#vault = vault;
    previous?.lock();
    const state = await this.status();
    if (generation !== this.#lockGeneration) return vault.lock();
    this.#emit(state);
    return state;
  }
  lock() { this.#lockGeneration++; const state = this.#vault?.lock() ?? {status: 'locked', capabilities: []}; this.#emit(state); return state; }
  async retire() {
    this.#lockGeneration++;
    this.#vault?.lock();
    const persisted = await this.#device();
    const scope = persisted?.scopeId;
    // Retire by the persisted scope even without a loaded vault instance.
    const target = this.#vault ?? (scope ? new OfflineVault({ store: createIndexedStore(this.#indexedDB, scope), scopeId: scope, clock: this.#clock, getIdentity: () => this.#identity() }) : null);
    const state = target ? await target.retire() : {status: 'locked', capabilities: []};
    // Clear the locator so the encrypted record is not silently reused; ciphertext stays.
    await writeDeviceMeta(this.#indexedDB, { workspaceId: persisted?.workspaceId ?? null, deviceId: persisted?.deviceId ?? null, scopeId: scope ?? null, retired: true });
    this.#meta = persisted ? { ...persisted, retired: true } : null; this.#vault = null;
    const finalState = await this.status(); this.#emit(finalState); return finalState;
  }
}
export function createOfflineWorkspace(options) {
  if (!options || !UUID.test(String(options.workspaceId ?? '00000000-0000-4000-8000-000000000000'))) { /* ids are created internally */ }
  return new OfflineWorkspace({...options, indexedDB: options?.indexedDB ?? globalThis.indexedDB, clock: options?.clock ?? {wall: () => Math.floor(Date.now()), mono: () => Math.floor(performance.now())}});
}
