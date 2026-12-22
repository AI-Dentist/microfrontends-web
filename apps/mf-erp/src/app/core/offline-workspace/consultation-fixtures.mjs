import {webcrypto} from 'node:crypto';
import {createRequire} from 'node:module';
import {OfflineWorkspace} from './workspace.mjs';

const {IDBFactory} = createRequire(import.meta.url)('fake-indexeddb');
export const base = Date.parse('2026-11-07T00:00:00Z');
const ids = {workspaceId:'11111111-1111-4111-8111-111111111111',deviceId:'22222222-2222-4222-8222-222222222222'};
const initialIdentity = {token:'synthetic',identityIssuer:'https://identity.example',identitySubject:'synthetic-owner',epoch:1};
const keys = await webcrypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const spki = Buffer.from(await webcrypto.subtle.exportKey('spki',keys.publicKey)).toString('base64');
const roles = {ADMIN:['CASH','EXPENSES','MANUAL_ORDERS','PATIENTS'],CAJERO:['CASH','EXPENSES','MANUAL_ORDERS'],RECEPCIONISTA:['MANUAL_ORDERS','PATIENTS']};
export async function host(role = 'ADMIN') {
  const indexedDB = new IDBFactory();
  const identity = {...initialIdentity};
  const clock = {value:base+1000, wall(){return this.value;}, mono(){return 0;}};
  const fetcher = async (_url,init) => {
    const requested = JSON.parse(init.body).variables.input;
    const claims = {version:1,grantId:webcrypto.randomUUID(),grantIssuer:'https://erp-grant.example',audience:'erp-offline-local-only',erpUserId:'44444444-4444-4444-8444-444444444444',identityIssuer:identity.identityIssuer,identitySubject:identity.identitySubject,role,capabilities:roles[role],workspaceId:requested.workspaceId,deviceId:requested.deviceId,issuedAt:new Date(clock.value).toISOString(),expiresAt:new Date(clock.value+28800000).toISOString()};
    const input = [{alg:'RS256',typ:'erp-offline-grant+jws',kid:'synthetic'},claims].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');
    const signature = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(input));
    return {ok:true,redirected:false,json:async()=>({data:{activarJornadaOffline:{credencial:input+'.'+Buffer.from(signature).toString('base64url'),clavePublicaSpki:spki}}})};
  };
  const make = () => new OfflineWorkspace({indexedDB,clock,getOnlineContext:()=>identity,endpoint:'https://shell.example/api/erp/graphql',fetcher});
  const workspace = make();
  await workspace.activate('123456',ids);
  return {workspace,make,clock,indexedDB,identity,setRole(value){role=value;}};
}
