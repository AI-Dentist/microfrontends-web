// Offline consultation and local AI demo against the built Shell and ERP. Synthetic signer and data only.
// Usage: node scripts/tests/erp-offline-demo.mjs <output-dir>   (build Shell and ERP first)
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,readdir,mkdir,mkdtemp,rm,realpath,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
import {webcrypto,randomUUID} from 'node:crypto';
import {root,artifacts,inspectPublicReleaseDraft,generatePublicRelease} from '../platform-artifacts.mjs';
import {createPublicInventory,publicAttestation,reviewedLoaderContract,ownedOrtPublicAssetPaths,publishOwnedOrtRuntime} from '../erp-public-inventory.mjs';

if(!process.argv[2]){console.error('Usage: node scripts/tests/erp-offline-demo.mjs <output-dir>');process.exit(2);}
const out=resolve(process.argv[2]);await mkdir(out,{recursive:true});

const protocol=await readFile(resolve(root,'apps/mf-erp/src/app/core/ai-local/local-ai.protocol.ts'),'utf8');
const declared=name=>{const m=new RegExp(`export const ${name} = '([^']+)'`).exec(protocol);assert.ok(m,name);return m[1];};
const models=[[declared('LOCAL_EMBEDDINGS_MODEL'),declared('LOCAL_EMBEDDINGS_REVISION')],[declared('LOCAL_CLASSIFIER_MODEL'),declared('LOCAL_CLASSIFIER_REVISION')]];
const allowedModelUrl=u=>u.protocol==='https:'&&u.hostname==='huggingface.co'&&models.some(([id,rev])=>u.pathname.startsWith(`/${id}/resolve/${rev}/`));

const PIN='482913',WRONG_PIN='000000';
const patient={id:randomUUID(),ciNit:'SINTCI-7731904',nombres:'Zulmira-SINT',apellidos:'Quenallata-SINT',telefonoWhatsapp:'SINTTEL-70099123',activo:true};
const tariff=[
  ['SINT-01','Extracción de tercer molar SINT','Sacar una muela del juicio incluida o erupcionada',350.5],
  ['SINT-02','Blanqueamiento dental SINT','Aclarar el color de los dientes manchados',480],
  ['SINT-03','Limpieza y profilaxis SINT','Eliminar sarro y placa bacteriana',120],
].map(([codigo,nombre,descripcion,precioBaseBs])=>({__typename:'ServicioOdontologico',id:randomUUID(),codigo,nombre,descripcion,precioBaseBs,activo:true,especialidad:null}));
const orderId=randomUUID();
const movement={id:randomUUID(),tipoMovimiento:'EGRESO',categoria:'INSUMOS',metodoPago:'EFECTIVO',montoBs:87.25,descripcion:'Guantes-SINTGASTO-5521',fechaMovimiento:new Date().toISOString()};
const markers=[patient.ciNit,patient.nombres,patient.apellidos,patient.telefonoWhatsapp,'Extracción de tercer molar SINT','Guantes-SINTGASTO-5521'];

// Ephemeral signer for both the fake OIDC tokens and the activation grant.
const keys=await webcrypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['sign','verify']);
const spki=Buffer.from(await webcrypto.subtle.exportKey('spki',keys.publicKey)).toString('base64');
const jwk={...await webcrypto.subtle.exportKey('jwk',keys.publicKey),kid:'demo',alg:'RS256',use:'sig'};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function jws(header,claims){const input=b64(header)+'.'+b64(claims);return input+'.'+Buffer.from(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(input))).toString('base64url');}

