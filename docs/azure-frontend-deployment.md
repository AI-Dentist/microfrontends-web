# Deploy Shell and ERP on Azure

The Azure edge terminates TLS at `https://20-83-242-208.sslip.io`. This repository supplies `shell-web:80` and `mf-erp-web:80` on external `dental-net`; neither service publishes a host port. The coordinator owns the network, Caddy, Gateway, SSH keys, host bootstrap and rollout.

## Coordinator setup

1. Place this public repository at `/home/azureuser/deploy/microfrontends-web` and create/connect `dental-net` to the edge.
2. Copy the approved non-secret `deploy/azure/env.template` to root `.env` on that server; it only selects `COMPOSE_FILE=deploy/azure/compose.yml`. Root `.env` is ignored by Git and Docker. Template naming follows deploy-contract decision L7, not `.env.example`.
3. Configure GitHub Actions secret `AZURE_SSH_KEY` using the dedicated CI key, never an administrator private key. The public-repo workflow runs `git pull --ff-only && docker compose up -d --build --remove-orphans` from the deployment root only on manual dispatch from `main`.
4. Preserve `/remotes/erp/*` to `mf-erp-web:80`; route other frontend requests to `shell-web:80`. `/api/*` and `/mcp` belong to the Gateway, not the static containers. Only the edge publishes 80/443.

## Build-time production manifest

`deploy/azure/Dockerfile` has final targets `shell-web` and `mf-erp-web`. Node 24 builds both Angular apps with pinned pnpm 10.32.1 and frozen app lockfiles. The shell image copies the ERP build output into its builder and runs:

```sh
node deploy/azure/write-platform-config.mjs <erp-browser-output> <shell-browser-output>
```

The generator requires exactly one actual `styles-*.css` plus `remoteEntry.json`, validates the manifest with the existing schema-v1 HTTPS validator, then writes `/platform-config.json` into the shell output. Missing/ambiguous styles fail the build without replacing the previous manifest. It never guesses a hash or changes schema/security validation.

ERP entry/CSS use the Azure `/remotes/erp/` prefix. Operations ESM/CSS use `https://100-60-248-245.sslip.io/remotes/operations/remote.js` and `remote.css`; Clinical uses `https://35-237-1-132.sslip.io/remotes/clinical/remote.js` and `remote.css`. API bases are same-origin Gateway paths. Module failure stays local to its session, and the shell's unused local `/remotes/clinical/` prefix returns 503 rather than SPA HTML. Missing static assets return real 404; shell deep links use SPA fallback. Manifest delivery and stable ERP remote paths use no-store.

The generated config uses the existing GCP OIDC issuer (`https://auth.35-237-1-132.sslip.io/realms/dental-erp`) with client ID `mf-erp` and Azure callback URLs. This is not proof of live auth, CSP, model downloads or provider integration; those remain operator validation.

## ERP offline assets and release

The ERP builder runs the existing `publishOwnedOrtRuntime` publisher after the Angular build. It copies the two owned ONNX Runtime MJS/WASM variants and the root asyncify WASM fallback from the matching installed SDK into that build's browser output. Both build stages that consume ERP output use that same directory; the ERP image serves it under `/remotes/erp/`. No model downloads or signer setup are part of this step.

After writing `/platform-config.json`, the shell builder runs:

```sh
node deploy/azure/package-erp-release.mjs <erp-browser-output> <shell-browser-output>
```

The packager reads that exact production config, inventories the closed public graph plus `erp-sw.js` and the five owned ONNX files, and writes a new `erp-public-release.json` only after audited release generation succeeds. It does not scan directories for files to publish. Only the exact Azure layout uses same-origin ownership: `/remotes/erp/` belongs to the ERP image, other `/remotes/` paths are excluded, and dependencies cannot cross roots. Other overlapping inventories remain invalid. Missing assets, unknown emitted loader sites, missing required runtime contracts, or an existing output fail the build rather than publishing a partial or stale manifest.

The shell serves `/erp-sw.js` as JavaScript and both `/erp-public-release.json` URLs (with and without `?update=1`) as no-store responses. Missing files return real 404s. Packaging alone does not demonstrate offline reload.

## Verification and rollout

```sh
docker compose --env-file deploy/azure/env.template -f deploy/azure/compose.yml config
docker build -f deploy/azure/Dockerfile --target shell-web -t dental-shell-web .
docker build -f deploy/azure/Dockerfile --target mf-erp-web -t dental-mf-erp-web .
```

Verify internal `/health`, `/platform-config.json`, the ERP entry, actual hashed CSS, JS/MJS/WASM assets and real missing-file errors. Images copy complete outputs (chunks, workers, fonts and WASM), not only entrypoints. The root Docker context excludes local dependencies/caches, credentials and secret paths.

Verify both release URLs return the same no-store JSON, every declared URL serves the matching bytes and MIME type without a redirect, and the release's validated public config matches `/platform-config.json`. In a fresh browser, confirm the worker installs and controls the shell. Test signed read-only PIN consultation and local inference after offline restart separately, using only the existing managed signer for production acceptance.

The workflow scans the SSH host key then uses strict checking against that scan; the initial scan is trust-on-first-scan, not independent host identity proof. Coordinate host identity and CI permissions separately. Pushes do not trigger deployment, but this repository work does not itself bootstrap or inspect a live server. Retain prior images/artifacts for rollback; fixed-path redeployments can require a fresh browser session and coordinated shell/ERP rollout.
