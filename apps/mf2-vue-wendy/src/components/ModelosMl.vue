<template>
  <details class="model-card" @toggle="abrir">
    <summary>Cómo se evaluaron los modelos</summary>
    <template v-if="abierto">
      <p>Los modelos se entrenaron y evaluaron con datos sintéticos: estas cifras no miden el desempeño clínico.</p>
      <p v-if="cargando" role="status">Cargando métricas...</p>
      <div v-if="fallo" role="alert">
        <p>No se pudieron cargar las métricas: el servicio de ML no está disponible.</p>
        <button type="button" @click="cargar">Reintentar</button>
      </div>
      <template v-if="modelos">
        <p>Fecha de evaluación: {{ fecha }}</p>
        <section>
          <p class="kind">Aprendizaje supervisado</p>
          <h4>Random Forest: predice inasistencias</h4>
          <p>{{ entero(noShow.muestras_totales) }} muestras, {{ entero(noShow.muestras_evaluacion) }} reservadas para evaluación.</p>
          <table>
            <thead><tr><th scope="col">Métrica</th><th scope="col">Valor</th><th scope="col">Qué significa</th></tr></thead>
            <tbody>
              <tr v-for="m in METRICAS" :key="m.clave">
                <th scope="row">{{ m.nombre }}</th>
                <td>{{ m.formato(noShow.metricas?.[m.clave]) }}</td>
                <td>{{ m.ayuda }}</td>
              </tr>
            </tbody>
          </table>
        </section>
        <p class="kind">Aprendizaje no supervisado</p>
        <p>La silueta va de -1 a 1: cuanto más cerca de 1, mejor separados están los grupos.</p>
        <section v-for="g in grupos" :key="g.titulo">
          <h4>{{ g.titulo }}</h4>
          <p>{{ entero(g.modelo.muestras_totales) }} muestras, k = {{ entero(g.modelo.k) }} grupos.</p>
          <p>Grupos: <template v-if="!g.modelo.clusters?.length">Sin dato</template></p>
          <ul v-if="g.modelo.clusters?.length"><li v-for="nombre in g.modelo.clusters" :key="nombre">{{ nombre }}</li></ul>
          <p>Coeficiente de silueta: {{ decimal(g.modelo.metricas?.silhouette_score) }}</p>
        </section>
      </template>
    </template>
  </details>
</template>

<script setup>
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';

const props = defineProps({ service: { type: Object, required: true } });

const formatear = (value, format) => Number.isFinite(value) ? format(value) : 'Sin dato';
const entero = value => formatear(value, v => v.toLocaleString('es-BO'));
const decimal = value => formatear(value, v => v.toLocaleString('es-BO', { minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const porcentaje = value => formatear(value,
  v => `${(v * 100).toLocaleString('es-BO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);

const METRICAS = [
  { clave: 'accuracy', nombre: 'Exactitud', formato: porcentaje, ayuda: 'Proporción de citas clasificadas correctamente.' },
  { clave: 'precision', nombre: 'Precisión', formato: porcentaje, ayuda: 'De las inasistencias anunciadas, cuántas ocurrieron.' },
  { clave: 'recall', nombre: 'Sensibilidad', formato: porcentaje, ayuda: 'De las inasistencias reales, cuántas se detectaron.' },
  { clave: 'f1_score', nombre: 'Puntaje F1', formato: porcentaje, ayuda: 'Equilibrio entre precisión y sensibilidad.' },
  { clave: 'roc_auc', nombre: 'Área bajo la curva ROC', formato: decimal,
    ayuda: 'Capacidad de ordenar por riesgo: 0,5 equivale al azar y 1 es perfecto.' },
];

const card = shallowRef(null);
const cargando = ref(false);
const fallo = ref(false);
const abierto = ref(false);
let active = true;
let requestNumber = 0;

const modelos = computed(() => card.value?.modelos);
const noShow = computed(() => modelos.value.no_show_prediction ?? {});
const grupos = computed(() => [
  { titulo: 'K-Means: agrupa pacientes', modelo: modelos.value.patient_clustering ?? {} },
  { titulo: 'K-Means: agrupa insumos', modelo: modelos.value.stock_clustering ?? {} },
]);
const fecha = computed(() => {
  const date = new Date(card.value.evaluadoEn ?? NaN);
  return formatear(date.getTime(), () => date.toLocaleDateString('es-BO',
    { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
});

async function cargar() {
  const service = props.service;
  const request = ++requestNumber;
  const current = () => active && service === props.service && request === requestNumber;
  card.value = null;
  fallo.value = false;
  cargando.value = true;
  try {
    const body = await service.getModelCard();
    if (!current()) return;
    const data = body?.data;
    if (body?.success === false || !data?.modelos || !Object.keys(data.modelos).length) throw new Error('unavailable');
    card.value = data;
  } catch {
    // Backend error text stays out of the view.
    if (current()) fallo.value = true;
  } finally {
    if (current()) cargando.value = false;
  }
}

function abrir(event) {
  if (!event.target.open || abierto.value) return;
  abierto.value = true;
  cargar();
}

watch(() => props.service, () => {
  ++requestNumber;
  card.value = null;
  fallo.value = false;
  cargando.value = false;
  if (abierto.value) cargar();
});
onUnmounted(() => { active = false; });
</script>

<style scoped>
.model-card { margin-top: 24px; padding: 0 16px; background: var(--ws-surface); border: 1px solid var(--ws-line); border-radius: var(--ws-radius-lg); font-size: 14px; overflow-wrap: anywhere; }
summary { cursor: pointer; padding: 14px 0; color: var(--ws-action); font-weight: 600; }
h4 { margin: 4px 0 8px; font-size: 15px; }
.kind { margin: 20px 0 0; color: var(--ws-secondary); font-size: 12px; font-weight: 600; }
table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
th, td { padding: 8px 6px; border-bottom: 1px solid var(--ws-line); text-align: left; vertical-align: top; overflow-wrap: normal; }
td:nth-child(2) { white-space: nowrap; }
@media (max-width: 760px) {
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tr { display: grid; grid-template-columns: 1fr auto; border-bottom: 1px solid var(--ws-line); }
  th, td { border: 0; }
  td:last-child { grid-column: 1 / -1; padding-top: 0; }
}
</style>
