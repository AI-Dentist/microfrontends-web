import { vi } from 'vitest';
import { LOCAL_EMBEDDINGS_MODEL, LOCAL_EMBEDDINGS_REVISION } from './local-ai.protocol';

const mocks = vi.hoisted(() => ({ pipeline: vi.fn(), fetch: vi.fn(), AutoTokenizer: { from_pretrained: vi.fn() }, AutoModelForSequenceClassification: { from_pretrained: vi.fn() }, ZeroShotClassificationPipeline: vi.fn(), XLMRobertaTokenizer: vi.fn(), AutoModel: { from_pretrained: vi.fn() }, BertTokenizer: vi.fn(), FeatureExtractionPipeline: vi.fn(), cache: { match: vi.fn(), put: vi.fn() }, env: { fetch: vi.fn(), allowLocalModels: true, allowRemoteModels: true, useBrowserCache: false, useWasmCache: true, cacheKey: 'transformers-cache', backends: { onnx: { wasm: {} } } } }));
vi.mock('@huggingface/transformers', () => mocks);

const EMBEDDINGS_ROOT = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/';
const CLASSIFIER_ROOT = 'https://huggingface.co/onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX/resolve/ca5daf3d11b6c4b3143b1f4602a2edfb64c3ad7e/';
const PINNED_JSON = [`${EMBEDDINGS_ROOT}tokenizer.json`, `${EMBEDDINGS_ROOT}tokenizer_config.json`, `${CLASSIFIER_ROOT}tokenizer.json`, `${CLASSIFIER_ROOT}tokenizer_config.json`];
const fixture = (url: string) => url.endsWith('tokenizer_config.json')
  ? { tokenizer_class: url.startsWith(EMBEDDINGS_ROOT) ? 'BertTokenizer' : 'XLMRobertaTokenizer', model_max_length: 512 }
  : { model: { type: 'Unigram' } };