const state={config:null,manifest:null,shellOrigin:'',nonce:'',operations:[],unexpected:[]};
const servers=[];
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.wasm':'application/wasm','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.eot':'application/vnd.ms-fontobject','.otf':'font/otf'};
async function body(req){const chunks=[];for await(const c of req)chunks.push(c);return Buffer.concat(chunks).toString();}
async function graphql(req){
  const {query,variables}=JSON.parse(await body(req));
  if(!req.headers.authorization?.startsWith('Bearer '))return{errors:[{message:'unauthenticated'}]};
  const operation=/^\s*(?:query|mutation)\s+(\w+)/.exec(query)?.[1]??'anonymous';state.operations.push(operation);
  if(operation==='ActivateOffline'){
    const {workspaceId,deviceId,durationSeconds}=variables.input,issued=Date.now()-1000;
    const credencial=await jws({alg:'RS256',typ:'erp-offline-grant+jws',kid:'demo'},{version:1,grantId:randomUUID(),grantIssuer:'https://grant.invalid/demo',audience:'erp-offline-local-only',erpUserId:'44444444-4444-4444-8444-444444444444',identityIssuer:state.config.oidc.issuer,identitySubject:'synthetic-admin',role:'ADMIN',capabilities:['CASH','EXPENSES','MANUAL_ORDERS','PATIENTS'],workspaceId,deviceId,issuedAt:new Date(issued).toISOString(),expiresAt:new Date(issued+durationSeconds*1000).toISOString()});
    return{data:{activarJornadaOffline:{credencial,clavePublicaSpki:spki}}};
  }
  if(operation==='OfflineConsultation')return{data:{listarPacientes:[patient],listarServiciosOdontologicos:tariff.map(({id,nombre,precioBaseBs,activo})=>({id,nombre,precioBaseBs,activo})),
    listarOrdenesCobro:[{id:orderId,estado:'PARCIAL',saldoPendienteBs:210.4,paciente:{id:patient.id},cuotas:[{id:randomUUID(),numeroCuota:1,montoCuotaBs:105.2,estado:'PENDIENTE'}]}],
    obtenerFlujoCaja:{movimientos:[movement]}}};
  if(operation==='ListarServiciosOdontologicos')return{data:{listarServiciosOdontologicos:tariff}};
  if(operation==='ListarEspecialidades')return{data:{listarEspecialidades:[]}};
  state.unexpected.push('graphql:'+operation);return{errors:[{message:'not stubbed'}]};
}
async function serve(handler){
  const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');Promise.resolve(handler(req,res)).catch(()=>{res.writeHead(500);res.end();});});
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  const entry={origin:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(ok=>{if(!server.listening)return ok();server.close(ok);server.closeAllConnections();})};
  servers.push(entry);return entry;
}
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
async function serveFiles(directory,prefix,shell){
  const base=await realpath(resolve(root,directory));
  return serve(async(req,res)=>{
    const u=new URL(req.url,'http://loopback');
    if(!shell)res.setHeader('Access-Control-Allow-Origin',state.shellOrigin);
    if(shell&&u.pathname==='/api/erp/graphql'&&req.method==='POST')return json(res,await graphql(req));
    if(shell&&u.pathname==='/platform-config.json')return json(res,state.config);
    if(shell&&u.pathname==='/erp-public-release.json')return json(res,state.manifest);
    const path=decodeURIComponent(u.pathname);if(!path.startsWith(prefix)){res.writeHead(404);return res.end();}
    let file=resolve(base,path.slice(prefix.length)||'index.html');if(!file.startsWith(base+sep)){res.writeHead(403);return res.end();}
    try{if(!(await stat(file)).isFile())throw Error();}catch{if(shell&&!extname(path))file=resolve(base,'index.html');else{res.writeHead(404);return res.end();}}
    const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream'});res.end(bytes);
  });
}
async function identityProvider(){
  return serve(async(req,res)=>{
    res.setHeader('Access-Control-Allow-Origin','*');
    const u=new URL(req.url,'http://loopback'),issuer=state.config.oidc.issuer;
    if(u.pathname==='/realms/demo/.well-known/openid-configuration')return json(res,{issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',jwks_uri:issuer+'/jwks',end_session_endpoint:issuer+'/logout',response_types_supported:['code'],code_challenge_methods_supported:['S256']});
    if(u.pathname==='/realms/demo/jwks')return json(res,{keys:[jwk]});
    if(u.pathname==='/realms/demo/authorize'){
      assert.equal(u.searchParams.get('redirect_uri'),state.config.oidc.redirectUri);state.nonce=u.searchParams.get('nonce');
      const back=new URL(state.config.oidc.redirectUri);back.searchParams.set('code','synthetic-code');back.searchParams.set('state',u.searchParams.get('state'));
      res.writeHead(302,{Location:back.href});return res.end();
    }
    if(u.pathname==='/realms/demo/token'&&req.method==='POST'){
      const now=Math.floor(Date.now()/1000),common={iss:issuer,sub:'synthetic-admin',iat:now,exp:now+3600},header={alg:'RS256',typ:'JWT',kid:'demo'};
      return json(res,{token_type:'Bearer',access_token:await jws(header,{...common,aud:state.config.oidc.apiAudiences,azp:'mf-erp',realm_access:{roles:['ADMIN']}}),id_token:await jws(header,{...common,aud:'mf-erp',nonce:state.nonce})});
    }
    res.writeHead(404);res.end();
  });
}
async function release(shell,erp){
  await publishOwnedOrtRuntime(artifacts.erp);
  const opts={shellDir:resolve(root,artifacts.shell),erpDir:resolve(root,artifacts.erp),shellBaseUrl:shell.origin+'/',erpBaseUrl:erp.origin+'/releases/demo/',config:state.config};
  const draft=await inspectPublicReleaseDraft(opts);assert.deepEqual(draft.issues,[]);
  const roots=[{root:'shell',baseUrl:opts.shellBaseUrl,directory:opts.shellDir,files:[]},{root:'erp',baseUrl:opts.erpBaseUrl,directory:opts.erpDir,files:[]}];
  for(const a of draft.assets){const r=roots.find(r=>a.url.startsWith(r.baseUrl));assert.ok(r);r.files.push(a.url.slice(r.baseUrl.length));}
  roots[0].files.push('erp-sw.js');roots[1].files.push(...ownedOrtPublicAssetPaths());for(const r of roots)r.files=[...new Set(r.files)].sort();
  const loaderSites=draft.computedSites.map(s=>{const r=roots.find(r=>s.url.startsWith(r.baseUrl)),site={root:r.root,path:s.url.slice(r.baseUrl.length),moduleSha256:s.moduleSha256,expressionSha256:s.expressionSha256};
    site.adapter=s.pendingContract==='native-federation-load-module-v1'?s.pendingContract:reviewedLoaderContract(site);assert.ok(site.adapter,'unreviewed runtime: '+site.path);return site;});
  const inventory=await createPublicInventory({roots,loaderSites,attestation:publicAttestation});
  return generatePublicRelease({...opts,inventory});
}

const names=['Serve built Shell and ERP with a public release on loopback','Sign in, activate with PIN, save the consultation','Local AI: warm-up online, search offline with no network request','Reopen offline: rows hidden, wrong PIN rejected, right PIN shows rows and local search, lock clears both','No synthetic rows in plaintext in IndexedDB, Cache Storage or localStorage'];
const steps=names.map(name=>({name,status:'NOT RUN',evidence:{}}));
const network={modelRequests:[],forbidden:[],offline:[]};
let context,profile,page,current=0,offlinePhase=false;
const shot=async name=>{await page.screenshot({path:join(out,name+'.png'),fullPage:true});(steps[current].evidence.screenshots??=[]).push(join(out,name+'.png'));};
process.env.PLAYWRIGHT_BROWSERS_PATH=resolve(root,'apps/mf-erp/node_modules/.cache/playwright');
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS='1';
const {chromium}=createRequire(resolve(root,'apps/mf-erp/package.json'))('playwright');

// DNS is closed for everything except loopback and the model hub with its CDN.
async function launch(offline){
  context=await chromium.launchPersistentContext(profile,{headless:true,serviceWorkers:'allow',offline,viewport:{width:1280,height:900},
    args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE huggingface.co, EXCLUDE *.huggingface.co, EXCLUDE *.hf.co']});
  context.setDefaultTimeout(30000);
  context.on('request',r=>{
    const u=new URL(r.url());if(!/^https?:$/.test(u.protocol))return;
    if(offlinePhase)network.offline.push({url:u.origin+u.pathname,serviceWorker:!!r.serviceWorker?.()});
    if(u.hostname==='127.0.0.1'||r.redirectedFrom())return;
    if(allowedModelUrl(u))network.modelRequests.push(u.origin+u.pathname);else network.forbidden.push(u.origin+u.pathname);
  });
  page=context.pages()[0]??await context.newPage();
}
const ready=version=>page.waitForFunction(v=>window.erpPublicRuntime?.ready===true&&window.erpPublicRuntime.version===v,version);
const offlineSection=()=>page.locator('section.offline-workspace');
const visibleMarkers=async()=>{const text=await page.locator('body').innerText();return markers.filter(m=>text.includes(m));};
const scan=()=>page.evaluate(async markers=>{
  const found=[],counts={idbRecords:0,cacheEntries:0,localStorageKeys:localStorage.length,sessionStorageKeys:sessionStorage.length,databases:[]};
  const latin=new TextDecoder('latin1'),utf=new TextDecoder();
  const check=(where,text)=>{for(const m of markers){const raw=latin.decode(new TextEncoder().encode(m));if(text.includes(m)||text.includes(raw))found.push(where+': '+m);}};
  const flatten=async v=>{
    if(typeof v==='string')return v;
    if(v instanceof Blob)v=await v.arrayBuffer();
    if(v instanceof ArrayBuffer||ArrayBuffer.isView(v))return utf.decode(v);
    if(v instanceof Map||v instanceof Set)v=[...v];
    if(v&&typeof v==='object'){let s='';for(const [k,x] of Object.entries(v))s+=k+' '+await flatten(x)+'\n';return s;}
    return String(v);
  };
  for(const {name} of await indexedDB.databases()){
    counts.databases.push(name);
    const db=await new Promise((ok,no)=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
    for(const store of db.objectStoreNames){
      const all=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
      const s=db.transaction(store).objectStore(store),[k,v]=await Promise.all([all(s.getAllKeys()),all(s.getAll())]);
      counts.idbRecords+=v.length;check('indexedDB '+name+'/'+store,await flatten([k,v]));
    }
    db.close();
  }
  for(const name of await caches.keys()){const cache=await caches.open(name);for(const req of await cache.keys()){counts.cacheEntries++;const res=await cache.match(req);check('cache '+name+' '+req.url,req.url+'\n'+utf.decode(await res.arrayBuffer()));}}
  for(const [label,s] of [['localStorage',localStorage],['sessionStorage',sessionStorage]])for(let i=0;i<s.length;i++)check(label,s.key(i)+'\n'+s.getItem(s.key(i)));
  return{found,counts};
},markers);

async function run(index,work){current=index;try{await work();steps[index].status='PASS';}catch(error){steps[index].status='FAIL';steps[index].evidence.error=String(error?.message??error).slice(0,1500);steps[index].evidence.pageText=await page?.locator('body').innerText().then(t=>t.slice(0,800)).catch(()=>null);await shot('failure-step-'+(index+1)).catch(()=>{});throw error;}console.log(`ok   ${index+1}. ${names[index]}`);}
const summary=async(extra={})=>writeFile(join(out,'result.json'),JSON.stringify({outcome:steps.every(s=>s.status==='PASS')?'PASS':'FAIL',steps,network:{forbidden:network.forbidden,modelRequests:[...new Set(network.modelRequests)],offlineRequests:network.offline},graphqlOperations:state.operations,unexpected:state.unexpected,...extra},null,2));

let cleaned=false;
async function cleanup(){
  if(cleaned)return;cleaned=true;
  await context?.close().catch(()=>{});for(const s of servers)await s.close();
  if(profile)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>console.error('Profile left at '+profile));
}
const limit=Number(process.env.ERP_DEMO_TIMEOUT_MS??900000);
const watchdog=setTimeout(async()=>{steps[current].status='FAIL';steps[current].evidence.error='Overall timeout after '+limit+' ms';await summary();await cleanup();console.log(`FAIL ${current+1}. ${names[current]} (timeout)`);process.exit(1);},limit);

try{
  let shell,release_;
  // A rejected release still lets the online steps run; offline reopen stays blocked and the exit code nonzero.
  await run(0,async()=>{
    const erp=await serveFiles(artifacts.erp,'/releases/demo/',false);shell=await serveFiles(artifacts.shell,'/',true);state.shellOrigin=shell.origin;
    const idp=await identityProvider();
    const style=(await readdir(resolve(root,artifacts.erp))).find(n=>/^styles-[\w-]+\.css$/.test(n));
    state.config={schemaVersion:1,oidc:{issuer:idp.origin+'/realms/demo',clientId:'mf-erp',redirectUri:shell.origin+'/auth/callback',postLogoutRedirectUri:shell.origin+'/',scopes:['openid','profile'],apiAudiences:['ms-erp']},
      remotes:[{id:'erp',label:'ERP',basePath:'/erp',kind:'native-federation',entry:erp.origin+'/releases/demo/remoteEntry.json',styles:erp.origin+'/releases/demo/'+style,apiBaseUrl:'/api/erp/graphql'},
        ...['operations','clinical'].map(id=>({id,label:id,basePath:'/'+id,kind:'module',entry:erp.origin+'/unused/'+id+'.js',styles:erp.origin+'/unused/'+id+'.css',apiBaseUrl:'/api/'+id}))]};
    release_=state.manifest=await release(shell,erp);
    steps[0].evidence={releaseVersion:release_.version,assets:release_.assets.length};
  }).catch(error=>{if(!state.config)throw error;process.exitCode=1;console.log(`FAIL 1. ${names[0]}: ${error.message}`);});
  await run(1,async()=>{
    profile=await mkdtemp(join(tmpdir(),'erp-offline-demo-'));await launch(false);
    // The signed-out login page redirects to the provider on its own.
    if(release_){
      await page.goto(shell.origin+'/offline/erp');
      await page.evaluate(()=>Promise.race([navigator.serviceWorker.ready,new Promise((_,no)=>setTimeout(()=>no(Error('Service worker install timeout')),90000))]));
    }
    await page.goto(shell.origin+'/login');
    await page.getByRole('link',{name:'Trabajo sin conexión'}).first().waitFor();if(release_)await ready(release_.version);
    await page.locator('a[href="/offline/erp"]').first().click();
    await page.locator('#offline-pin-new').fill(PIN);
    await page.getByRole('button',{name:'Habilitar jornada offline'}).click();
    await offlineSection().and(page.locator('[data-state="unlocked"]')).waitFor();
    await page.getByRole('button',{name:'Guardar datos para consulta'}).click();
    const saved=page.getByText(/Se guardaron \d+ registros cifrados/);await saved.waitFor();
    for(const m of markers)await offlineSection().getByText(m,{exact:false}).first().waitFor();
    steps[1].evidence.message=await saved.innerText();await shot('2-consultation-saved');
  });
  await run(2,async()=>{
    // Poison only the synthetic profile's SDK cache; verified public assets must win.
    if(release_){
      const urls=release_.assets.map(a=>a.url).filter(u=>u.includes('/onnx/')&&/\.(mjs|wasm)$/.test(u));
      assert.equal(urls.length,4);
      await page.evaluate(async urls=>{
        if(!navigator.serviceWorker.controller)throw Error('Missing release controller');
        const cache=await caches.open('transformers-cache');
        for(const url of urls)await cache.put(url,new Response('stale SDK runtime'));
      },urls);
    }
    await page.locator('a[href="/erp/catalogs/services"]').click();
    const input=page.getByPlaceholder(/Describa el tratamiento/);await input.waitFor();
    await page.getByRole('cell',{name:'SINT-01'}).waitFor();
    const settled=()=>page.waitForFunction(()=>{const t=document.querySelector('[data-testid="search-mode"]')?.textContent??'';return t.includes('similitud')||t.includes('no disponible');},null,{timeout:420000});
    const results=()=>page.locator('erp-services-tariff ul li').allInnerTexts();
    const started=Date.now();await input.fill('sacar muela del juicio');await settled();
    await page.getByText('Resultados con IA local').waitFor({timeout:1000});
    steps[2].evidence={warmupMs:Date.now()-started,online:await results()};assert.match(steps[2].evidence.online[0],/tercer molar/);await shot('3a-search-online');
    await page.waitForTimeout(2000);
    await context.setOffline(true);offlinePhase=true;
    await input.fill('');await input.fill('quiero los dientes más blancos');await page.waitForTimeout(600);await settled();
    await page.getByText('Resultados con IA local').waitFor({timeout:1000});
    steps[2].evidence.offline=await results();assert.match(steps[2].evidence.offline[0],/Blanqueamiento/);assert.match(steps[2].evidence.offline[0],/Score \d\.\d\d/);
    await page.waitForTimeout(1000);await shot('3b-search-offline');offlinePhase=false;
    steps[2].evidence.offlineRequests=[...network.offline];assert.deepEqual(network.offline,[]);assert.deepEqual(network.forbidden,[]);
  });
  if(!release_){steps[3].status='BLOCKED';steps[3].evidence.reason='No public release, so no service worker can serve the offline reload';}
  else await run(3,async()=>{
    await context.close();for(const s of servers)await s.close();
    await launch(true);offlinePhase=true;
    await page.goto(shell.origin+'/offline/erp',{waitUntil:'domcontentloaded'});
    await offlineSection().and(page.locator('[data-state="locked"]')).waitFor();
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    assert.deepEqual(await visibleMarkers(),[]);assert.equal(await offlineSection().locator('table').count(),0);await shot('4a-reopened-locked');
    await page.locator('#offline-pin').fill(WRONG_PIN);await page.getByRole('button',{name:'Desbloquear'}).click();
    const alert=offlineSection().getByRole('alert');await alert.waitFor();steps[3].evidence={wrongPinMessage:await alert.innerText()};
    assert.equal(await offlineSection().getAttribute('data-state'),'locked');assert.deepEqual(await visibleMarkers(),[]);await shot('4b-wrong-pin');
    // The vault imposes a one-second backoff after the first failure.
    await page.waitForTimeout(1500);
    await page.locator('#offline-pin').fill(PIN);await page.getByRole('button',{name:'Desbloquear'}).click();
    await offlineSection().and(page.locator('[data-state="unlocked"]')).waitFor();
    for(const m of markers)await offlineSection().getByText(m,{exact:false}).first().waitFor();
    const controls=await offlineSection().locator('button,input,select,textarea,a[href],[contenteditable="true"]').evaluateAll(n=>n.map(x=>x.textContent.trim()||x.tagName));
    steps[3].evidence.controls=controls;
    assert.deepEqual(controls,['INPUT','Buscar con IA local','Bloquear','Cerrar jornada offline']);
    steps[3].evidence.rows=await offlineSection().locator('tbody tr').count();await shot('4c-offline-rows');
    const query=page.locator('#offline-service-search-query');
    const matches=page.locator('#offline-service-search-results li');
    const start=network.offline.length;
    await query.fill('quiero los dientes más blancos');
    await page.locator('#offline-service-search-submit').click();
    await matches.first().waitFor({timeout:120000});
    const first=await matches.first().innerText();
    steps[3].evidence.rankedNames=await matches.allInnerTexts();
    assert.match(first,/Blanqueamiento dental SINT/);
    const assets=new Set(release_.assets.map(a=>new URL(a.url,shell.origin).href));
    const requests=network.offline.slice(start);
    assert.deepEqual(requests.filter(r=>!assets.has(r.url)||r.serviceWorker),[]);
    assert.deepEqual(network.forbidden,[]);
    steps[3].evidence.search={first,localAssetRequests:requests.length};
    await shot('4d-restarted-search');
    await page.getByRole('button',{name:'Bloquear',exact:true}).click();
    await offlineSection().and(page.locator('[data-state="locked"]')).waitFor();
    assert.equal(await query.count(),0);assert.equal(await matches.count(),0);
    assert.deepEqual(await visibleMarkers(),[]);
    assert.equal(await offlineSection().locator('table').count(),0);
    await shot('4e-relocked');
  });
  await run(4,async()=>{
    // Planted value proves the scanner can see what it claims to exclude.
    await page.evaluate(m=>localStorage.setItem('demo-control',m),markers[0]);
    assert.ok((await scan()).found.some(x=>x.startsWith('localStorage')),'scanner control not detected');
    await page.evaluate(()=>localStorage.removeItem('demo-control'));
    const result=await scan();steps[4].evidence=result;
    assert.ok(result.counts.databases.includes('erp-offline-vault-v1'));assert.ok(result.counts.idbRecords>0&&result.counts.cacheEntries>0);
    assert.deepEqual(result.found,[]);
  });
  if(!release_){steps[4].status='PARTIAL';steps[4].evidence.reason='Scanned without a service worker public cache and without a browser restart';}
  assert.deepEqual(state.unexpected,[]);
}catch(error){process.exitCode=1;console.log(`FAIL ${current+1}. ${names[current]}: ${String(error?.message??error).slice(0,600)}`);}
finally{
  clearTimeout(watchdog);await cleanup();await summary();
  for(const [i,s] of steps.entries())console.log(`${s.status.padEnd(7)} ${i+1}. ${s.name}`);
  if(network.forbidden.length)console.log('Forbidden requests: '+network.forbidden.join(', '));
  if(state.unexpected.length)console.log('Unexpected stub calls: '+state.unexpected.join(', '));
  console.log('Results and screenshots: '+out);
}
