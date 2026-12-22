# Hosted ERP public offline boot

T2 caches **public build resources only**. It does not authenticate a user, grant
offline permissions, cache API responses, or enable financial operations offline.
The future PIN/vault/workspace and synchronization remain separate work.

## Build and publish

1. Build shell and ERP from the intended source. Preserve their federation v4
   metadata, shared modules, chunks, styles and referenced public resources.
2. For this ERP's owned ONNX worker, call `publishOwnedOrtRuntime(erpBrowserDir)`
   from `scripts/erp-public-inventory.mjs` after the ERP build. This copies the
   matching **already installed** SDK's two MJS/two WASM files and root asyncify
   fallback. It checks output ownership and compiled SDK version; it installs
   nothing and does not activate AI or download a model.
3. Supply a validated public platform configuration and an explicit same-build
   publisher inventory. Never include credentials, identities or private data.
4. Generate a new release file, then publish its exact assets and manifest together.

```text
node scripts/platform-artifacts.mjs --shell-dir <shell-browser-dir> --erp-dir <erp-browser-dir> --shell-base-url <shell-url/> --erp-base-url <erp-url/> --config <public-config.json> --output <new-erp-public-release.json> [--inventory <inventory.json>]
```

All six main inputs are required; output must not already exist. Deploy that file
as `/erp-public-release.json` on the shell origin. Angular copies the worker,
webmanifest and icons from `apps/shell/public/`. Include `erp-sw.js` explicitly in
the publisher inventory. Keep old immutable assets available during rollout.

Use HTTPS in production or HTTP loopback for development. ERP asset responses
must allow the shell origin through CORS and have the correct MIME type. Opaque,
redirected, failed, missing or digest-mismatched responses cannot publish a cache.
The webmanifest starts at `/erp`; no private ERP operation becomes available just
because the public shell can open there.

## Inventory and diagnostic API

`inspectPublicReleaseDraft(options)` emits
`{kind:'publisher-draft', assets, computedSites, issues}` without a version or
readiness. The CLI equivalent takes the five build/config inputs, no output:

```text
node scripts/platform-artifacts.mjs --inspect-draft --shell-dir <dir> --erp-dir <dir> --shell-base-url <url/> --erp-base-url <url/> --config <public-config.json>
```

This is a static graph diagnostic, **not** an attestation or an extension scan.
Resolve every issue and classify every actual computed site. Explicitly add any
owned resources that static traversal cannot discover.

`createPublicInventory({attestation:'publisher-public-complete-v1', roots,
loaderSites})` takes exactly two roots `{root,baseUrl,directory,files}` for shell
and ERP. The publisher supplies exact public relative paths from the same build.
Each loader site names its root/path, module and expression SHA-256, and supported
adapter. The returned inventory binds verified file content and sites to `buildId`.
Pass it as `inventory` to `generatePublicRelease(options)` or through `--inventory`.
Verified bytes are reused for parsing and hashing. This is not an atomic filesystem
snapshot or a security claim against a malicious publisher.

Without an inventory, strict literal-only generation still rejects computed imports.
Literal JS/import-meta URLs, federation roots, HTML, CSS imports/URLs and manifest
icons must resolve within the declared public roots. Only the standard empty-query
PrimeIcons EOT/SVG selectors are normalized; nonempty queries remain forbidden.
Raw platform configuration, arbitrary JSON, API paths and private metadata fields
are excluded. Public compiled `graphql.*.js` and `primeng_config.*.js` are code,
not GraphQL responses or private configuration files.

## Bounded runtime contracts

The conditional candidate carries `runtimePolicy` with adapter
`native-federation-load-module-v1`, sorted exact JS target URLs, and the required
`contracts` when additional implementations are involved:

- **Native federation:** the official `initFederation` options hook guards the
  active loader and delegates the original `importShim`, not raw `import()`.
- **`es-module-shims-fetch-v1`:** the reviewed 2.8.4 emitted implementation has
  seven recorded computed sites. Its official fetch hook checks targets before
  transport; `shimMode:true` and `nativePassthrough:false` prevent bypass.
- **`configured-module-remotes-v1`:** the reviewed module-page lookup uses validated
  platform configuration. Other configured modules retain their online-only public
  JS/CSS roots, without entering the ERP cache or widening the native loader set.
- **`owned-ort-wasm-paths-v1`:** the reviewed owned worker initializer fixes the
  two `onnx/` variants, one thread and no proxy. Its message API cannot supply
  module paths. Model caching stays enabled, but `env.useWasmCache = false`
  prevents the SDK from supplying executable MJS blobs or WASM bytes from its
  model cache. ORT requests the owned URLs instead. Digest verification requires
  a controlling service worker and a complete public release.
  All five owned resources are declared; raw SDK MJS bytes must
  match the cached SDK before browser-unreachable Node imports are classified.

