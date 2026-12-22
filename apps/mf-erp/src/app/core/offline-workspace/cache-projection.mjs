// Strict structural boundary for local business data; not server-side validation.
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(x);
const text = x => typeof x === 'string';
const decimal = x => typeof x === 'string' && /^-?\d+(?:\.\d+)?$/u.test(x);
const bool = x => typeof x === 'boolean';
const integer = x => Number.isSafeInteger(x);
const oneOf = values => x => values.includes(x);
const optional = test => x => x === null || test(x);
function object(value, required, optionalFields = {}) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const fields = {...required,...optionalFields};
  return Object.keys(value).every(key => Object.hasOwn(fields,key) && fields[key](value[key])) && Object.keys(required).every(key => Object.hasOwn(value,key));
}
// Bounded projections of PACIENTE_FIELDS and MOVIMIENTO_FIELDS; the latter
// deliberately excludes the receipt's role-protected signed PDF URL.
export function validCache(category,id,value) {
  if(typeof id !== 'string' || !id) return false;
  if(category === 'PATIENT_REFERENCES') return object(value,{id:uuid,label:text}) && value.id === id;
  if(category === 'PATIENTS') return object(value,{id:uuid,ciNit:text,nombres:text,apellidos:text,telefonoWhatsapp:text,activo:bool},
      {email:optional(text),direccion:optional(text),fechaNacimiento:optional(text),genero:optional(text)}) && value.id === id;
  if(category === 'CASH') return object(value,{id:uuid,tipoMovimiento:oneOf(['INGRESO','EGRESO']),categoria:text,metodoPago:oneOf(['EFECTIVO','QR_PAGOFACIL','TRANSFERENCIA']),montoBs:decimal,descripcion:text,fechaMovimiento:text}) && value.id === id;
  const money = decimal;
  const state = oneOf(['PENDIENTE','PARCIAL','PAGADO','ANULADO']);
  const fields = {
    SERVICES: {id:uuid,nombre:text,precioBaseBs:money,activo:bool},
    INSTALLMENTS: {id:uuid,ordenId:uuid,numeroCuota:x=>integer(x)&&x>0,montoCuotaBs:money,estado:oneOf(['PENDIENTE','PAGADA','VENCIDA','ANULADA'])},
    MANUAL_ORDERS: {id:uuid,pacienteId:uuid,estado:state,saldoPendienteBs:money},
    EXPENSES: {id:uuid,categoria:text,metodoPago:oneOf(['EFECTIVO','QR_PAGOFACIL','TRANSFERENCIA']),montoBs:money,descripcion:text,fechaMovimiento:text},
  };
  return Object.hasOwn(fields,category) && object(value,fields[category]) && value.id === id;
}
