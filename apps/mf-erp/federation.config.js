import { withNativeFederation, shareAll } from '@angular-architects/native-federation/config';

const sharedConfig = { singleton: true, strictVersion: true, requiredVersion: 'auto' };

// Publish Angular secondary entry points so the shell and remotes reuse the same runtime.
const angularWithSecondaries = Object.fromEntries(
  ['@angular/common', '@angular/core', '@angular/forms', '@angular/platform-browser', '@angular/router'].map((pkg) => [
    pkg,
    { ...sharedConfig, includeSecondaries: { keepAll: true } },
  ]),
);

export default withNativeFederation({
  name: 'dental-erp-mfe1',

  exposes: {
    './Routes': './src/app/erp.routes.ts',
    // Offline-only private workspace entry; no hosted providers or API capability.
    './OfflineRoutes': './src/app/offline-entry.routes.ts',
  },

  shared: {
    ...shareAll(sharedConfig, { overrides: angularWithSecondaries }),

  },

  skip: [
    'rxjs/ajax',
    'rxjs/fetch',
    'rxjs/testing',
    'rxjs/webSocket',
    // Themes are app-local presentation data, not a shared runtime. Their wildcard
    // package exports cannot be fully enumerated as federation secondary entry points.
    // Bundle the preset so the exposed routes never depend on an incomplete theme import map.
    '@primeuix/themes',
    // Runs isolated inside the local AI Web Worker; never shared with the shell.
    '@huggingface/transformers',
  ],

  features: {
    denseChunking: false,
    denseExternals: true,
    strictImports: false,
  },
});