Reviewed module/expression fingerprints identify these particular implementations;
**they are not exemptions or readiness by themselves**. Unknown implementations,
wrong roles/contracts, unconsumed declarations and missing targets fail generation.
A changed emitted implementation requires a new source/dataflow audit, not a
publisher-authored hash whitelist. `ownedOrtPublicAssetPaths()` is just the explicit
resource list, not proof that an arbitrary worker is confined.

The schema is `{schemaVersion:1,version,publicBootConfig,assets,runtimePolicy?}`.
Assets are URL-sorted `{url,sha256,kind}` records. `version` hashes UTF-8 JSON with
fields in order: `schemaVersion`, `publicBootConfig`, `assets`, then `runtimePolicy`
when present. There is deliberately no `runtimeReady` declaration.

## Worker lifecycle and client boundary

The shell probes `/erp-public-release.json?update=1` without caching it and registers
`/erp-sw.js?release=<version>` at scope `/`. No `skipWaiting` or `clients.claim`:
close existing controlled clients before a complete waiting update activates.

The worker validates metadata and its published source, verifies each response,
and writes the completion marker **last**. A failed new generation deletes only
its incomplete candidate. Same-version maintenance checks fresh metadata/source
before reuse and never destroys a prior complete generation on failure. Cached
resource responses remain digest-checked; status audits exact cache membership.

API/auth/GraphQL endpoints, authorization-bearing requests, non-GET requests and
queries remain network-only. Public platform configuration is network-first;
only a network exception permits its validated public snapshot. HTTP or validation
errors are not masked as offline success. Navigations can use the pinned public
shell, never an authenticated snapshot.

`ERP_PUBLIC_STATUS` through a MessageChannel reports resource version/completion,
asset records, public configuration and policy. Client validation additionally binds
the exact current controller and script URL. `window.erpPublicRuntime` is a volatile
`{ready,version}` diagnostic after supported active guards are installed. Controller
changes and delegated import failures invalidate readiness. It is **not** an API
credential, permission, identity, activation record or future vault authorization.
Existing hosted expiry/retirement, standalone behavior and legacy databases remain
unchanged. Public CacheStorage is not a place for PINs, tokens or business records.

## Verification evidence

Current-source shell and ERP production builds passed; the final shell build also
includes delegated-load failure invalidation. The final shell/script suite passed
293 tests. The known Windows symlink EPERM case was explicitly excluded, not proven.

`node scripts/tests/erp-pwa-browser.mjs` uses cached Chromium, actual build outputs,
owned ephemeral CORS servers and synthetic private failures; it needs no backend.
Its observed run passed online boot, offline reload and official native ERP import,
other online modules, zero CDP installability errors, unknown-target rejection,
incomplete-update preservation and complete-update offline activation. It verified
214 cached resource bodies before the update and 429 across both complete versions
against their SHA-256 records, with four private network controls and zero external
requests. Servers/browser were cleaned up. Results live under
`.git/erp-offline-pwa-proof/green-result.json` and are not deployment proof.

Independent security/delivery inspection passed for this candidate with no severe
findings. It did not rerun owner checks or claim native approval. Native assessment
was unavailable; no prior infrastructure authority is reused.
Browser storage can be evicted and public install completion can fail (including
quota/CORS errors). Retaining public resources does not retain or authorize a private
session, and does not provide the future workspace's offline security guarantees.

## T3 signed local grant library (implementation in progress)

The new offline-workspace grant verifier consumes only the committed `fce174b`
custom activation format, not API JWTs. It verifies RSA/SHA-256 with the online
channel's public SPKI, pins verified kid/issuer and canonical identity/workspace/
device/role/capabilities, and rejects unexpected fields/types or altered signatures.
Signed durations use exact nanoseconds, never floating-point expansion past eight
hours; the local millisecond deadline expires conservatively. This is local-only
verification, not server authorization or proof of an authenticated activation call.

