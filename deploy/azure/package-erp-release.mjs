import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inspectPublicReleaseDraft, writePublicRelease } from '../../scripts/platform-artifacts.mjs';
import {
  azurePublicLayout, azurePublicOwner, createPublicInventory, ownedOrtPublicAssetPaths,
  publicAttestation, reviewedLoaderContract, runtimeAdapter, runtimeContracts,
} from '../../scripts/erp-public-inventory.mjs';

const usage = 'Usage: node deploy/azure/package-erp-release.mjs <erp-output> <shell-output>';

async function packageRelease(erpDir, shellDir) {
  const { shellBaseUrl, erpBaseUrl } = azurePublicLayout;
  const config = JSON.parse(await readFile(resolve(shellDir, 'platform-config.json'), 'utf8'));
  const options = { shellDir, erpDir, shellBaseUrl, erpBaseUrl, config };
  const draft = await inspectPublicReleaseDraft(options);
  if (draft.issues.length) throw Error(`Incomplete public graph: ${draft.issues[0].url}`);

  const roots = {
    shell: { root: 'shell', directory: shellDir, baseUrl: shellBaseUrl, files: ['erp-sw.js'] },
    erp: { root: 'erp', directory: erpDir, baseUrl: erpBaseUrl, files: ownedOrtPublicAssetPaths() },
  };
  function locate(url) {
    const root = azurePublicOwner(url);
    if (!root) throw Error('Unknown Azure asset owner');
    return { root, path: url.slice(roots[root].baseUrl.length) };
  }
  for (const { url } of draft.assets) {
    const { root, path } = locate(url);
    roots[root].files.push(path);
  }
  const loaderSites = draft.computedSites.map(({ url, moduleSha256, expressionSha256, pendingContract }) => {
    const site = { ...locate(url), moduleSha256, expressionSha256 };
    const adapter = reviewedLoaderContract(site) ?? (pendingContract === runtimeAdapter ? runtimeAdapter : null);
    if (!adapter) throw Error(`Unreviewed runtime: ${site.root}/${site.path}`);
    return { ...site, adapter };
  });
  const adapters = new Set(loaderSites.map(site => site.adapter));
  if (runtimeContracts.some(contract => !adapters.has(contract))) throw Error('Missing Azure public runtime contract');

  const inventory = await createPublicInventory({
    roots: Object.values(roots).map(r => ({ ...r, files: [...new Set(r.files)].sort() })),
    loaderSites,
    attestation: publicAttestation,
  });
  await writePublicRelease({ ...options, inventory }, resolve(shellDir, 'erp-public-release.json'));
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else {
    if (args.length !== 2 || args.some(arg => !arg || arg.startsWith('--'))) throw Error(usage);
    await packageRelease(...args);
  }
} catch (error) {
  console.error(`Azure ERP release generation failed: ${error.message}`);
  process.exitCode = 1;
}
