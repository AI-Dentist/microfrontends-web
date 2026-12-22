import test from 'node:test';
import assert from 'node:assert/strict';
import {populateConsultation} from './consultation-population.mjs';
const id='11111111-1111-4111-8111-111111111111';
function fixture(capabilities=['CASH','EXPENSES','MANUAL_ORDERS']){
 let ctx={token:'synthetic-only',identityIssuer:'https://id.invalid',identitySubject:'synthetic',epoch:1};const calls=[],saved=[];
 const workspace={status:async()=>({status:'unlocked',capabilities,actorVerified:true}),putCachedRecords:async rows=>{for(const {category,id,value} of rows)saved.push([category,id,value]);}};
 const getOnlineContext=()=>ctx;
 const body='{"data":{"listarPacientes":[{"id":"'+id+'","nombres":"Ana","apellidos":"Example"}],"listarServiciosOdontologicos":[{"id":"'+id+'","nombre":"Consulta","precioBaseBs":1234567890.12,"activo":true}],"listarOrdenesCobro":[],"obtenerFlujoCaja":{"movimientos":[]}}}';
 return{calls,saved,workspace,getOnlineContext,setContext:c=>{ctx=c;},fetcher:async(url,options)=>{calls.push({url,...options});return{ok:true,redirected:false,text:async()=>body};},endpoint:'https://erp.invalid/graphql',from:'2030-01-01T00:00:00Z',to:'2030-02-01T00:00:00Z'};
}
test('CAJERO population is query-only and stores only minimal patient references/exact decimal strings',async()=>{
 const h=fixture();await populateConsultation(h);const q=JSON.parse(h.calls[0].body).query;
 assert.match(q,/^query /);assert.doesNotMatch(q,/telefonoWhatsapp|email|direccion|ciNit|pdfUrlS3|mutation|activarJornada/);
 assert.deepEqual(h.saved[0],['PATIENT_REFERENCES',id,{id,label:'Ana Example'}]);
 assert.equal(h.saved.find(x=>x[0]==='SERVICES')[2].precioBaseBs,'1234567890.12');
 assert.equal(h.calls[0].headers.Authorization,'Bearer synthetic-only');assert.equal(h.calls[0].redirect,'error');
 assert.ok(h.saved.every(x=>x[0]!=='PATIENTS'));assert.doesNotMatch(JSON.stringify(h.saved),/synthetic-only/);
});
test('locked or unauthenticated workspace performs no requests and stores nothing',async()=>{
 for(const mode of ['locked','no-context']){const h=fixture();if(mode==='locked')h.workspace.status=async()=>({status:'locked',capabilities:[]});else h.setContext(null);
 await assert.rejects(populateConsultation(h));assert.equal(h.calls.length,0);assert.equal(h.saved.length,0);}
});
test('principal/epoch changes or GraphQL errors during response prevent writes',async()=>{
 for(const mode of ['epoch','error']){const h=fixture();h.fetcher=async()=>{if(mode==='epoch')h.setContext({token:'other',identityIssuer:'https://id.invalid',identitySubject:'synthetic',epoch:2});return{ok:true,text:async()=>mode==='error'?'{"errors":[{"message":"private raw server detail"}]}':'{"data":{}}'};};
 await assert.rejects(populateConsultation(h),e=>!e.message.includes('private raw'));assert.equal(h.saved.length,0);}
});
test('malformed fields are rejected before any cache record is written',async()=>{
 const h=fixture();h.fetcher=async()=>({ok:true,text:async()=>'{"data":{"listarPacientes":[{"id":"bad","nombres":"A","apellidos":"B"}],"listarServiciosOdontologicos":[],"listarOrdenesCobro":[],"obtenerFlujoCaja":{"movimientos":[]}}'});
 await assert.rejects(populateConsultation(h),{code:'OFFLINE_CACHE_INVALID_RESPONSE'});assert.equal(h.saved.length,0);
});

