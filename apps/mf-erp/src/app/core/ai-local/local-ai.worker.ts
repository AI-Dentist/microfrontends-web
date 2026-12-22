/// <reference lib="webworker" />
import { env, AutoModel, AutoModelForSequenceClassification, BertTokenizer, FeatureExtractionPipeline, XLMRobertaTokenizer, ZeroShotClassificationPipeline } from '@huggingface/transformers';
import {
  EXPENSE_LABELS, LOCAL_CLASSIFIER_MODEL, LOCAL_CLASSIFIER_REVISION, LOCAL_EMBEDDINGS_MODEL, LOCAL_EMBEDDINGS_REVISION,
  type ClassificationScores, type LocalAiRequest, type LocalAiResponse,
} from './local-ai.protocol';
import { resolveOrtWasmPaths } from './onnx-runtime-paths';
import { EXPENSE_CATEGORIES, rankBySimilarity } from './semantic-math';

// Only artifact GETs go to the model hub; user text stays inside this dedicated worker.
// Never probe the shell/backend's /models directory. HF's Cache API handles artifact reuse.
env.allowLocalModels = false;
env.useBrowserCache = true;
// Keep model caching, but let the release controller verify ORT code and WASM by URL.
env.useWasmCache = false;
const fetchModelResource = env.fetch;
const denyOfflineResource = async (): Promise<never> => { throw new Error('Offline model resource cache miss'); };
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = resolveOrtWasmPaths(import.meta.url, {
    userAgent: navigator.userAgent, hasWebGpu: 'gpu' in navigator,
  });
  // Avoid nested cross-origin worker construction in federated deployments.
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
}

let sessions: Promise<{ extractor: FeatureExtractionPipeline; classifier: ZeroShotClassificationPipeline }> | null = null;
// Intentionally memory-only: no legacy L12/Dexie vectors are read. Exact text is the
// key within this fixed L6 session, so edits/deletions cannot reuse a service ID's vector.
const embeddingCache = new Map<string, number[]>();
const MAX_VECTORS = 2048;
let work = Promise.resolve();
const post = (message: LocalAiResponse) => postMessage(message);

type TokenizerClass = typeof BertTokenizer | typeof XLMRobertaTokenizer;

async function loadTokenizer(Tokenizer: TokenizerClass, tokenizerClass: string, model: string, revision: string, allowRemote: boolean) {
  // All SDK 4.3 tokenizer loaders discover files at main before honoring revision.
  // Use the public constructor with exact pinned JSON and the SDK's browser cache.
  const cache = await caches.open(env.cacheKey);
  const resources = [];
  for (const file of ['tokenizer.json', 'tokenizer_config.json']) {
    const url = `https://huggingface.co/${model}/resolve/${revision}/${file}`;
    const cached = await cache.match(url);
    if (!cached && !allowRemote) throw new Error('Offline tokenizer cache miss');
    const response = cached ?? await env.fetch(url, { credentials: 'omit' });
    if (!response.ok) throw new Error('Tokenizer resource unavailable');
    const json = await response.clone().json();
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('Invalid tokenizer JSON');
    resources.push({ url, json, response: cached ? null : response });
  }
  if (resources[1].json.tokenizer_class !== tokenizerClass) throw new Error('Unsupported tokenizer');
  const tokenizer = new Tokenizer(resources[0].json, resources[1].json);
  // Invalid JSON/tokenizers never enter cache. Persistence failure is not ready.
  for (const resource of resources) if (resource.response) await cache.put(resource.url, resource.response);
  return tokenizer;
}

// SDK 4.3's pipeline() and AutoTokenizer file-discovery preflights omit revision. Public
// direct loaders pin every artifact instead of probing unversioned main.
async function loadPinned<M extends { dispose(): Promise<unknown> }, P>(
  loader: { from_pretrained(id: string, options: object): Promise<M> }, id: string, revision: string,
  tokenizer: () => Promise<InstanceType<TokenizerClass>>, build: (model: M, tokenizer: InstanceType<TokenizerClass>) => P,
  progress: (info: { status: string; progress?: number }) => void,
) {
  const loadedTokenizer = await tokenizer();
  const model = await loader.from_pretrained(id, { dtype: 'q8', device: 'wasm', revision, progress_callback: progress });
  try {
    return build(model, loadedTokenizer);
  } catch (error) {
    await model.dispose();
    throw error;
  }
}

// Only promote bytes identical to the pinned embedding revision. Never fetch
// main, trust its URL alone, overwrite a pin, or migrate executable assets.
async function migrateEmbeddingCache() {
  const digests = {
    'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
    'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
    'config.json': '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
    'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
  };
  const root = `https://huggingface.co/${LOCAL_EMBEDDINGS_MODEL}/resolve/`;
  const cache = await caches.open(env.cacheKey);
  const urls = new Set((await cache.keys()).map(request => request.url));
  for (const [file, expected] of Object.entries(digests)) {
    const legacy = root + 'main/' + file;
    const pinned = root + LOCAL_EMBEDDINGS_REVISION + '/' + file;
    if (!urls.has(legacy) || urls.has(pinned)) continue;
    const response = await cache.match(legacy);
    if (response?.status !== 200) continue;
    const bytes = await response.clone().arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const actual = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    if (actual === expected) await cache.put(pinned, response);
  }
}

