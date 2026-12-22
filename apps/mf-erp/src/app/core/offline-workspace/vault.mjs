import {validCache} from './cache-projection.mjs';
// Local encrypted workspace only. No JWT/bearer is accepted as vault authority.
import {verifyPinnedGrant} from './grant.mjs';
const KDF={name:'PBKDF2',hash:'SHA-256',iterations:600000};
const encode=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true});
// Chunked: spreading a whole clinic cache into one call overflows the stack.
const base64=bytes=>{let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);};
const bytes=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const json=value=>encode.encode(JSON.stringify(value));
function clean(value){if(value instanceof Uint8Array)value.fill(0);else if(value instanceof ArrayBuffer)new Uint8Array(value).fill(0);}
function identity(value){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&typeof value.issuer==='string'&&value.issuer&&typeof value.subject==='string'&&value.subject&&(Number.isSafeInteger(value.epoch)||typeof value.epoch==='string'&&value.epoch)?Object.freeze({...value}):null;}
function pinBytes(pin){if(typeof pin!=='string'||!/^\d{6}$/u.test(pin))failure('OFFLINE_UNLOCK_FAILED');const bytes=encode.encode(pin);if(bytes.byteLength!==6)failure('OFFLINE_UNLOCK_FAILED');return bytes;}
export class OfflineVaultError extends Error{constructor(code){super(code);this.name='OfflineVaultError';this.code=code;}}
function failure(code='OFFLINE_UNLOCK_FAILED',cause){const error=new OfflineVaultError(code);if(cause)error.cause=cause;throw error;}
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const digest=value=>crypto.subtle.digest('SHA-256',value);
export async function workspaceScopeId(binding){
  if(!binding||typeof binding.identityIssuer!=='string'||typeof binding.identitySubject!=='string'||typeof binding.erpUserId!=='string'||typeof binding.workspaceId!=='string'||typeof binding.deviceId!=='string')failure('OFFLINE_GRANT_INVALID');
  return hex(new Uint8Array(await digest(json({issuer:binding.identityIssuer,subject:binding.identitySubject,user:binding.erpUserId,workspace:binding.workspaceId,device:binding.deviceId}))));
}
export class OfflineVault{
  #store;#scopeId;#clock;#identity;#credential;#authority;#expected;#ownerEpoch;#expiresAt;#dek=null;#keyId;#authorityId;#revision=0;#lastWall=null;#lastMono=null;#maxWall=null;#lastLockReason=null;#used;#generation=0;
  constructor({store,scopeId,clock,getIdentity}={}){
    this.#store=store;this.#scopeId=scopeId;this.#clock=clock;this.#identity=getIdentity;
    if(!store||!/^[0-9a-f]{64}$/u.test(scopeId)||typeof getIdentity!=='function'||!Number.isFinite(clock?.wall())||!Number.isFinite(clock?.mono()))failure('OFFLINE_STORAGE_FAILED');
  }
  // Device clocks may be fractional; the vault works on whole milliseconds and
  // never lets a clock value reach BigInt arithmetic unconverted.
  #wall(){const value=this.#clock?.wall();return Number.isFinite(value)?Math.floor(value):NaN;}
  #mono(){const value=this.#clock?.mono();return Number.isFinite(value)?Math.floor(value):NaN;}
  #aad(version=1){return json({schema:'erp-offline-vault-v1',version,scope:this.#scopeId});}
  // Wall bounds persist across documents; the monotonic clock is document-local
  // (performance.now() restarts near zero on reload), so it can only be compared
  // inside the same document.
  #time(){
    const wall=this.#wall(),mono=this.#mono();
    if(!Number.isFinite(wall)||!Number.isFinite(mono))failure('OFFLINE_CLOCK_ROLLBACK');
    if(this.#expiresAt!==null&&wall>=this.#expiresAt)failure('OFFLINE_LOCKED');
    if(this.#lastWall!==null&&wall<this.#lastWall)failure('OFFLINE_CLOCK_ROLLBACK');
    if(this.#lastMono!==null&&mono<this.#lastMono)failure('OFFLINE_CLOCK_ROLLBACK');
    // Within one document the monotonic clock is an independent witness: large
    // monotonic progress with a frozen wall means the wall was held back.
    // Within one document the monotonic clock is an independent witness: large
    // monotonic progress must be matched by a comparable wall advance.
    if(this.#lastWall!==null){
      const elapsedMono=mono-this.#lastMono,elapsedWall=wall-this.#lastWall;
      if(elapsedMono>60000&&(wall===this.#lastWall||elapsedWall<elapsedMono/4))failure('OFFLINE_CLOCK_ROLLBACK');
    }
    this.#lastWall=wall;this.#lastMono=mono;
  }
  #same(){
    const current=identity(this.#identity());
    // Offline there is no live identity to compare: unlock stays possible and the
    // caller must surface that the actor could not be re-verified.
    if(current===null)return;
    if(current.issuer!==this.#expected.identityIssuer||current.subject!==this.#expected.identitySubject||current.epoch!==this.#ownerEpoch)failure('OFFLINE_LOCKED');
  }
  #clear(){this.#generation++;clean(this.#dek);this.#dek=null;}
  #lockState(){this.#clear();return Object.freeze({status:'locked',capabilities:Object.freeze([])});}
  state(){
    try{if(!this.#dek)return this.#lockState();this.#time();this.#same();this.#lastLockReason=null;return Object.freeze({status:'unlocked',capabilities:Object.freeze([...this.#expected.capabilities])});}
    catch(error){this.#lastLockReason=error?.code??'OFFLINE_LOCKED';return this.#lockState();}
  }
  /** Throwing variant for an interactive unlock: the caller needs the real reason. */
  #verifiedState(){
    if(!this.#dek)failure('OFFLINE_LOCKED');
    this.#time();this.#same();
    return Object.freeze({status:'unlocked',capabilities:Object.freeze([...this.#expected.capabilities])});
  }
  async #seal(pin,dek,iterations,salt,iv,version,keyId,revision,clock){
    const password=pinBytes(pin);let material,derived;
    try{
      material=await crypto.subtle.importKey('raw',password,'PBKDF2',false,['deriveBits']);
      derived=new Uint8Array(await crypto.subtle.deriveBits({...KDF,salt,iterations},material,256));
      const wrapping=await crypto.subtle.importKey('raw',derived,'AES-GCM',false,['encrypt']);
      const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:this.#aad(version)},wrapping,dek));
      return{version,schema:'erp-offline-vault-v1',kdf:{...KDF},salt:base64(salt),wrap:{iv:base64(iv),cipher:base64(cipher)},clock,context:null,keyId,revision,retired:false};
    }finally{clean(password);clean(material);clean(derived);}
  }
  async #sealContext(pin,revision){
    // Context rewrites must reuse the persisted KDF salt: the storage port replaces
    // only the context slot, so a fresh salt would make it undecryptable.
    const salt=this.#salt,iv=crypto.getRandomValues(new Uint8Array(12)),contextIv=crypto.getRandomValues(new Uint8Array(12));
    const wall=this.#wall();this.#maxWall=Math.max(this.#maxWall??0,wall);const bounds={maxWall:this.#maxWall,lastWall:wall};
    // The outer record's mutable metadata is only a hint. The same values are sealed
    // inside the AEAD, so rewriting the outer copy cannot move the wall floor, change
    // the key binding, roll the revision back or clear retirement.
    const meta={keyId:this.#activeKeyId,authorityId:this.#authorityId,revision,retired:false,clock:{maxWall:bounds.maxWall,lastWall:bounds.lastWall}};
    const context={credential:this.#credential,authority:this.#authority,expected:this.#expected,ownerEpoch:this.#ownerEpoch,expiresAtMs:this.#expiresAt,meta};
    const sealed=await this.#seal(pin,this.#dek,this.#activeIterations,salt,iv,this.#activeVersion,this.#activeKeyId,revision,bounds);
    const contextEnvelope=await this.#seal(pin,json(context),this.#activeIterations,salt,contextIv,this.#activeVersion,this.#activeKeyId,revision,bounds);
    // Changes only with a new signed grant, so other documents can detect a replaced authority.
    sealed.context={iv:base64(contextIv),cipher:contextEnvelope.wrap.cipher,authorityId:this.#authorityId};return sealed;
  }
  /** Seals the next revision and refuses a port that reports any other revision. */
  async #commit(pin,write){
    const next=this.#revision+1;
    const sealed=await this.#sealContext(pin,next);
    let revision;try{revision=await write(sealed);}catch(error){if(error instanceof OfflineVaultError||error?.code?.startsWith?.('OFFLINE_'))throw error;if(error?.code==='OFFLINE_VAULT_INTEGRITY'){try{await this.#store.clearPenalty?.();}catch{}}failure('OFFLINE_STORAGE_FAILED',error);}
    if(revision!==next)failure('OFFLINE_VAULT_INTEGRITY');
    this.#revision=next;
  }
  #write(pin){return this.#commit(pin,sealed=>this.#store.replaceContext(this.#keyId,this.#revision,sealed.context,sealed.clock));}
  #activePin='';#activeKeyId='';#activeVersion=1;#activeIterations=KDF.iterations;#salt=null;
  async activate(activation,pin){
    this.#clear();
    try{
      const verified=await verifyPinnedGrant({credential:activation.credential,authority:activation.authority,expected:activation.binding,nowMs:this.#wall()});
      if(this.#scopeId!==await workspaceScopeId(verified.binding))failure('OFFLINE_GRANT_INVALID');
      const current=identity(this.#identity());
      if(current&&(current.issuer!==verified.grant.identityIssuer||current.subject!==verified.grant.identitySubject||current.epoch!==activation.ownerEpoch))failure('OFFLINE_GRANT_INVALID');
      if(await this.#store.load())failure('OFFLINE_GRANT_INVALID');
      const value=crypto.getRandomValues(new Uint8Array(32));this.#dek=value;this.#salt=crypto.getRandomValues(new Uint8Array(16));
      this.#credential=activation.credential;this.#authority=activation.authority;this.#expected=activation.binding;this.#ownerEpoch=activation.ownerEpoch;this.#expiresAt=verified.expiresAtMs;this.#keyId=hex(crypto.getRandomValues(new Uint8Array(16)));this.#authorityId=crypto.randomUUID();this.#revision=0;this.#time();
      this.#activePin=pin;this.#activeKeyId=this.#keyId;this.#activeVersion=1;this.#activeIterations=KDF.iterations;try{await this.#store.create(await this.#sealContext(pin,this.#revision));}catch(error){if(error instanceof OfflineVaultError)throw error;failure('OFFLINE_STORAGE_FAILED');}this.#activePin='';this.#lastWall=this.#wall();this.#lastMono=this.#mono();
      return this.state();
    }catch(error){this.#activePin='';this.#clear();if(error instanceof OfflineVaultError)throw error;if(error?.code?.startsWith('OFFLINE_'))throw error;failure('OFFLINE_STORAGE_FAILED',error);}
  }
  async unlock(pin){
    this.#clear();
    try{
      clean(pinBytes(pin));
      let envelope;try{envelope=await this.#store.load();}catch{failure('OFFLINE_STORAGE_FAILED');}if(!envelope)failure('OFFLINE_UNCONFIGURED');if(envelope.retired)failure('OFFLINE_RETIRED');
      if(this.#waiting(envelope))failure('OFFLINE_UNLOCK_BACKOFF');
      this.#format(envelope);
      // Cheap outer floor first: a rollback is refused before the attempt is charged.
      // The sealed copy is the authority and is re-checked after decryption.
      if(this.#wall()<envelope.clock?.maxWall)failure('OFFLINE_CLOCK_ROLLBACK');
      await this.#charge();
      const {dek,context}=await this.#open(envelope,pin);
      const meta=this.#adopt(envelope,context);
      this.#dek=dek;this.#restore(envelope,context,meta);
      if(this.#wall()<meta.clock.maxWall)failure('OFFLINE_CLOCK_ROLLBACK');
      const current=identity(this.#identity());
      if(current&&(current.issuer!==this.#expected.identityIssuer||current.subject!==this.#expected.identitySubject||current.epoch!==this.#ownerEpoch))failure();
      this.#activeKeyId=this.#keyId;this.#activeVersion=1;this.#activeIterations=envelope.kdf.iterations;if(this.#lastMono===null)this.#lastMono=this.#mono();this.#time();
      this.#activePin=pin;await this.#write(pin);this.#activePin='';
      try{await this.#store.clearPenalty?.();}catch{/* best effort */}return this.#verifiedState();
    }catch(error){this.#activePin='';this.#clear();if(error?.code==='OFFLINE_VAULT_INTEGRITY'){try{await this.#store.clearPenalty?.();}catch{}}if(error instanceof OfflineVaultError)throw error;if(error?.code?.startsWith?.('OFFLINE_'))throw error;failure('OFFLINE_UNLOCK_FAILED',error);}
  }
  #waiting(envelope){const until=envelope?.clock?.nextAttemptAt;return Number.isFinite(until)&&until>0&&this.#wall()<until;}
  /** Charges the attempt BEFORE any key derivation, so a burst cannot derive twice. */
  async #charge(){
    let claim;try{claim=await this.#store.chargeAttempt(this.#wall());}catch{failure('OFFLINE_STORAGE_FAILED');}
    if(claim?.missing)failure('OFFLINE_UNCONFIGURED');
    if(claim?.allowed!==true)failure('OFFLINE_UNLOCK_BACKOFF');
  }
  /** Structural gate: pins schema, version, KDF cost and slot shapes before any work. */
  #format(envelope){
    if(!envelope||envelope.schema!=='erp-offline-vault-v1'||envelope.version!==1||envelope.kdf?.name!==KDF.name||envelope.kdf?.hash!==KDF.hash||envelope.kdf?.iterations!==KDF.iterations)failure('OFFLINE_UNLOCK_FAILED');
    if(typeof envelope.salt!=='string'||typeof envelope.wrap?.iv!=='string'||typeof envelope.wrap?.cipher!=='string'||typeof envelope.context?.iv!=='string'||typeof envelope.context?.cipher!=='string')failure('OFFLINE_UNLOCK_FAILED');
  }
  /** One derivation unwraps the DEK and the sealed context; nothing outer is trusted. */
  async #open(envelope,pin){
    this.#format(envelope);
    const password=pinBytes(pin);let material,derived;
    try{
      const salt=bytes(envelope.salt),iv=bytes(envelope.wrap.iv),cipher=bytes(envelope.wrap.cipher);
      if(salt.length!==16||iv.length!==12||cipher.length!==48)failure('OFFLINE_UNLOCK_FAILED');
      material=await crypto.subtle.importKey('raw',password,'PBKDF2',false,['deriveBits']);
      derived=new Uint8Array(await crypto.subtle.deriveBits({...KDF,salt,iterations:envelope.kdf.iterations},material,256));
      const wrapping=await crypto.subtle.importKey('raw',derived,'AES-GCM',false,['decrypt']);
      const dek=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:this.#aad(envelope.version)},wrapping,cipher));
      const plain=decode.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(envelope.context.iv),additionalData:this.#aad(envelope.version)},wrapping,bytes(envelope.context.cipher)));
      let context;try{context=JSON.parse(plain);}catch{failure('OFFLINE_VAULT_INTEGRITY');}
      return{dek,context};
    }catch(error){if(error instanceof OfflineVaultError)throw error;if(error?.code?.startsWith?.('OFFLINE_'))throw error;failure('OFFLINE_UNLOCK_FAILED',error);}
    finally{clean(password);clean(material);clean(derived);}
  }
  /** Fails closed unless the sealed metadata copy equals the outer record metadata. */
  #adopt(envelope,context){
    let meta=context?.meta;
    if(!meta){
      if(!envelope.keyId||!Number.isSafeInteger(envelope.revision))failure('OFFLINE_VAULT_INTEGRITY');
      meta={keyId:envelope.keyId,revision:envelope.revision,retired:false,clock:{maxWall:Number.isFinite(envelope.clock?.maxWall)?envelope.clock.maxWall:0,lastWall:Number.isFinite(envelope.clock?.lastWall)?envelope.clock.lastWall:0}};
      return meta;
    }
    if(!meta||typeof meta!=='object'||meta.retired!==false||typeof meta.keyId!=='string'||!Number.isSafeInteger(meta.revision))failure('OFFLINE_VAULT_INTEGRITY');
    if(envelope.keyId!==meta.keyId||envelope.context.authorityId!==meta.authorityId||!Number.isSafeInteger(envelope.revision))failure('OFFLINE_VAULT_INTEGRITY');
    if(!Number.isFinite(meta.clock?.maxWall)||!Number.isFinite(meta.clock?.lastWall))failure('OFFLINE_VAULT_INTEGRITY');
    if(envelope.clock?.maxWall!==meta.clock.maxWall||envelope.clock?.lastWall!==meta.clock.lastWall)failure('OFFLINE_VAULT_INTEGRITY');
    // Retirement writes only the outer flag and moves the record exactly one revision
    // past the sealed copy, so any other divergence is a rewrite and not a retirement.
    const sealed=envelope.revision===meta.revision&&!envelope.retired;
    const retiredAfterSeal=envelope.revision===meta.revision+1&&Boolean(envelope.retired);
    if(!sealed&&!retiredAfterSeal)failure('OFFLINE_VAULT_INTEGRITY');
    return meta;
  }
  #restore(envelope,context,meta){
    this.#credential=context.credential;this.#authority=context.authority;this.#expected=context.expected;this.#ownerEpoch=context.ownerEpoch;this.#expiresAt=context.expiresAtMs;
    this.#salt=bytes(envelope.salt);this.#keyId=meta.keyId;this.#authorityId=meta.authorityId;this.#revision=envelope.revision;this.#lastWall=meta.clock.lastWall;this.#maxWall=meta.clock.maxWall;
  }
  get lastLockReason(){return this.#lastLockReason;}
  get expiresAtMs(){return this.#expiresAt;}
  /** Re-links a retained (retired) record after the original owner re-authenticates. */
  async relink(activation,pin){
    this.#clear();
    try{
      const verified=await verifyPinnedGrant({credential:activation.credential,authority:activation.authority,expected:activation.binding,nowMs:this.#wall()});
      if(this.#scopeId!==await workspaceScopeId(verified.binding))failure('OFFLINE_GRANT_INVALID');
      const envelope=await this.#store.load();
      if(!envelope||!envelope.retired)failure('OFFLINE_GRANT_INVALID');
      if(this.#waiting(envelope))failure('OFFLINE_UNLOCK_BACKOFF');
      this.#format(envelope);
      if(this.#wall()<envelope.clock?.maxWall)failure('OFFLINE_CLOCK_ROLLBACK');
      const live=identity(this.#identity());
      if(live&&(live.issuer!==verified.grant.identityIssuer||live.subject!==verified.grant.identitySubject||live.epoch!==activation.ownerEpoch))failure('OFFLINE_GRANT_INVALID');
      // A wrong relink PIN is a PIN guess and is charged exactly like an unlock.
      await this.#charge();
      const {dek,context}=await this.#open(envelope,pin);
      const meta=this.#adopt(envelope,context);
      this.#dek=dek;this.#restore(envelope,context,meta);
      this.#credential=activation.credential;this.#authority=activation.authority;this.#expected=activation.binding;this.#ownerEpoch=activation.ownerEpoch;this.#expiresAt=verified.expiresAtMs;this.#authorityId=crypto.randomUUID();
      if(this.#wall()<meta.clock.maxWall)failure('OFFLINE_CLOCK_ROLLBACK');
      this.#activeKeyId=this.#keyId;this.#activeVersion=1;this.#activeIterations=KDF.iterations;this.#time();
      this.#activePin=pin;await this.#commit(pin,sealed=>this.#store.relink(envelope.keyId,envelope.revision,sealed.context,sealed.clock));this.#activePin='';
      try{await this.#store.clearPenalty?.();}catch{/* best effort */}return this.state();
    }catch(error){this.#activePin='';this.#clear();if(error instanceof OfflineVaultError)throw error;if(error?.code?.startsWith?.('OFFLINE_'))throw error;failure('OFFLINE_STORAGE_FAILED',error);}
  }
  /** Renews an EXPIRED but retained workspace: same scope, same salt, same DEK. */
  async renew(activation,pin){
    this.#clear();
    try{
      const verified=await verifyPinnedGrant({credential:activation.credential,authority:activation.authority,expected:activation.binding,nowMs:this.#wall()});
      if(this.#scopeId!==await workspaceScopeId(verified.binding))failure('OFFLINE_GRANT_INVALID');
      const envelope=await this.#store.load();
      if(!envelope||envelope.retired)failure('OFFLINE_GRANT_INVALID');
      if(this.#waiting(envelope))failure('OFFLINE_UNLOCK_BACKOFF');
      this.#format(envelope);
      if(this.#wall()<envelope.clock?.maxWall)failure('OFFLINE_CLOCK_ROLLBACK');
      const live=identity(this.#identity());
      if(live&&(live.issuer!==verified.grant.identityIssuer||live.subject!==verified.grant.identitySubject||live.epoch!==activation.ownerEpoch))failure('OFFLINE_GRANT_INVALID');
      await this.#charge();
      const {dek,context}=await this.#open(envelope,pin);
      const meta=this.#adopt(envelope,context);
      this.#dek=dek;this.#restore(envelope,context,meta);
      this.#credential=activation.credential;this.#authority=activation.authority;this.#expected=activation.binding;this.#ownerEpoch=activation.ownerEpoch;this.#expiresAt=verified.expiresAtMs;this.#authorityId=crypto.randomUUID();
      this.#lastWall=Math.max(meta.clock.lastWall??0,this.#wall());this.#maxWall=meta.clock.maxWall;this.#lastMono=this.#mono();
      this.#activeKeyId=this.#keyId;this.#activeVersion=1;this.#activeIterations=envelope.kdf.iterations;this.#activePin=pin;
      await this.#commit(pin,sealed=>this.#store.replaceContext(this.#keyId,this.#revision,sealed.context,sealed.clock));
      this.#activePin='';try{await this.#store.clearPenalty?.();}catch{/* best effort */}return this.#verifiedState();
    }catch(error){this.#activePin='';this.#clear();if(error instanceof OfflineVaultError)throw error;if(error?.code?.startsWith?.('OFFLINE_'))throw error;failure('OFFLINE_STORAGE_FAILED',error);}
  }
  #businessCheck(generation){
    if(generation!==this.#generation)failure('OFFLINE_LOCKED');
    try{this.#verifiedState();}catch(error){this.#clear();throw error;}
  }
  /** Another document may have retired, purged or re-granted the record. */
  async #persisted(generation){
    this.#businessCheck(generation);
    let record;try{record=await this.#store.readBusiness();}catch(error){failure('OFFLINE_STORAGE_FAILED',error);}
    this.#businessCheck(generation);
    if(!record||record.retired||record.keyId!==this.#keyId||record.authorityId!==this.#authorityId){this.#clear();failure('OFFLINE_LOCKED');}
    return record;
  }
  /** Locks this document when the persisted authority no longer matches. */
  async verify(){
    if(!this.#dek)return;
    const generation=this.#generation;
    try{await this.#persisted(generation);}catch(error){
      this.#lastLockReason=error?.code??'OFFLINE_LOCKED';
      if(generation===this.#generation)this.#clear();
    }
  }
  async #businessRead(generation){
    const record=await this.#persisted(generation);
    if(!record.business)return {revision:0,data:{cache:{}}};
    const {revision,iv,cipher}=record.business;
    if(!Number.isSafeInteger(revision)||revision<1)failure('OFFLINE_VAULT_INTEGRITY');
    try{
      const key=await crypto.subtle.importKey('raw',this.#dek,'AES-GCM',false,['decrypt']);
      this.#businessCheck(generation);
      const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv),additionalData:json({schema:'erp-offline-business-v1',scope:this.#scopeId,keyId:this.#keyId,revision})},key,bytes(cipher));
      await this.#persisted(generation);
      const data=JSON.parse(decode.decode(plain));
      if(!data||!data.cache)failure('OFFLINE_VAULT_INTEGRITY');
      return {revision,data};
    }catch(error){if(error instanceof OfflineVaultError)throw error;failure('OFFLINE_VAULT_INTEGRITY',error);}
  }
  async #businessUpdate(change,guard){
    const generation=this.#generation;
    const check=()=>{this.#businessCheck(generation);guard?.();};
    for(let attempt=0;attempt<32;attempt++){
      check();
      const {revision,data}=await this.#businessRead(generation);
      check();
      const result=change(data);
      const next=revision+1,iv=crypto.getRandomValues(new Uint8Array(12));
      const key=await crypto.subtle.importKey('raw',this.#dek,'AES-GCM',false,['encrypt']);
      check();
      const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:json({schema:'erp-offline-business-v1',scope:this.#scopeId,keyId:this.#keyId,revision:next})},key,json(data));
      check();
      let written,denied;try{
        written=await this.#store.compareBusiness(this.#keyId,revision,{revision:next,iv:base64(iv),cipher:base64(new Uint8Array(cipher))},current=>{
          try{check();return current.context?.authorityId===this.#authorityId;}catch(error){denied=error;return false;}
        });
      }catch(error){failure('OFFLINE_STORAGE_FAILED',error);}
      if(written){
        // The transaction can commit just before a lock is observed.
        try{this.#businessCheck(generation);}catch{const uncertain=new OfflineVaultError('OFFLINE_COMMIT_UNCERTAIN');uncertain.operationId=result?.id;throw uncertain;}
        return result;
      }
      if(denied)throw denied;
      check();
    }
    failure('OFFLINE_STORAGE_CONFLICT');
  }
  #cacheAllowed(category){
    const capabilities={PATIENTS:['PATIENTS'],PATIENT_REFERENCES:['MANUAL_ORDERS'],CASH:['CASH'],SERVICES:['MANUAL_ORDERS'],INSTALLMENTS:['CASH'],MANUAL_ORDERS:['MANUAL_ORDERS','CASH'],EXPENSES:['EXPENSES']};
    return Object.hasOwn(capabilities,category) && capabilities[category].some(capability=>this.#expected.capabilities.includes(capability));
  }
  /** `guard` throws to deny the write; it runs after each await and inside the transaction. */
  async putCachedRecord(category,id,value,guard){return this.putCachedRecords([{category,id,value}],guard);}
  /** Saves every record in one encrypted commit, or none of them. */
  async putCachedRecords(records,guard){
    this.#businessCheck(this.#generation);
    const copies=records.map(({category,id,value})=>{
      if(!this.#cacheAllowed(category)||!validCache(category,id,value))failure('OFFLINE_INVALID_INPUT');
      return [JSON.stringify([category,id]),JSON.parse(JSON.stringify(value))];
    });
    if(!copies.length)return;
    const cachedAtMs=this.#wall();
    return this.#businessUpdate(data=>{
      const times=data.cacheTimes??={};
      for(const [key,copy] of copies){data.cache[key]=copy;times[key]=cachedAtMs;}
    },guard);
  }
  async getCachedRecord(category,id){
    return (await this.getCachedRecordWithMetadata(category,id))?.value??null;
  }
  async getCachedRecordWithMetadata(category,id){
    const generation=this.#generation;
    this.#businessCheck(generation);
    if(!this.#cacheAllowed(category)||typeof id!=='string'||!id)failure('OFFLINE_INVALID_INPUT');
    const {data}=await this.#businessRead(generation);
    const key=JSON.stringify([category,id]),value=data.cache[key];
    return value===undefined?null:{value,cachedAtMs:data.cacheTimes?.[key]??null};
  }
  async listCachedRecords(category){
    const generation=this.#generation;
    this.#businessCheck(generation);
    if(!this.#cacheAllowed(category))failure('OFFLINE_INVALID_INPUT');
    const {data}=await this.#businessRead(generation);
    return Object.entries(data.cache).flatMap(([key,value])=>{
      let pair;try{pair=JSON.parse(key);}catch{return [];}
      return Array.isArray(pair)&&pair.length===2&&pair[0]===category&&typeof pair[1]==='string'
        ? [{id:pair[1],value,cachedAtMs:data.cacheTimes?.[key]??null}] : [];
    });
  }
  async purge(){this.#clear();try{await this.#store.destroy();}catch{failure('OFFLINE_STORAGE_FAILED');}return this.#lockState();}
  lock(){return this.#lockState();}
  async retire(){this.#clear();try{await this.#store.retire();return this.#lockState();}catch{failure('OFFLINE_STORAGE_FAILED');}}
  logout(){return this.retire();}
  principalChanged(){return this.retire();}
}
