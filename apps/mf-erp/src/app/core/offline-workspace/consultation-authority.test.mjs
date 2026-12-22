import test from 'node:test';
import assert from 'node:assert/strict';
import {host} from './consultation-fixtures.mjs';
import {createIndexedStore, readDeviceMeta} from './indexed-store.mjs';
import {populateConsultation} from './consultation-population.mjs';

const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',pin='123456';
const patient={id,ciNit:'SYN',nombres:'Ana',apellidos:'Example',telefonoWhatsapp:'000',activo:true};
const persisted=async h=>(await createIndexedStore(h.indexedDB,(await readDeviceMeta(h.indexedDB)).scopeId).readBusiness()).business;

/** Unlocked tab A with one patient, and a second tab B over the same storage. */
async function tabs(){
  const h=await host();await h.workspace.putCachedRecord('PATIENTS',id,patient);
  const b=h.make();await b.unlock(pin);
  return{h,a:h.workspace,b};
}
const changes={
  'renewal with lower permissions':async({h,b})=>{h.setRole('CAJERO');await b.renew(pin);},
  retirement:async({b})=>{await b.retire();},
};
const reads=a=>[()=>a.listCachedRecords('PATIENTS'),()=>a.getCachedRecord('PATIENTS',id)];
/** Runs `action` once, right before the first business-record crypto operation of the given kind. */
function interleave(t,method,action){
  const original=crypto.subtle[method].bind(crypto.subtle);let pending=true;
  t.mock.method(crypto.subtle,method,async(algorithm,...rest)=>{
    const business=new TextDecoder().decode(algorithm.additionalData).includes('erp-offline-business-v1');
    if(business&&pending){pending=false;await action();}
    return original(algorithm,...rest);
  });
}

for(const [name,change] of Object.entries(changes)){
  test(`unlocked tab stops reading and writing patients after ${name} in another tab`,async()=>{
    const s=await tabs();await change(s);const before=await persisted(s.h);
    await assert.rejects(s.a.putCachedRecord('PATIENTS',other,{...patient,id:other}),{code:'OFFLINE_LOCKED'});
    for(const read of reads(s.a))await assert.rejects(read(),{code:'OFFLINE_LOCKED'});
    assert.deepEqual(await persisted(s.h),before);
  });
  test(`status of an unlocked tab reports locked after ${name} in another tab`,async()=>{
    const s=await tabs();await change(s);const state=await s.a.status();
    assert.equal(state.status,'locked');assert.deepEqual(state.capabilities,[]);assert.equal(state.expiresAtMs,undefined);
  });
  test(`${name} during a read returns no rows`,async t=>{
    const s=await tabs();interleave(t,'decrypt',()=>change(s));
    await assert.rejects(s.a.listCachedRecords('PATIENTS'),{code:'OFFLINE_LOCKED'});
  });
  test(`${name} during a write leaves the ciphertext unchanged`,async t=>{
    const s=await tabs(),before=await persisted(s.h);interleave(t,'encrypt',()=>change(s));
    await assert.rejects(s.a.putCachedRecord('PATIENTS',other,{...patient,id:other}),{code:'OFFLINE_LOCKED'});
    assert.deepEqual(await persisted(s.h),before);
  });
}

test('another tab unlocking after clock progress keeps the first tab authorized',async()=>{
  const h=await host();await h.workspace.putCachedRecord('PATIENTS',id,patient);
  h.clock.value+=60000;const b=h.make();await b.unlock(pin);
  assert.equal((await h.workspace.status()).status,'unlocked');
  await h.workspace.putCachedRecord('PATIENTS',other,{...patient,id:other});
  assert.equal((await b.listCachedRecords('PATIENTS')).length,2);
});

test('unlocked status exposes the grant expiry and locked status does not add it',async()=>{
  const h=await host(),state=await h.workspace.status();
  assert.equal(state.expiresAtMs,h.clock.value+28800000);
  const b=h.make();assert.equal((await b.unlock(pin)).expiresAtMs,state.expiresAtMs);
  h.workspace.lock();assert.equal((await h.workspace.status()).expiresAtMs,undefined);
});

const session={token:'synthetic-live',identityIssuer:'https://identity.example',identitySubject:'synthetic-owner',epoch:1,sessionGeneration:1};
const losses={
  'a lost session':[null,'OFFLINE_ACTIVATION_REQUIRED'],
  'a rotated token':[{...session,token:'synthetic-rotated'},'OFFLINE_CACHE_OWNER_CHANGED'],
  'a new session generation':[{...session,sessionGeneration:2},'OFFLINE_CACHE_OWNER_CHANGED'],
  'a new epoch':[{...session,epoch:2},'OFFLINE_CACHE_OWNER_CHANGED'],
  'another subject':[{...session,identitySubject:'synthetic-other'},'OFFLINE_CACHE_OWNER_CHANGED'],
};
/** CAJERO captures exactly one row here, so every moment below is in the last row. */
async function cashier(){
  const h=await host('CAJERO');await h.workspace.putCachedRecord('SERVICES',id,{id,nombre:'Consulta',precioBaseBs:'10.00',activo:true});
  return h;
}
// Moments inside the capture of that row.
const moments={
  'status check':(t,h,workspace,lose)=>{
    let calls=0;const status=workspace.status.bind(workspace);
    // Calls: initial, after response, after body, before the row.
    return{status:async()=>{const state=await status();if(++calls===4)lose();return state;},putCachedRecords:(...args)=>workspace.putCachedRecords(...args)};
  },
  encryption:(t,h,workspace,lose)=>{interleave(t,'encrypt',lose);return workspace;},
  'write transaction':(t,h,workspace,lose)=>{
    const encrypt=crypto.subtle.encrypt.bind(crypto.subtle),open=h.indexedDB.open.bind(h.indexedDB);let armed=false;
    t.mock.method(crypto.subtle,'encrypt',async(...args)=>{const result=await encrypt(...args);armed=true;return result;});
    t.mock.method(h.indexedDB,'open',(...args)=>{if(armed){armed=false;lose();}return open(...args);});
    return workspace;
  },
};
function capture(h,workspace,getOnlineContext){
  const body=JSON.stringify({data:{listarPacientes:[patient],listarServiciosOdontologicos:[],listarOrdenesCobro:[],obtenerFlujoCaja:{movimientos:[]}}});
  return populateConsultation({workspace,getOnlineContext,endpoint:'https://erp.invalid/graphql',from:'2030-01-01T00:00:00Z',to:'2030-02-01T00:00:00Z',fetcher:async()=>({ok:true,text:async()=>body})});
}
for(const [moment,arrange] of Object.entries(moments)){
  for(const [loss,[next,code]] of Object.entries(losses)){
    test(`${loss} during the last row ${moment} denies the commit`,async t=>{
      const h=await cashier();let live=session;const before=await persisted(h);
      const workspace=arrange(t,h,h.workspace,()=>{live=next;});
      await assert.rejects(capture(h,workspace,()=>live),{code});
      assert.deepEqual(await persisted(h),before);
    });
  }
}

test('an unchanged live session saves the row, never persists the token and stays readable by PIN',async()=>{
  const h=await cashier();
  assert.deepEqual(await capture(h,h.workspace,()=>({...session})),{saved:1});
  const scopeId=(await readDeviceMeta(h.indexedDB)).scopeId;
  assert.doesNotMatch(JSON.stringify(await createIndexedStore(h.indexedDB,scopeId).load()),/synthetic-live/);
  const b=h.make();await b.unlock(pin);
  assert.deepEqual((await b.listCachedRecords('PATIENT_REFERENCES'))[0].value,{id,label:'Ana Example'});
});