function load(allowRemote: boolean) {
  if (sessions) return sessions;
  // SDK 4.3 requires one source enabled BEFORE checking cache. Offline local
  // loading admits cache hits; its supported fetch hook denies cache-miss probes
  // (including /models), without changing global fetch or online SDK behavior.
  env.allowLocalModels = !allowRemote;
  env.allowRemoteModels = allowRemote;
  env.fetch = allowRemote ? fetchModelResource : denyOfflineResource;
  post({ type: 'status', status: 'loading', device: 'wasm' });
  const progress = (info: { status: string; progress?: number }) => {
    if ((info.status === 'progress' || info.status === 'progress_total') && Number.isFinite(info.progress)) {
      // Per-file progress is not proof that either model has finished initializing.
      post({ type: 'status', status: 'downloading', progress: Math.min(99, Math.max(0, Math.round(info.progress!))), device: 'wasm' });
    }
  };
  sessions = (async () => {
    // Migration is optional: on cache/quota errors the pinned loaders still
    // enforce the normal offline miss or online download policy.
    await migrateEmbeddingCache().catch(() => undefined);
    // Sequential creation bounds peak initialization memory; the promise single-flights both.
    const extractor = await loadPinned(AutoModel, LOCAL_EMBEDDINGS_MODEL, LOCAL_EMBEDDINGS_REVISION,
      () => loadTokenizer(BertTokenizer, 'BertTokenizer', LOCAL_EMBEDDINGS_MODEL, LOCAL_EMBEDDINGS_REVISION, allowRemote),
      (model, tokenizer) => new FeatureExtractionPipeline({ task: 'feature-extraction', model, tokenizer }), progress);
    try {
      const classifier = await loadPinned(AutoModelForSequenceClassification, LOCAL_CLASSIFIER_MODEL, LOCAL_CLASSIFIER_REVISION,
        () => loadTokenizer(XLMRobertaTokenizer, 'XLMRobertaTokenizer', LOCAL_CLASSIFIER_MODEL, LOCAL_CLASSIFIER_REVISION, allowRemote),
        (model, tokenizer) => new ZeroShotClassificationPipeline({ task: 'zero-shot-classification', model, tokenizer }), progress);
      post({ type: 'status', status: 'ready', progress: 100, device: 'wasm' });
      return { extractor, classifier };
    } catch (error) {
      await extractor.dispose();
      throw error;
    }
  })();
  return sessions;
}

async function embed(extractor: FeatureExtractionPipeline, texts: string[]): Promise<number[][]> {
  const vectors = new Map<string, number[]>();
  const missing = [...new Set(texts)].filter((text) => {
    const cached = embeddingCache.get(text);
    if (cached) vectors.set(text, cached);
    return !cached;
  });
  for (let i = 0; i < missing.length; i += 32) {
    const batch = missing.slice(i, i + 32);
    const output = await extractor(batch, { pooling: 'mean', normalize: true });
    const rows = output.tolist() as number[][];
    if (rows.length !== batch.length || rows.some((row) => !Array.isArray(row) || !row.length || row.some((v) => !Number.isFinite(v)))) {
      throw new Error('Invalid embedding output');
    }
    rows.forEach((vector, index) => {
      vectors.set(batch[index], vector);
      embeddingCache.set(batch[index], vector);
      if (embeddingCache.size > MAX_VECTORS) embeddingCache.delete(embeddingCache.keys().next().value!);
    });
  }
  return texts.map((text) => vectors.get(text)!);
}

async function classify(classifier: ZeroShotClassificationPipeline, text: string): Promise<ClassificationScores> {
  const output = await classifier(text, Object.values(EXPENSE_LABELS), {
    hypothesis_template: 'Este gasto corresponde a {}.', multi_label: false,
  });
  if (Array.isArray(output) || output.labels.length !== EXPENSE_CATEGORIES.length || output.scores.length !== EXPENSE_CATEGORIES.length || new Set(output.labels).size !== EXPENSE_CATEGORIES.length) {
    throw new Error('Invalid zero-shot output');
  }
  const scores = {} as ClassificationScores['scores'];
  for (const category of EXPENSE_CATEGORIES) {
    const index = output.labels.indexOf(EXPENSE_LABELS[category]);
    const score = output.scores[index];
    if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error('Invalid zero-shot score');
    scores[category] = score;
  }
  const category = EXPENSE_CATEGORIES.reduce((best, current) => scores[current] > scores[best] ? current : best);
  return { category, score: scores[category], scores };
}

addEventListener('message', async ({ data }: MessageEvent<LocalAiRequest>) => {
  if (data?.type === 'init') {
    try {
      if (data.model !== LOCAL_EMBEDDINGS_MODEL) throw new Error('Unsupported model');
      await load(data.allowRemote);
    } catch {
      sessions = null;
      embeddingCache.clear();
      post({ type: 'status', status: data.allowRemote ? 'error' : 'unavailable', error: 'No se pudieron cargar los modelos de IA local.' });
    }
    return;
  }
  // ORT pipelines and the vector cache are serialized; response IDs still correlate callers.
  const current = work.then(async () => {
    try {
      if (!data || !('requestId' in data) || !Number.isSafeInteger(data.requestId)) throw new Error('Invalid request');
      if (!sessions) throw new Error('Models unavailable');
      const { extractor, classifier } = await sessions;
      if (data.type === 'search') {
        const [query, ...vectors] = await embed(extractor, [data.query, ...data.items.map((item) => item.text)]);
        const results = rankBySimilarity(query, data.items.map((item, i) => ({ id: item.id, vector: vectors[i] })), { limit: data.limit, minScore: data.minScore });
        post({ type: 'search-result', requestId: data.requestId, results });
      } else if (data.type === 'classify') {
        post({ type: 'classify-result', requestId: data.requestId, result: await classify(classifier, data.text) });
      } else throw new Error('Unknown request');
    } catch {
      // Never echo user/expense text or runtime URLs in errors.
      post({ type: 'request-error', requestId: data?.requestId, message: 'La inferencia de IA local no está disponible.' });
    }
  });
  work = current;
  await current;
});