The network-only activation adapter uses a live in-memory owner fence before and
after transport/signature verification. It sends only the exact UUID/duration input
and transient bearer (no PIN, idempotency key or persistence), rejects HTTP/GraphQL
errors, and cannot extend the requested signed duration. Synthetic HTTP/crypto
checks passed; real provider integration is not claimed. PIN-wrapped random DEK and the encrypted vault core are implemented with public
synthetic controls: PBKDF2-SHA256 (600k) wrapping a random 256-bit DEK, unique
AES-GCM IVs and AAD binding schema/workspace scope. Wrong PIN, tampered or relocated
ciphertext, different online actor, expiry/clock-rollback and storage faults all fail
closed without writes; logout/principal change clears keys while retaining already
encrypted pending bytes.  Offline unlock cannot prove the actor without a live online
identity, and XSS, hostile devices, clock tampering and offline PIN brute force stay
client risks that this vault does not eliminate. No
existing hosted/standalone providers or legacy stores are changed by this library.
Backend final sync verification remains unapproved; no private-sync production
approval follows from the public PWA or these synthetic grant controls.

## T3 offline-only entry (integration landing)

ERP now exposes `./OfflineRoutes` next to `./Routes`; the shell mounts it at the
public `/offline/erp` route without a hosted capability, auth guard revival or
business API. Activation only borrows a live authenticated session to request the
signed activation document; with no session the page can only unlock a workspace
that already exists on this device.

Storage uses a new IndexedDB database (`erp-offline-vault-v1`) with a `vaults`
store of opaque ciphertext and a `meta` store holding only a non-secret device
locator (workspace/device UUID and scope digest). Local retirement keeps that
locator, marked `retired`, next to the ciphertext so the original owner can recover
it after authenticating again online; only an explicit purge deletes it. Legacy
Dexie stores and standalone behavior are untouched.

Because the shell's compiled bootstrap chunk changed, the publisher's audited
runtime profile needed a second recorded implementation. Generation first failed
closed on the new emitted chunk; the identical reviewed module-page loader body
was then admitted under its new module digest while the previous profile stays
recorded and unknown/tampered modules, expressions or roots still return no
contract. This is a pinned source/dataflow record, not inventory-supplied authority.

Delivered: real-browser unlock/reload/lock proof with synthetic state passes 10/10 checks with service-worker registrations 0 and clean probe accounting; full suite PASS. Offline unlock without a live online identity cannot
cryptographically re-verify the actor.

## T4 constraints recorded ahead of implementation (not implemented)

From the completed backend reviews; nothing here is delivered by T3.

- **Expected expense balance:** use `cashflowBalanceBs` exactly as returned by
  `prepararSyncOffline`. It is a server-computed **all-time** accounting figure
  (income minus expenses), nullable for users without expense permission. Do not
  recompute a month or any period locally: the server comparison is unbounded
  all-time, so a locally derived period balance makes every synced expense answer
  `STALE_CASHFLOW_BALANCE`. It is not a cash-drawer or open-register signal.
- **Open register:** the guard is client-asserted only because the ERP has no
  register state model. Sending the flag produces a conflict; omitting it does not
  assert that the register is open. The UI must say so.
- **Offline actor limit:** unchanged and must stay visible — offline the actor
  cannot be re-verified; the 8-hour signed window and the PIN are the only bounds,
  and a revoked permission is undetectable until the next online authentication.
- **Discounts:** `descuentoBs` is applied by the legacy order use case itself, so
  large or total discounts are a pre-existing product capability, not an offline
  invention. No offline-only discount rules may be added; any needed policy is a
  coordinator decision.

T4 forms/cache/sync remain not started; backend independent proof is still
unapproved.

Service-worker contract in one sentence: query-bearing requests (including the
`?update=1` release probe) are always network-only and never read cache, and a
failed manifest fetch preserves the last complete generation instead of deleting
it. In a deployment with no published release the probe simply 404s, the page
returns silently, readiness stays false and no worker is registered — that is the
expected state, not a failure.

## T3 retention, clock and unlock policy (after independent review)

### Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Unconfigured
    Unconfigured --> Reserved: activate(pin) [pre-write locator scopeId:null]
    Reserved --> Unlocked: vault.activate() & locator written
    Reserved --> Unconfigured: failure -> purge ciphertext & reset locator
    Unlocked --> Locked: lock() / reload / background
    Locked --> Unlocked: unlock(pin) [correct PIN, advance wall]
    Locked --> Locked: unlock(wrong PIN) [chargeAttempt -> backoff]
    Unlocked --> Expired: wall clock > expiresAtMs
    Expired --> Unlocked: renew(grant, pin) [chargeAttempt -> open & replaceContext]
    Unlocked --> Retired: retire() / logout() / principalChanged() [reconcile: monotonic]
    Locked --> Retired: retire() [write meta & record retired:true]
    Retired --> Unlocked: reactivate(grant, pin) / relink [online grant + correct PIN]
    Unlocked --> Unconfigured: purge() [destroy ciphertext & clear locator]
    Locked --> Unconfigured: purge()
    Retired --> Unconfigured: purge()
    Locked --> Unconfigured: storage eviction [reconcile repairs locator]