test('all signed role query plans validate against the existing public GraphQL schema',async()=>{
 const {validateRequest}=await import('../../../../scripts/ms1-contract-operations.mjs');
 for(const caps of [['PATIENTS','MANUAL_ORDERS'],['CASH','EXPENSES','MANUAL_ORDERS'],['CASH','EXPENSES','MANUAL_ORDERS','PATIENTS']]){
 const h=fixture(caps);h.fetcher=async(url,options)=>{const body=JSON.parse(options.body);validateRequest(body.query,body.variables,body.operationName);return{ok:true,text:async()=>'{"data":{"listarPacientes":[],"listarServiciosOdontologicos":[],"listarOrdenesCobro":[],"obtenerFlujoCaja":{"movimientos":[]}}}'};};
 await populateConsultation(h);
 }
});

test('authenticated population reaches encrypted workspace and remains readable after PIN reload without API access',async()=>{
 const {host}=await import('./consultation-fixtures.mjs');const h=await host('CAJERO');let calls=0;
 const response='{ "data": {"listarPacientes":[{"id":"'+id+'","nombres":"Ana","apellidos":"Example"}],"listarServiciosOdontologicos":[],"listarOrdenesCobro":[{"id":"'+id+'","estado":"PENDIENTE","saldoPendienteBs":1234567890.12,"paciente":{"id":"'+id+'"},"cuotas":[{"id":"'+id+'","numeroCuota":1,"montoCuotaBs":1234567890.12,"estado":"PENDIENTE"}]}],"obtenerFlujoCaja":{"movimientos":[]}}}';
 await populateConsultation({workspace:h.workspace,endpoint:'https://erp.invalid/graphql',getOnlineContext:()=>h.identity,from:'2030-01-01T00:00:00Z',to:'2030-02-01T00:00:00Z',fetcher:async()=>{calls++;return{ok:true,text:async()=>response};}});
 h.workspace.lock();const read=h.make();await read.unlock('123456');
 assert.equal((await read.listCachedRecords('MANUAL_ORDERS'))[0].value.saldoPendienteBs,'1234567890.12');
 assert.equal((await read.listCachedRecords('INSTALLMENTS'))[0].value.montoCuotaBs,'1234567890.12');
 assert.deepEqual((await read.listCachedRecords('PATIENT_REFERENCES'))[0].value,{id,label:'Ana Example'});
 await assert.rejects(read.listCachedRecords('PATIENTS'),{code:'OFFLINE_INVALID_INPUT'});assert.equal(calls,1);
});

test('a clinic response above 1 MiB is saved in one commit and stays readable after PIN reload',{timeout:20000},async()=>{
 const {host}=await import('./consultation-fixtures.mjs');const h=await host('RECEPCIONISTA');const count=8000;
 const patients=Array.from({length:count},(_,n)=>({id:`11111111-1111-4111-8111-${String(n).padStart(12,'0')}`,ciNit:String(n),nombres:'Ana María',apellidos:'Ejemplo Sintético',telefonoWhatsapp:'+59170000000',activo:true}));
 const body=JSON.stringify({data:{listarPacientes:patients,listarServiciosOdontologicos:[],listarOrdenesCobro:[]}});assert.ok(body.length>1048576);
 const result=await populateConsultation({workspace:h.workspace,endpoint:'https://erp.invalid/graphql',getOnlineContext:()=>h.identity,fetcher:async()=>({ok:true,text:async()=>body})});
 // Reception stores each patient and its reference.
 assert.deepEqual(result,{saved:count*2});
 h.workspace.lock();const read=h.make();await read.unlock('123456');
 const rows=await read.listCachedRecords('PATIENTS');assert.equal(rows.length,count);assert.deepEqual(rows.at(-1).value,patients.at(-1));
 assert.equal((await read.listCachedRecords('PATIENT_REFERENCES')).length,count);
});
test('one invalid record in a batch leaves every record unsaved',async()=>{
 const {host}=await import('./consultation-fixtures.mjs');const h=await host('CAJERO');
 const row=id=>({category:'PATIENT_REFERENCES',id,value:{id,label:'Ana Example'}});
 await assert.rejects(h.workspace.putCachedRecords([row(id),row('bad')]),{code:'OFFLINE_INVALID_INPUT'});
 assert.deepEqual(await h.workspace.listCachedRecords('PATIENT_REFERENCES'),[]);
});
