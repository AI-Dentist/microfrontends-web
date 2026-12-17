const captions = new Map([
  ['NO_ASISTIO', 'No asistió'],
  ['anticipacionReserva', 'Anticipación de la reserva'],
  ['dias_promedio_entre_citas', 'Días promedio entre citas'],
  ['dias_reabastecimiento', 'Días de reabastecimiento'],
  ['rotacion_estimada', 'Rotación estimada'],
]);

function humanize(value) {
  const text = value.replace(/_+/g, ' ').trim().toLocaleLowerCase('es');
  return text.charAt(0).toLocaleUpperCase('es') + text.slice(1);
}

export function displayCode(value) {
  return captions.get(value) ?? (typeof value === 'string' && value.includes('_') ? humanize(value) : value);
}

export function displayFeatures(values) {
  return values.map(value => captions.get(value) ?? humanize(value)).join(', ');
}