```

### Activation, Unlock, Retirement and SW Verification Sequence

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant WS as OfflineWorkspace
    participant Store as IndexedStore (IDB)
    participant Vault as OfflineVault
    participant SW as ServiceWorker (erp-sw.js)

    Note over User,WS: 1. Activation & Reservation
    User->>WS: activate(pin)
    WS->>Store: writeDeviceMeta({scopeId: null, retired: false}) [Pre-reservation]
    WS->>Vault: activate(grant, pin)
    Vault->>Store: create(sealedContext)
    alt Activation/Persistence Failure
        WS->>Vault: purge()
        WS->>Store: writeDeviceMeta({scopeId: null})
    else Activation Success
        WS->>Store: writeDeviceMeta({scopeId, retired: false})
    end

    Note over User,WS: 2. Unlock & Backoff Throttle
    User->>WS: unlock(pin)
    WS->>Store: chargeAttempt(wall) [atomic claim BEFORE PBKDF2]
    alt Backoff Active
        Store-->>WS: allowed: false
        WS-->>User: OFFLINE_UNLOCK_BACKOFF
    else Allowed
        WS->>Vault: unlock(pin) [decrypt DEK, adopt meta]
        Vault->>Store: replaceContext(sealedContext)
        WS-->>User: Unlocked
    end

    Note over User,WS: 3. Retirement & Eviction Reconcile
    User->>WS: retire()
    WS->>Store: retire() [idempotent revision bump]
    WS->>Store: writeDeviceMeta({retired: true})
    Note over WS: Reconcile enforces monotonic retirement (record cannot clear locator)

    Note over User,SW: 4. Pinned Asset SW Fetch with Integrity
    User->>SW: fetch(assetUrl)
    alt Cache Hit
        SW-->>User: verified(cachedResponse, asset)
    else Cache Miss
        SW->>SW: fetch(network) -> verified(netResponse, asset)
        SW-->>User: verified response (checks SHA-256, MIME, redirects)
    end
```

- **Clock:** only wall-clock bounds are persisted in the encrypted envelope
  (`maxWall`/`lastWall`). The monotonic clock is document-local because
  `performance.now()` restarts near zero on reload; it is compared only within one
  document. A wall rollback fails closed with `OFFLINE_CLOCK_ROLLBACK`; inside one
  document the monotonic clock is an independent witness, so large monotonic progress
  with a frozen or far slower wall is treated as tampering. Across documents the
  deadline relies on the device wall clock advancing roughly with real time: no
  persisted monotonic witness remains, and no stronger protection is claimed.
  The eight-hour bound is therefore a policy limit, not a hardware guarantee; renewal
  requires authenticating again online.
- **Retention is real:** `retire()` persists the scope linkage **and** `retired:true`
  next to the ciphertext, and the workspace reports `retired`. A plain unlock refuses
  (`OFFLINE_RETIRED`); the original owner recovers the record by authenticating again
  online (`reactivate`), which requires the live identity to match, re-links only when
  the derived scope matches, unwraps the retained DEK with the PIN and reuses the
  persisted salt. Calling `activate()` while a retired record exists returns the typed
  `OFFLINE_RETIRED` instead of leaving the device unusable. `purge()` is the explicit
  destructive action that deletes the record, exposed in the UI behind a confirmation.
- **Activation ordering:** the locator is persistently written with scopeId:null before creating ciphertext to reserve the generated identifiers and close the orphaning window if locator storage is failing; upon successful vault activation it is updated with scopeId, and cleaned up if the locator cannot be committed.
- **PIN throttle:** a wrong PIN persists a failure counter with exponential backoff
  (capped at five minutes) against the device clock and surfaces
  `OFFLINE_UNLOCK_BACKOFF`; a successful unlock resets the counter. Clock problems are
  reported as `OFFLINE_CLOCK_ROLLBACK` and never counted as wrong attempts.
- **Lock at deadline:** the page subscribes to the workspace and re-evaluates state
  every 15 seconds, so an unlocked screen locks when the signed window ends.
- **Ciphertext integrity:** AAD binds `{schema, version, scope}` using the seal
  version; a retained record is validated (schema, version, KDF name/hash, pinned
  600000 iterations, salt/IV/cipher lengths) before any PBKDF2 work, so a tampered
  retired record cannot force an absurd cost; each write uses a
  fresh random 96-bit IV under the retained KDF salt (no IV reservation table), and
  the previous dead reservation code and its vacuous test were removed.
- The screen does **not** record pending operations yet; the copy says so.

