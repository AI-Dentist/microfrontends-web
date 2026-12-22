import {TestBed} from '@angular/core/testing';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {OFFLINE_ENTRY,OfflineWorkspacePage} from './offline-workspace.component';
const id='11111111-1111-4111-8111-111111111111';
const patient={id,ciNit:'SYN',nombres:'Ana',apellidos:'Example',telefonoWhatsapp:'000',activo:true};
const context={token:'synthetic-only',identityIssuer:'https://id.invalid',identitySubject:'synthetic',epoch:1};
const serviceId='22222222-2222-4222-8222-222222222222';
const service={id:serviceId,value:{id:serviceId,nombre:'Extracción dental',precioBaseBs:'9876.54'},cachedAtMs:null};
async function mount(online=false,capabilities=['PATIENTS']){
 let current={status:'unlocked',capabilities,actorVerified:online};
 let listener:(s:typeof current)=>void=()=>{};
 let rows=[{id,value:patient,cachedAtMs:Date.parse('2030-01-01T00:00:00Z')}];
 const store={status:vi.fn(async()=>current),listCachedRecords:vi.fn(async(category:string)=>category==='SERVICES'?[service]:category==='PATIENTS'?rows:[]),putCachedRecords:vi.fn(async(records:readonly{category:string;id:string;value:unknown}[])=>{rows=records.filter(r=>r.category==='PATIENTS').map(r=>({id:r.id,value:r.value as typeof patient,cachedAtMs:Date.now()}));}),lock:()=>{current={...current,status:'locked',capabilities:[]};listener(current);return current;},subscribe:(fn:typeof listener)=>{listener=fn;return()=>{};}};
 const setState=(status:string,capabilities:string[],emit=false)=>{current={...current,status,capabilities};if(emit)listener(current);};
 TestBed.configureTestingModule({providers:[{provide:OFFLINE_ENTRY,useValue:{endpoint:'https://erp.invalid/graphql',getOnlineContext:()=>online?context:null}}]});
 const fixture=TestBed.createComponent(OfflineWorkspacePage);const comp=fixture.componentInstance;
 (comp as unknown as {engine:unknown}).engine=async()=>store;(comp as unknown as {workspace:unknown}).workspace=store;
 fixture.detectChanges();await vi.waitFor(()=>expect(comp.state().status).toBe('unlocked'));
 await vi.waitFor(()=>expect(comp.cached().length).toBeGreaterThan(0));fixture.detectChanges();
 return{fixture,comp,store,setState};
}
afterEach(()=>{TestBed.resetTestingModule();vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('read-only offline consultation in the offline page',()=>{
 it('shows captured records and honest offline/age labels, never operation forms or sync actions',async()=>{
 const {fixture}=await mount();const text=fixture.nativeElement.textContent;
 expect(text).toContain('Ana');expect(text).toContain('Datos guardados');expect(text).toContain('Sin conexión');expect(text).toContain('Capturado');
 expect(text).toContain('no garantiza');expect(fixture.nativeElement.querySelector('table')).toBeTruthy();
 expect(text).not.toContain('Preparar pendiente');expect(text).not.toContain('Sincronizar');
 });
 it('removes all decrypted rows immediately when the workspace locks',async()=>{
 const {fixture,comp}=await mount();expect(fixture.nativeElement.textContent).toContain('Ana');
 comp.lock();fixture.detectChanges();expect(fixture.nativeElement.textContent).not.toContain('Ana');
 });
 it('explicit authenticated save uses a read query, refreshes projection and never sends a PIN',async()=>{
 const fetcher=vi.fn(async()=>({ok:true,redirected:false,text:async()=>JSON.stringify({data:{listarPacientes:[{...patient,nombres:'Saved'}]}})}));vi.stubGlobal('fetch',fetcher);
 const {fixture}=await mount(true);const button=[...fixture.nativeElement.querySelectorAll('button')].find((x:any)=>x.textContent.includes('Guardar datos para consulta')) as HTMLButtonElement;
 expect(button).toBeTruthy();button.click();await vi.waitFor(()=>expect(fixture.componentInstance.busy()).toBe(false));fixture.detectChanges();
 expect(fetcher).toHaveBeenCalledOnce();const args=fetcher.mock.calls[0] as unknown as [string,{body:string}];
 expect(JSON.parse(args[1].body).query).toMatch(/^query /);expect(args[1].body).not.toContain('123456');expect(fixture.nativeElement.textContent).toContain('Saved');
 });
});

const searchCaps=['PATIENTS','MANUAL_ORDERS','CASH'];
const selectors={input:'#offline-service-search-query',button:'#offline-service-search-submit',results:'#offline-service-search-results'};
async function searchPage(online=false,capabilities=searchCaps){
 const worker=Object.assign(new EventTarget(),{postMessage:vi.fn(),terminate:vi.fn()});
 const createWorker=vi.fn(function(){return worker;});
 const fetcher=vi.fn();
 vi.stubGlobal('Worker',createWorker);vi.stubGlobal('fetch',fetcher);
 vi.stubGlobal('URL',class extends URL{
   static override createObjectURL(){return 'blob:synthetic';}
   static override revokeObjectURL(){}
 });
 const page=await mount(online,capabilities);
 const root=page.fixture.nativeElement as HTMLElement;
 const find=(selector:string)=>root.querySelector(selector);
 const send=(data:unknown)=>worker.dispatchEvent(new MessageEvent('message',{data}));
 const type=()=>{
   const input=find(selectors.input) as HTMLInputElement;
   expect(input?.labels?.[0]?.textContent).toBe('¿Qué servicio buscás?');
   input.value='  sacar una muela  ';input.dispatchEvent(new Event('input',{bubbles:true}));
   page.fixture.detectChanges();
 };
 const submit=()=>{
   const button=find(selectors.button) as HTMLButtonElement;
   expect(button?.textContent?.trim()).toBe('Buscar con IA local');
   button.click();
 };
 const start=async()=>{
   type();submit();
   await vi.waitFor(()=>expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({type:'init',allowRemote:false})));
 };
 const ready=()=>send({type:'status',status:'ready'});
 const dispatched=async()=>{
   await vi.waitFor(()=>expect(worker.postMessage).toHaveBeenCalledTimes(2));
   return worker.postMessage.mock.calls[1][0];
 };
 return {...page,find,send,type,submit,start,ready,dispatched,worker,createWorker,fetcher,root};
}

describe('cache-only service search in the offline page',()=>{
 it('prioritizes matching Spanish word families within semantic results without changing the saved names',async()=>{
   const h=await searchPage();
   const names=['Limpieza y profilaxis','Blanqueamiento dental'];
   h.store.listCachedRecords.mockResolvedValue(names.map(nombre=>({...service,value:{...service.value,nombre}})));
   const input=h.find(selectors.input) as HTMLInputElement;
   input.value='quiero los dientes más blancos';
   input.dispatchEvent(new Event('input',{bubbles:true}));
   h.fixture.detectChanges();h.submit();
   await vi.waitFor(()=>expect(h.createWorker).toHaveBeenCalledOnce());h.ready();
   const request=await h.dispatched();
   expect(request.items).toEqual(names.map((text,i)=>({id:String(i),text})));
   expect(request.query).toBe('quiero los dientes más blancos Blanqueamiento');
   expect(request.minScore).toBe(0.35);
   h.send({type:'search-result',requestId:request.requestId,results:[{id:'0',score:0.62},{id:'1',score:0.6}]});
   await vi.waitFor(()=>{
     h.fixture.detectChanges();
     expect(Array.from(h.root.querySelectorAll(selectors.results+' li'),li=>li.textContent?.trim())).toEqual([names[1],names[0]]);
   });
   expect(h.fetcher).not.toHaveBeenCalled();
 });
 it.each([false,true])('only sends service names on explicit submit (live session: %s)',async online=>{
   const h=await searchPage(online);
   h.type();globalThis.dispatchEvent(new Event('online'));
   expect(h.createWorker).not.toHaveBeenCalled();
   h.store.listCachedRecords.mockClear();
   h.submit();await vi.waitFor(()=>expect(h.createWorker).toHaveBeenCalledOnce());h.ready();
   const request=await h.dispatched();
   expect(request).toMatchObject({type:'search',query:'sacar una muela',items:[{id:'0',text:'Extracción dental'}]});
   expect(h.store.listCachedRecords.mock.calls).toEqual([['SERVICES']]);
   h.send({type:'search-result',requestId:request.requestId,results:[{id:'0',score:0.9}]});
   await vi.waitFor(()=>{h.fixture.detectChanges();expect(h.find(selectors.results)?.textContent?.trim()).toBe('Extracción dental');});
   expect(h.fetcher).not.toHaveBeenCalled();expect(h.store.putCachedRecords).not.toHaveBeenCalled();
 });
 it('does not render or start search without MANUAL_ORDERS, even with a live session',async()=>{
   const h=await searchPage(true,['PATIENTS','CASH']);
   for(const selector of Object.values(selectors))expect(h.find(selector)).toBeNull();
   expect(h.createWorker).not.toHaveBeenCalled();expect(h.fetcher).not.toHaveBeenCalled();expect(h.store.putCachedRecords).not.toHaveBeenCalled();
 });
 it('preserves the input on a normal status poll',async()=>{
   const interval=vi.spyOn(globalThis,'setInterval');
   const h=await searchPage();h.type();
   const poll=interval.mock.calls.find(([,ms])=>ms===15000)?.[0] as ()=>void;
   const input=h.find(selectors.input) as HTMLInputElement;
   h.store.listCachedRecords.mockClear();poll();
   await vi.waitFor(()=>expect(h.store.listCachedRecords).toHaveBeenCalledWith('SERVICES'));
   h.fixture.detectChanges();
   expect(h.find(selectors.input)).toBe(input);expect(input.value).toBe('  sacar una muela  ');
   expect(h.createWorker).not.toHaveBeenCalled();
 });
 it('checks expiry again after model startup, before sending the names',async()=>{
   const h=await searchPage();await h.start();
   h.setState('locked',[]);h.ready();
   await vi.waitFor(()=>{h.fixture.detectChanges();expect(h.find(selectors.input)).toBeNull();});
   expect(h.worker.postMessage).toHaveBeenCalledTimes(1);expect(h.worker.terminate).toHaveBeenCalledOnce();
   expect(h.find(selectors.results)).toBeNull();expect(h.root.textContent).not.toContain('Extracción dental');
 });
 it('checks expiry again before showing late results, even before a poll',async()=>{
   const h=await searchPage();await h.start();h.ready();const request=await h.dispatched();
   h.setState('locked',[]);
   h.send({type:'search-result',requestId:request.requestId,results:[{id:'0',score:0.9}]});
   await vi.waitFor(()=>{h.fixture.detectChanges();expect(h.find(selectors.input)).toBeNull();});
   expect(h.find(selectors.results)).toBeNull();expect(h.root.textContent).not.toContain('Extracción dental');
   expect(h.worker.terminate).toHaveBeenCalledOnce();
 });
 it('shows a cold-cache failure without leaking worker details or falling back, even on reconnect',async()=>{
   const h=await searchPage();await h.start();
   h.send({type:'status',status:'unavailable',error:`Offline model miss: ${serviceId}`});
   await vi.waitFor(()=>{h.fixture.detectChanges();expect(h.root.querySelector('[role="alert"]')?.textContent?.trim()).toBe('No se pudo iniciar la IA local con los modelos guardados. No se realizó la búsqueda.');});
   globalThis.dispatchEvent(new Event('online'));
   expect(h.find(selectors.results)).toBeNull();expect(h.root.textContent).not.toContain(`Offline model miss: ${serviceId}`);
   expect(h.createWorker).toHaveBeenCalledOnce();expect(h.worker.postMessage).toHaveBeenCalledTimes(1);
   expect(h.fetcher).not.toHaveBeenCalled();expect(h.store.putCachedRecords).not.toHaveBeenCalled();
 });
 it.each(['lock','teardown','change'] as const)('disposes the worker and discards pending results on %s',async action=>{
   const h=await searchPage();await h.start();h.ready();const request=await h.dispatched();
   if(action==='lock'){
     [...h.root.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Bloquear')!.click();
   }else if(action==='teardown') h.fixture.destroy();
   else h.setState('unlocked',searchCaps,true);
   if(action!=='teardown')h.fixture.detectChanges();
   expect(h.worker.terminate).toHaveBeenCalledOnce();
   h.send({type:'search-result',requestId:request.requestId,results:[{id:'0',score:0.9}]});
   if(action!=='teardown')h.fixture.detectChanges();
   expect(h.find(selectors.results)).toBeNull();
   if(action!=='teardown')expect((h.find(selectors.input) as HTMLInputElement|null)?.value??'').toBe('');
 });
});
