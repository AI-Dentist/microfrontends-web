import test from 'node:test';
import assert from 'node:assert/strict';
import {host} from './consultation-fixtures.mjs';
const id='11111111-1111-4111-8111-111111111111';
const patient={id,ciNit:'SYN',nombres:'Ana',apellidos:'Example',telefonoWhatsapp:'000',activo:true};
test('cache persists encrypted and capture metadata survives lock/reload/PIN',async()=>{
 const h=await host();await h.workspace.putCachedRecord('PATIENTS',id,patient);
 h.workspace.lock();await assert.rejects(h.workspace.listCachedRecords('PATIENTS'),{code:'OFFLINE_LOCKED'});
 const reopened=h.make();await reopened.unlock('123456');
 assert.deepEqual(await reopened.listCachedRecords('PATIENTS'),[{id,value:patient,cachedAtMs:h.clock.value}]);
 assert.equal(typeof reopened.createPendingIntent,'undefined');
});
test('CAJERO privacy gate survives role renewal and denies full patients on all cache APIs',async()=>{
 const h=await host();await h.workspace.putCachedRecord('PATIENTS',id,patient);h.setRole('CAJERO');await h.workspace.renew('123456');
 for(const action of [()=>h.workspace.putCachedRecord('PATIENTS',id,patient),()=>h.workspace.getCachedRecord('PATIENTS',id),()=>h.workspace.listCachedRecords('PATIENTS')])await assert.rejects(action(),{code:'OFFLINE_INVALID_INPUT'});
 const ref={id,label:'Ana Example'};await h.workspace.putCachedRecord('PATIENT_REFERENCES',id,ref);assert.deepEqual(await h.workspace.getCachedRecord('PATIENT_REFERENCES',id),ref);
});
test('exact-money safe projections reject number and credential/signed-url fields unchanged',async()=>{
 const h=await host(),value={id,nombre:'Consulta',precioBaseBs:'1234567890.12',activo:true};await h.workspace.putCachedRecord('SERVICES',id,value);
 const before=await h.workspace.listCachedRecords('SERVICES');
 for(const bad of [{...value,precioBaseBs:1.2},{...value,token:'forbidden'},{...value,pdfUrlS3:'https://example.invalid/signed'}])await assert.rejects(h.workspace.putCachedRecord('SERVICES',id,bad),{code:'OFFLINE_INVALID_INPUT'});
 assert.deepEqual(await h.workspace.listCachedRecords('SERVICES'),before);
});
test('concurrent documents retain both cache records under encrypted CAS',async()=>{
 const h=await host(),other=h.make();await other.unlock('123456');const second='22222222-2222-4222-8222-222222222222';
 await Promise.all([h.workspace.putCachedRecord('PATIENT_REFERENCES',id,{id,label:'A'}),other.putCachedRecord('PATIENT_REFERENCES',second,{id:second,label:'B'})]);
 assert.equal((await h.workspace.listCachedRecords('PATIENT_REFERENCES')).length,2);
 h.clock.value+=28800001;await assert.rejects(h.workspace.listCachedRecords('PATIENT_REFERENCES'),{code:'OFFLINE_LOCKED'});
});

test('locking during an asynchronous cache write cannot revive decrypted state or publish a row',async()=>{
 const h=await host();const writing=h.workspace.putCachedRecord('PATIENTS',id,patient);h.workspace.lock();
 await assert.rejects(writing,{code:'OFFLINE_LOCKED'});const reopened=h.make();await reopened.unlock('123456');
 assert.deepEqual(await reopened.listCachedRecords('PATIENTS'),[]);
});