Accepted limitations recorded, not fixed: the SPKI signing key is pinned on first
use with no configured allowlist or rotation; the service worker has no activate
cleanup for superseded generations (it competes with vault storage quota and should
be scheduled with T4); the retired-state purge button performs **no identity check**
and destroys the ciphertext for anyone who confirms it, so it is a deliberate
destructive action rather than an owner-protected one; and a later reactivation
reopens ciphertext that may be **older than the current signed window**, so pending
data must always be shown with its age.

## Consultation-only web integration (local candidate)

The `/offline/erp` screen retains its existing signed activation, six-digit PIN and per-owner encrypted vault. After activation/unlock, **Guardar datos para consulta** explicitly queries the authenticated ERP and saves capability-gated, allowlisted projections into a separate AES-GCM business slot with transactional revision CAS. It does not register patients, orders, cash or expenses, expose pending forms, or load the sync engine. The local grant never becomes API authentication; requests use only the transient current host capability, and reject identity/epoch changes and GraphQL errors before writes.

ADMIN/RECEPCIONISTA can cache patients when their signed grant includes PATIENTS. CAJERO cannot cache/read/list full PATIENTS; it can retain only minimal patient id/label references permitted by MANUAL_ORDERS plus its financial projections. No signed receipt URLs, credentials or arbitrary response fields enter the cache. Services/order/quota/movement money is captured from raw JSON numeric lexemes into exact decimal strings before binary-number conversion. Existing GraphQL queries/permissions remain authoritative; no account linkage or automatic user provisioning is implemented.

After PIN unlock, cached records appear read-only in the current page, with capture time and explicit staleness/identity limitations. Capture time is the device observation, not server freshness. Financial movements cover the preceding 30 days of capture, not the current accounting balance or an open cash register. Updating the cache is per record, not an all-or-nothing snapshot: a storage failure can retain older/partial rows, and the UI does not report complete success. Absent rows are not inferred deleted or current; this is historical consultation. Lock, expiry, retirement and role renewal keep the existing vault guards; displayed decrypted projections clear on lock/permission refresh and retain ciphertext unless the existing explicitly confirmed purge is chosen.

Historical T1b supplemental-zero and other sync-verifier outcomes remain unchanged; they are not acceptance of this new candidate. Independent security/concurrency review, actual browser disconnect/reload/PIN checks, offline public-asset availability and separately authorized deployment remain parent-owned prerequisites. No production identity link, live credentials, SSH or deployment is performed by this implementation.

## Offline demo script (synthetic signer and data)

Build Shell and ERP (`ng build` in `apps/shell` and `apps/mf-erp`), then run:

```text
node scripts/tests/erp-offline-demo.mjs <output-dir>
```

It serves the builds on loopback with a fake OIDC provider, stub GraphQL and an
ephemeral RS256 grant signer, in real Chromium. It needs internet for the model
warm-up only (`huggingface.co`, the model ids in `local-ai.protocol.ts`). The
classifier and embeddings models both use pinned revisions. It writes
`result.json` and screenshots, and exits nonzero on any failure.
`ERP_DEMO_TIMEOUT_MS` bounds the run (default 900000).

Current state: **Offline consultation verified locally with a synthetic signer.**
Chromium saved nine encrypted rows, searched offline with the already-loaded
model without network requests, then closed and reopened with both loopback
servers and networking off. The locked view hid the rows, a wrong PIN failed,
and the correct PIN restored all nine rows for consultation only. After restart,
«quiero los dientes más blancos» returned «Blanqueamiento dental SINT» first.
The search requested three local release assets and made no forbidden requests.
Locking removed the results and rows. The scan found no fixture markers in two
IndexedDB records, 241 cache entries or local/session storage.
This does not validate the production signer or transactional synchronization.

The integrated public-release browser check covered 228 assets, boot after offline
reload, exclusion of private data from the public cache, rejection of an
unknown target and preservation of the prior release after a partial update.

### Search after reopening

Warm both pinned models online in the same browser profile and origin. Save
the consultation before disconnecting. After reopening, unlock with the PIN
and choose **Buscar con IA local**. Only the names of cached services are
searched, and only with the MANUAL_ORDERS capability. Do not enter patient
or financial details. The search expands the query with related word forms
from authorized names before applying the model's similarity threshold. It
then prefers shared word families among the returned matches, preserving
model order for ties. If model files are missing, the page reports that
local search is unavailable instead of contacting an API.

Hiding the tab locks the workspace. Locking also clears the query and results
and disposes the search worker. Renewal in another tab requires a fresh PIN
at the next authorization check. Capture validates the live session for each
write; if it changes, previously committed encrypted rows are not rolled back.
The transient session generation does not replace the persisted PIN owner.