// Pipeline contract tests only: no model artifacts or neural inference are downloaded.
describe('dedicated local AI worker contract', () => {
  let receive: (event: MessageEvent) => Promise<void>;
  let messages: any[];
  let embed: ReturnType<typeof vi.fn>;
  let classify: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    vi.resetModules();
    mocks.env.useWasmCache = true;
    messages = [];
    mocks.env.fetch = mocks.fetch.mockReset().mockRejectedValue(new Error('Unexpected resource request'));
    vi.stubGlobal('navigator', { userAgent: 'Worker fixture' });
    embed = vi.fn(async (texts: string[]) => ({ tolist: () => texts.map((text) => text.includes('muela') ? [1, 0] : [0, 1]) }));
    classify = vi.fn(async () => ({ labels: ['alquiler del consultorio', 'insumos odontológicos', 'servicios básicos', 'mantenimiento y reparación de equipos', 'otros gastos'], scores: [0.7, 0.2, 0.08, 0, 0.02] }));
    Object.assign(embed, { dispose: vi.fn(async () => undefined) });
    mocks.cache.match.mockReset().mockImplementation(async (url: string) => new Response(JSON.stringify(fixture(url))));
    mocks.cache.put.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('caches', { open: vi.fn(async () => ({ ...mocks.cache, keys: async () => [] })) });
    mocks.XLMRobertaTokenizer.mockReset().mockImplementation(function () { return { fixture: 'tokenizer' }; });
    mocks.AutoTokenizer.from_pretrained.mockReset().mockResolvedValue({ fixture: 'tokenizer' });
    mocks.AutoModelForSequenceClassification.from_pretrained.mockReset().mockResolvedValue({ dispose: vi.fn(async () => undefined) });
    mocks.ZeroShotClassificationPipeline.mockReset().mockImplementation(function () { return classify; });
    mocks.pipeline.mockReset().mockRejectedValue(new Error('Unpinned SDK pipeline preflight'));
    mocks.BertTokenizer.mockReset().mockImplementation(function () { return { fixture: 'bert' }; });
    mocks.AutoModel.from_pretrained.mockReset().mockResolvedValue({ dispose: vi.fn(async () => undefined) });
    mocks.FeatureExtractionPipeline.mockReset().mockImplementation(function () { return embed; });
    vi.stubGlobal('addEventListener', (type: string, listener: any) => { if (type === 'message') receive = listener; });
    vi.stubGlobal('postMessage', (message: any) => messages.push(message));
    await import('./local-ai.worker');
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const init = { type: 'init', model: LOCAL_EMBEDDINGS_MODEL, allowRemote: true };
  it('keeps model caching but leaves runtime requests to the release controller', () => {
    expect(mocks.env.useBrowserCache).toBe(true);
    expect(mocks.env.useWasmCache).toBe(false);
    expect(mocks.AutoModel.from_pretrained).not.toHaveBeenCalled();
  });
  it('uses exact q8 WASM embedding and Spanish NLI sessions, cache only, and single-flight initialization', async () => {
    expect(LOCAL_EMBEDDINGS_MODEL).toBe('Xenova/all-MiniLM-L6-v2');
    await Promise.all([receive({ data: init } as MessageEvent), receive({ data: init } as MessageEvent)]);
    expect(mocks.AutoModel.from_pretrained).toHaveBeenCalledTimes(1);
    expect(mocks.AutoModel.from_pretrained).toHaveBeenCalledWith('Xenova/all-MiniLM-L6-v2', expect.objectContaining({ dtype: 'q8', device: 'wasm', revision: LOCAL_EMBEDDINGS_REVISION }));
    expect(mocks.FeatureExtractionPipeline).toHaveBeenCalledTimes(1);
    expect(mocks.BertTokenizer).toHaveBeenCalledTimes(1);
    expect(mocks.XLMRobertaTokenizer).toHaveBeenCalledTimes(1);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).toHaveBeenCalledTimes(1);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).toHaveBeenCalledWith('onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX', expect.objectContaining({ dtype: 'q8', device: 'wasm', revision: 'ca5daf3d11b6c4b3143b1f4602a2edfb64c3ad7e' }));
    expect(mocks.ZeroShotClassificationPipeline).toHaveBeenCalledTimes(1);
    expect(mocks.env.allowLocalModels).toBe(false);
    expect(mocks.env.allowRemoteModels).toBe(true);
    expect(mocks.env.fetch).toBe(mocks.fetch);
    expect(mocks.env.useBrowserCache).toBe(true);
    expect(messages.at(-1)).toMatchObject({ type: 'status', status: 'ready' });
  });
  it.each([true, false])('requests every artifact at its pinned revision, never at main (allowRemote %s)', async (allowRemote) => {
    // Installed SDK 4.3.1 pipeline() and AutoTokenizer drop revision before probing main.
    mocks.AutoTokenizer.from_pretrained.mockRejectedValue(new Error('Unpinned tokenizer metadata probe'));
    if (allowRemote) {
      mocks.cache.match.mockResolvedValue(undefined);
      mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(fixture(url))));
    }
    await receive({ data: { ...init, allowRemote } } as MessageEvent);
    expect(messages.at(-1)).toMatchObject({ status: 'ready' });
    expect(LOCAL_EMBEDDINGS_REVISION).toBe('751bff37182d3f1213fa05d7196b954e230abad9');
    expect(mocks.pipeline).not.toHaveBeenCalled();
    expect(mocks.AutoTokenizer.from_pretrained).not.toHaveBeenCalled();
    expect(mocks.cache.match.mock.calls.map(([url]) => url)).toEqual(PINNED_JSON);
    expect(mocks.fetch.mock.calls.map(([url]) => url)).toEqual(allowRemote ? PINNED_JSON : []);
    expect(mocks.AutoModel.from_pretrained.mock.calls.map(([, options]) => options.revision)).toEqual(['751bff37182d3f1213fa05d7196b954e230abad9']);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained.mock.calls.map(([, options]) => options.revision)).toEqual(['ca5daf3d11b6c4b3143b1f4602a2edfb64c3ad7e']);
    expect(mocks.BertTokenizer).toHaveBeenCalledWith({ model: { type: 'Unigram' } }, { tokenizer_class: 'BertTokenizer', model_max_length: 512 });
    expect(mocks.XLMRobertaTokenizer).toHaveBeenCalledWith({ model: { type: 'Unigram' } }, { tokenizer_class: 'XLMRobertaTokenizer', model_max_length: 512 });
    expect(mocks.FeatureExtractionPipeline).toHaveBeenCalledWith(expect.objectContaining({ task: 'feature-extraction' }));
    expect(mocks.ZeroShotClassificationPipeline).toHaveBeenCalledWith(expect.objectContaining({ task: 'zero-shot-classification' }));
  });

  it.each([false, true])('reuses verified legacy main artifacts without downloading (remote %s)', async allowRemote => {
    const legacy = EMBEDDINGS_ROOT.replace(LOCAL_EMBEDDINGS_REVISION, 'main');
    const files = ['tokenizer.json', 'tokenizer_config.json', 'config.json', 'onnx/model_quantized.onnx'];
    const hashes = [
      'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
      '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
      '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
      'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
    ];
    const entries = new Map(files.map(file => [legacy + file, new Response(JSON.stringify(fixture(EMBEDDINGS_ROOT + file)))]));
    const cache = {
      keys: async () => [...entries.keys()].map(url => ({ url })),
      match: async (url: string) => url.startsWith(CLASSIFIER_ROOT)
        ? new Response(JSON.stringify(fixture(url))) : entries.get(url)?.clone(),
      put: async (url: string, response: Response) => { entries.set(url, response); },
    };
    vi.stubGlobal('caches', { open: async () => cache });
    const digest = vi.fn(async () => Uint8Array.from(hashes.shift()!.match(/../g)!, h => parseInt(h, 16)).buffer);
    vi.stubGlobal('crypto', { subtle: { digest } });
    await receive({ data: { ...init, allowRemote } } as MessageEvent);
    expect(messages.at(-1)).toMatchObject({ status: 'ready' });
    expect(digest).toHaveBeenCalledTimes(4);
    for (const file of files) {
      expect(await entries.get(EMBEDDINGS_ROOT + file)?.clone().text()).toBe(await entries.get(legacy + file)!.clone().text());
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('rejects legacy bytes not matching the pinned digest without offline fallback', async () => {
    const url = EMBEDDINGS_ROOT.replace(LOCAL_EMBEDDINGS_REVISION, 'main') + 'tokenizer.json';
    mocks.cache.match.mockImplementation(async key => key === url ? new Response('wrong revision') : undefined);
    vi.stubGlobal('caches', { open: async () => ({ ...mocks.cache, keys: async () => [{ url }] }) });
    const digest = vi.fn(async () => new Uint8Array(32).buffer);
    vi.stubGlobal('crypto', { subtle: { digest } });
    await receive({ data: { ...init, allowRemote: false } } as MessageEvent);
    expect(digest).toHaveBeenCalledOnce();
    expect(messages.at(-1)).toMatchObject({ status: 'unavailable' });
    expect(mocks.cache.put).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('disposes the embedding model when its pipeline cannot be built', async () => {
    const dispose = vi.fn(async () => undefined);
    mocks.AutoModel.from_pretrained.mockResolvedValue({ dispose });
    mocks.FeatureExtractionPipeline.mockImplementation(function () { throw new Error('pipeline fixture'); });
    await receive({ data: init } as MessageEvent);
    expect(messages.at(-1)).toMatchObject({ status: 'error' });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).not.toHaveBeenCalled();
  });

  it('loads online tokenizer cache misses anonymously at the pin and stores only validated responses', async () => {
    mocks.cache.match.mockResolvedValue(undefined);
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(fixture(url))));
    await receive({ data: init } as MessageEvent);
    expect(messages.at(-1)).toEqual({ type: 'status', status: 'ready', progress: 100, device: 'wasm' });
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    expect(mocks.cache.put).toHaveBeenCalledTimes(4);
    for (const [url, options] of mocks.fetch.mock.calls) {
      expect(PINNED_JSON).toContain(url);
      expect(options).toEqual({ credentials: 'omit' });
      const stored = mocks.cache.put.mock.calls.find(([key]) => key === url);
      expect(stored).toBeDefined();
      expect(await stored![1].json()).toEqual(fixture(url));
    }
  });
  it('rejects an offline tokenizer cache miss after embedding hits without any resource fallback or ready', async () => {
    modelCache(true);
    mocks.cache.match.mockImplementation(async (url: string) => url.startsWith(EMBEDDINGS_ROOT) ? new Response(JSON.stringify(fixture(url))) : undefined);
    await receive({ data: { ...init, allowRemote: false } } as MessageEvent);
    expect(messages).toEqual([
      { type: 'status', status: 'loading', device: 'wasm' },
      { type: 'status', status: 'unavailable', error: 'No se pudieron cargar los modelos de IA local.' },
    ]);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.cache.put).not.toHaveBeenCalled();
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).not.toHaveBeenCalled();
    expect((embed as any).dispose).toHaveBeenCalledTimes(1);
  });
  const onlyMissing = (root: string) => mocks.cache.match.mockImplementation(async (url: string) =>
    url.startsWith(root) ? undefined : new Response(JSON.stringify(fixture(url))));
  it.each([
    ['embeddings', 'invalid JSON'], ['embeddings', 'invalid tokenizer'], ['classifier', 'invalid JSON'], ['classifier', 'invalid tokenizer'],
  ])('rejects %s %s before storing downloaded artifacts or exposing ready', async (model, failure) => {
    const embeddings = model === 'embeddings';
    onlyMissing(embeddings ? EMBEDDINGS_ROOT : CLASSIFIER_ROOT);
    mocks.fetch.mockImplementation(async (url: string) => new Response(failure === 'invalid JSON' ? 'broken JSON' : JSON.stringify(fixture(url))));
    if (failure === 'invalid tokenizer') (embeddings ? mocks.BertTokenizer : mocks.XLMRobertaTokenizer).mockImplementation(function () { throw new Error('Invalid tokenizer fixture'); });
    await receive({ data: init } as MessageEvent);
    expect(messages).toEqual([
      { type: 'status', status: 'loading', device: 'wasm' },
      { type: 'status', status: 'error', error: 'No se pudieron cargar los modelos de IA local.' },
    ]);
    expect(mocks.cache.put).not.toHaveBeenCalled();
    expect(mocks.AutoModel.from_pretrained).toHaveBeenCalledTimes(embeddings ? 0 : 1);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).not.toHaveBeenCalled();
    expect((embed as any).dispose).toHaveBeenCalledTimes(embeddings ? 0 : 1);
  });
  it.each(['embeddings', 'classifier'])('does not claim ready when %s tokenizer persistence fails', async (model) => {
    const embeddings = model === 'embeddings';
    onlyMissing(embeddings ? EMBEDDINGS_ROOT : CLASSIFIER_ROOT);
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(fixture(url))));
    mocks.cache.put.mockRejectedValueOnce(new Error('Cache write denied'));
    await receive({ data: init } as MessageEvent);
    expect(messages.at(-1)).toEqual({ type: 'status', status: 'error', error: 'No se pudieron cargar los modelos de IA local.' });
    expect(messages.some((message) => message.status === 'ready')).toBe(false);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).not.toHaveBeenCalled();
    expect((embed as any).dispose).toHaveBeenCalledTimes(embeddings ? 0 : 1);
  });
  // Modeled SDK 4.3.1 guard/cache ordering, NOT real neural/browser cache evidence.
  function modelCache(complete: boolean) {
    const load = async () => {
      if (!mocks.env.allowLocalModels && !mocks.env.allowRemoteModels) throw new Error('Both sources disabled before cache');
      if (!complete) {
        await mocks.env.fetch('/models/fixture/config.json');
        throw new Error('Cache miss');
      }
      return { dispose: vi.fn(async () => undefined) };
    };
    mocks.AutoModel.from_pretrained.mockImplementation(load);
    mocks.AutoModelForSequenceClassification.from_pretrained.mockImplementation(load);
  }
  it('initializes both sessions from a modeled completed cache offline', async () => {
    modelCache(true);
    await receive({ data: { ...init, allowRemote: false } } as MessageEvent);
    expect(messages).toEqual([
      { type: 'status', status: 'loading', device: 'wasm' },
      { type: 'status', status: 'ready', progress: 100, device: 'wasm' },
    ]);
    expect(mocks.AutoModel.from_pretrained).toHaveBeenCalledTimes(1);
    expect(mocks.XLMRobertaTokenizer).toHaveBeenCalledTimes(1);
    expect(mocks.AutoModelForSequenceClassification.from_pretrained).toHaveBeenCalledTimes(1);
    expect(mocks.env.allowRemoteModels).toBe(false);
    expect(mocks.env.useBrowserCache).toBe(true);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
    expect(classify).not.toHaveBeenCalled();
  });
  it('reports a modeled cold cache unavailable without ready or resource fallback; online retry restores loading', async () => {
    modelCache(false);
    await receive({ data: { ...init, allowRemote: false } } as MessageEvent);
    expect(messages).toEqual([
      { type: 'status', status: 'loading', device: 'wasm' },
      { type: 'status', status: 'unavailable', error: 'No se pudieron cargar los modelos de IA local.' },
    ]);
    expect(mocks.env.allowRemoteModels).toBe(false);
    await expect(mocks.env.fetch('https://huggingface.co/fixture')).rejects.toThrow();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
    expect(classify).not.toHaveBeenCalled();
    modelCache(true);
    await receive({ data: init } as MessageEvent);
    expect(mocks.env.allowLocalModels).toBe(false);
    expect(mocks.env.allowRemoteModels).toBe(true);
    expect(mocks.env.fetch).toBe(mocks.fetch);
    expect(messages.at(-1)).toEqual({ type: 'status', status: 'ready', progress: 100, device: 'wasm' });
  });
  it('waits for both real session promises before ready and reports actual progress', async () => {
    let release!: () => void;
    mocks.AutoModel.from_pretrained.mockImplementation(async (_model: string, options: any) => {
      options.progress_callback({ status: 'progress', progress: 37 });
      return { dispose: vi.fn(async () => undefined) };
    });
    mocks.AutoModelForSequenceClassification.from_pretrained.mockImplementation(async (_model: string, options: any) => {
      options.progress_callback({ status: 'progress', progress: 37 });
      return new Promise((resolve) => { release = () => resolve({ dispose: vi.fn(async () => undefined) }); });
    });
    const loading = receive({ data: init } as MessageEvent);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(messages.some((m) => m.status === 'ready')).toBe(false);
    expect(messages).toContainEqual(expect.objectContaining({ status: 'downloading', progress: 37 }));
    release(); await loading;
    expect(messages.at(-1).status).toBe('ready');
  });
  it('mean-pools normalized embeddings and ranks by cosine in the worker; service edits never reuse old vectors', async () => {
    await receive({ data: init } as MessageEvent);
    const search = { type: 'search', requestId: 7, query: 'sacar muela podrida', items: [{ id: 'a', text: 'muela' }, { id: 'b', text: 'limpieza' }], limit: 1, minScore: 0.3 };
    await receive({ data: search } as MessageEvent);
    expect(embed).toHaveBeenCalledWith(['sacar muela podrida', 'muela', 'limpieza'], { pooling: 'mean', normalize: true });
    expect(messages.at(-1)).toEqual({ type: 'search-result', requestId: 7, results: [{ id: 'a', score: 1 }] });
    await receive({ data: { ...search, requestId: 8, items: [{ id: 'a', text: 'limpieza' }] } } as MessageEvent);
    expect(messages.at(-1)).toEqual({ type: 'search-result', requestId: 8, results: [] });
  });
  it('maps only genuine zero-shot output, not input keywords, to the five accounting categories', async () => {
    await receive({ data: init } as MessageEvent);
    await receive({ data: { type: 'classify', requestId: 9, text: 'luz agua guantes' } } as MessageEvent);
    expect(classify).toHaveBeenCalledWith('luz agua guantes', ['servicios básicos', 'insumos odontológicos', 'alquiler del consultorio', 'mantenimiento y reparación de equipos', 'otros gastos'], { hypothesis_template: 'Este gasto corresponde a {}.', multi_label: false });
    expect(messages.at(-1)).toEqual({ type: 'classify-result', requestId: 9, result: { category: 'ALQUILER', score: 0.7, scores: { ALQUILER: 0.7, INSUMOS: 0.2, SERVICIOS_BASICOS: 0.08, MANTENIMIENTO: 0, OTROS: 0.02 } } });
  });
  it('fails visibly on session or model-output failure with no manufactured category', async () => {
    mocks.AutoModel.from_pretrained.mockRejectedValueOnce(new Error('session unavailable'));
    await receive({ data: init } as MessageEvent);
    expect(messages.at(-1)).toMatchObject({ status: 'error' });
    expect(messages.some((m) => m.status === 'ready')).toBe(false);
    // Retry is explicit and starts fresh, never reuses incompatible persisted vectors.
    await receive({ data: init } as MessageEvent);
    classify.mockResolvedValueOnce({ labels: ['unknown'], scores: [1] });
    await receive({ data: { type: 'classify', requestId: 10, text: 'anything' } } as MessageEvent);
    expect(messages.at(-1)).toMatchObject({ type: 'request-error', requestId: 10 });
  });
});
