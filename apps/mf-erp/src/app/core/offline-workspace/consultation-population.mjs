import {decodeConsultationEnvelope} from './consultation-json.mjs';
import {validCache} from './cache-projection.mjs';
const error=code=>Object.assign(Error(code),{code});
const categories={PATIENTS:'Pacientes',PATIENT_REFERENCES:'Referencias de pacientes',SERVICES:'Servicios',MANUAL_ORDERS:'Órdenes guardadas',INSTALLMENTS:'Cuotas guardadas',CASH:'Movimientos guardados',EXPENSES:'Egresos guardados'};
export function consultationCategories(capabilities=[]){
 const allowed={PATIENTS:['PATIENTS'],PATIENT_REFERENCES:['MANUAL_ORDERS'],SERVICES:['MANUAL_ORDERS'],MANUAL_ORDERS:['MANUAL_ORDERS','CASH'],INSTALLMENTS:['CASH'],CASH:['CASH'],EXPENSES:['EXPENSES']};
 return Object.entries(allowed).filter(([,caps])=>caps.some(c=>capabilities.includes(c))).map(([id])=>({id,label:categories[id]}));
}
/** Explicit query-only capture. Never activation, sync, login, replay or a business mutation. */
export async function populateConsultation({workspace,endpoint,getOnlineContext,fetcher=globalThis.fetch,from,to}){
 const state=await workspace.status();
 if(state.status!=='unlocked')throw error('OFFLINE_LOCKED');
 const permitted=consultationCategories(state.capabilities),caps=new Set(permitted.map(x=>x.id));
 const snapshot=()=>{
  let c;try{c=getOnlineContext();}catch{}
  if(!c||typeof c.token!=='string'||!c.token||typeof c.identityIssuer!=='string'||!c.identityIssuer||typeof c.identitySubject!=='string'||!c.identitySubject||(typeof c.epoch!=='string'&&!Number.isSafeInteger(c.epoch)))throw error('OFFLINE_ACTIVATION_REQUIRED');
  return {token:c.token,binding:JSON.stringify([endpoint,c.identityIssuer,c.identitySubject,c.epoch,c.sessionGeneration])};
 };
 const initial=snapshot();
 // The token is compared in memory only and never reaches the workspace.
 const assertLive=()=>{
  const live=snapshot();
  if(live.binding!==initial.binding||live.token!==initial.token)throw error('OFFLINE_CACHE_OWNER_CHANGED');
 };
 const assertCurrent=async()=>{
  assertLive();
  const current=await workspace.status();
  if(current.status!=='unlocked'||JSON.stringify(current.capabilities)!==JSON.stringify(state.capabilities))throw error('OFFLINE_LOCKED');
  assertLive();
 };
 const selections=[];
 if(caps.has('PATIENTS'))selections.push('listarPacientes { id ciNit nombres apellidos telefonoWhatsapp activo }');
 else if(caps.has('PATIENT_REFERENCES'))selections.push('listarPacientes { id nombres apellidos }');
 if(caps.has('SERVICES'))selections.push('listarServiciosOdontologicos { id nombre precioBaseBs activo }');
 if(caps.has('MANUAL_ORDERS'))selections.push(`listarOrdenesCobro { id estado saldoPendienteBs paciente { id } ${caps.has('INSTALLMENTS')?'cuotas { id numeroCuota montoCuotaBs estado }':''} }`);
 const finance=caps.has('CASH')||caps.has('EXPENSES');
 if(finance){
  if(!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||Date.parse(from)>Date.parse(to))throw error('OFFLINE_CACHE_INVALID_RANGE');
  selections.push('obtenerFlujoCaja(fechaInicio: $from, fechaFin: $to) { movimientos { id tipoMovimiento categoria metodoPago montoBs descripcion fechaMovimiento } }');
 }
 if(!selections.length)return {saved:0};
 const query=`query OfflineConsultation${finance?'($from: DateTime!, $to: DateTime!)':''} { ${selections.join(' ')} }`;
 let response;
 try{response=await fetcher(endpoint,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json',Authorization:`Bearer ${initial.token}`},body:JSON.stringify({operationName:'OfflineConsultation',query,variables:finance?{from,to}:{}})});}catch{throw error('OFFLINE_CACHE_UNAVAILABLE');}
 await assertCurrent();
 if(!response.ok||response.redirected)throw error('OFFLINE_CACHE_UNAVAILABLE');
 const envelope=decodeConsultationEnvelope(await response.text());await assertCurrent();
 if(envelope.errors?.length||!envelope.data)throw error('OFFLINE_CACHE_UNAVAILABLE');
 const rows=[];const add=(category,id,value)=>{if(!validCache(category,id,value))throw error('OFFLINE_CACHE_INVALID_RESPONSE');rows.push({category,id,value});};
 const list=key=>{const value=envelope.data[key];if(!Array.isArray(value))throw error('OFFLINE_CACHE_INVALID_RESPONSE');return value;};
 if(caps.has('PATIENTS')||caps.has('PATIENT_REFERENCES'))for(const p of list('listarPacientes')){
  if(typeof p.nombres!=='string'||typeof p.apellidos!=='string')throw error('OFFLINE_CACHE_INVALID_RESPONSE');
  if(caps.has('PATIENTS'))add('PATIENTS',p.id,{id:p.id,ciNit:p.ciNit,nombres:p.nombres,apellidos:p.apellidos,telefonoWhatsapp:p.telefonoWhatsapp,activo:p.activo});
  if(caps.has('PATIENT_REFERENCES'))add('PATIENT_REFERENCES',p.id,{id:p.id,label:`${p.nombres} ${p.apellidos}`});
 }
 if(caps.has('SERVICES'))for(const s of list('listarServiciosOdontologicos'))add('SERVICES',s.id,{id:s.id,nombre:s.nombre,precioBaseBs:s.precioBaseBs,activo:s.activo});
 if(caps.has('MANUAL_ORDERS'))for(const o of list('listarOrdenesCobro')){
  add('MANUAL_ORDERS',o.id,{id:o.id,pacienteId:o.paciente?.id,estado:o.estado,saldoPendienteBs:o.saldoPendienteBs});
  if(caps.has('INSTALLMENTS')){if(!Array.isArray(o.cuotas))throw error('OFFLINE_CACHE_INVALID_RESPONSE');for(const q of o.cuotas)add('INSTALLMENTS',q.id,{id:q.id,ordenId:o.id,numeroCuota:q.numeroCuota,montoCuotaBs:q.montoCuotaBs,estado:q.estado});}
 }
 if(finance){const moves=envelope.data.obtenerFlujoCaja?.movimientos;if(!Array.isArray(moves))throw error('OFFLINE_CACHE_INVALID_RESPONSE');for(const m of moves){
  const value={id:m.id,tipoMovimiento:m.tipoMovimiento,categoria:m.categoria,metodoPago:m.metodoPago,montoBs:m.montoBs,descripcion:m.descripcion,fechaMovimiento:m.fechaMovimiento};
  if(caps.has('CASH'))add('CASH',m.id,value);
  if(caps.has('EXPENSES')&&m.tipoMovimiento==='EGRESO'){const {tipoMovimiento,...expense}=value;add('EXPENSES',m.id,expense);}
 }}
 // Validate the entire response before writing any record. Writes retain per-record capture age.
 for(const row of rows){await assertCurrent();await workspace.putCachedRecord(row.category,row.id,row.value,assertLive);}
 return {saved:rows.length};
}
