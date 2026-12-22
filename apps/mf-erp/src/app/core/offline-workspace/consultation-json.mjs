// Consultation-only JSON decoder: exact numbers at explicitly selected money paths.
// It never passes that numeric token through Number/JSON.parse.
const invalid=()=>{throw Object.assign(Error('OFFLINE_CACHE_INVALID_RESPONSE'),{code:'OFFLINE_CACHE_INVALID_RESPONSE'});};
function plain(token){
 const m=/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/u.exec(token);if(!m)invalid();
 const exponent=Number(m[4]??0);if(!Number.isSafeInteger(exponent)||Math.abs(exponent)>1000||token.length>2000)invalid();
 const digits=m[2]+(m[3]??''),point=m[2].length+exponent;
 let out=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);
 out=out.replace(/^0+(?=\d)/u,'').replace(/(\.\d*?)0+$/u,'$1').replace(/\.$/u,'');
 return /^0(?:\.0*)?$/u.test(out)?'0':m[1]+out;
}
export function decodeConsultationEnvelope(source){
 if(typeof source!=='string'||source.length>1048576)invalid();
 let i=0;
 const ws=()=>{while(/[\t\n\r ]/u.test(source[i]??'')&&i<source.length)i++;};
 function string(){
  const start=i++;for(;i<source.length;i++){
   if(source[i]==='\\'){i++;continue;}
   if(source[i]==='"'){try{return JSON.parse(source.slice(start,++i));}catch{invalid();}}
  }invalid();
 }
 function value(path,depth){
  if(depth>64)invalid();ws();const ch=source[i];
  if(ch==='"')return string();
  if(ch==='{'){
   i++;ws();const result={},seen=new Set();if(source[i]==='}'){i++;return result;}
   for(;;){
    ws();if(source[i]!=='"')invalid();const key=string();
    if(seen.has(key)||['__proto__','constructor','prototype'].includes(key))invalid();seen.add(key);
    ws();if(source[i++]!==':')invalid();result[key]=value([...path,key],depth+1);ws();
    const end=source[i++];if(end==='}')return result;if(end!==',')invalid();
   }
  }
  if(ch==='['){
   i++;ws();const result=[];if(source[i]===']'){i++;return result;}
   for(;;){result.push(value([...path,String(result.length)],depth+1));ws();const end=source[i++];if(end===']')return result;if(end!==',')invalid();}
  }
  for(const [text,v] of [['true',true],['false',false],['null',null]])if(source.startsWith(text,i)){i+=text.length;return v;}
  const match=/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(source.slice(i));if(!match)invalid();i+=match[0].length;
  if(path[0]==='data'&&((path.length===4&&path[1]==='listarServiciosOdontologicos'&&path[3]==='precioBaseBs')||(path.length===4&&path[1]==='listarOrdenesCobro'&&path[3]==='saldoPendienteBs')||(path.length===6&&path[1]==='listarOrdenesCobro'&&path[3]==='cuotas'&&path[5]==='montoCuotaBs')||(path.length===5&&path[1]==='obtenerFlujoCaja'&&path[2]==='movimientos'&&path[4]==='montoBs')))return plain(match[0]);
  const number=Number(match[0]);if(!Number.isFinite(number))invalid();return number;
 }
 const result=value([],0);ws();if(i!==source.length||!result||Array.isArray(result)||typeof result!=='object')invalid();return result;
}
