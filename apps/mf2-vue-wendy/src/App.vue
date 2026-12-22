<template>
  <div class="container ws-operations">
    <header class="header">
      <h1>Agenda, horarios y stock</h1>
      <p class="subtitle">Citas, disponibilidad de consultorios e inventario de insumos (servicio de agenda y stock).</p>
    </header>

    <!-- Navegación entre módulos -->
    <div class="tabs">
      <button :class="{ active: tab === 'citas' }" @click="selectTab('citas')">📅 Citas Agendadas</button>
      <button :class="{ active: tab === 'horarios' }" @click="selectTab('horarios')">⏰ Horarios Médicos</button>
      <button :class="{ active: tab === 'stock' }" @click="selectTab('stock')">📦 Inventario y Stock</button>
    </div>

    <main class="content">
      <div v-if="cargando" class="loading">Cargando datos desde MS3...</div>
      <div v-if="error" class="error">{{ error }}</div>

      <!-- TAB 1: CITAS (Listado + Formulario) -->
      <section v-if="tab === 'citas' && !cargando">
        <!-- Formulario de Agendamiento -->
        <div class="card form-card">
          <h3>Agendar Nueva Cita Médica</h3>
          <CitaForm :key="formVersion" :hosted="hosted" :catalogos="catalogos" :catalog-error="catalogError"
            :enviando="enviando || stockBusy" @guardar="guardarCita" @buscar-pacientes="buscarPacientes" />
          <p v-if="mensajeExito" class="success-msg">{{ mensajeExito }}</p>
        </div>

        <h3 class="section-title">Citas Registradas</h3>
        <p v-if="!mlDisponible" role="status">ML no disponible. Las citas siguen disponibles sin predicción.</p>
        <p v-if="mlError" role="status">{{ mlError }}</p>
        <p v-if="patientClusters?.synthetic || citas.some(c => c.datosEntrenamientoSinteticos)">Datos sintéticos: apoyo operativo, no certeza clínica.</p>
        <div v-if="puedeVerSegmentos" data-cluster-summary aria-label="Segmentación de pacientes">
          <h4>Segmentación K-Means de pacientes</h4>
          <span v-for="(count, label) in patientClusters?.group?.distribucion" :key="label" class="badge">{{ label }}: {{ count }}</span>
        </div>
        <label><input type="checkbox" aria-label="Solo alto riesgo" v-model="soloAltoRiesgo" /> Solo alto riesgo</label>
        <div class="table-wrap"><table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Fecha y Hora</th>
              <th>Odontólogo</th>
              <th>Consultorio</th>
              <th>Paciente</th>
              <th>Estado</th>
              <th>{{ puedeVerSegmentos ? 'Riesgo y segmento ML' : 'Riesgo ML' }}</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in citasFiltradas" :key="c.id">
              <td><code>{{ c.id.substring(0, 8) }}...</code></td>
              <td>{{ c.fecha_hora }}</td>
              <td>{{ nombre('odontologos', c.odontologo_id) }}</td>
              <td>{{ nombre('consultorios', c.consultorio_id) }}</td>
              <td>{{ nombre('pacientes', c.paciente_id) }}</td>
              <td><span class="badge">{{ displayCode(c.estado) }}</span></td>
              <td class="ml-cell">
                <div class="ml-risk-summary" v-if="mlDisponible && c.nivelRiesgo && c.probabilidadNoShow != null" >
                  <span data-risk :class="['badge', 'ml-risk-badge', c.nivelRiesgo === 'ALTO' ? 'alerta' : 'ok']">{{ c.nivelRiesgo }} · {{ Math.round(c.probabilidadNoShow * 100) }}%</span>
                  <span v-if="c.featuresImputadas?.length" data-estimated class="badge ml-estimated">Estimado</span>
                  <p>{{ c.accionRecomendada }}</p>
                </div>
                <span v-else>Sin predicción</span>
                <p v-if="puedeVerSegmentos" class="ml-segment"><span class="ml-label">Segmento</span>{{ clusterDe('pacientes', 'paciente_id', c.paciente_id) }}</p>
                <details class="ml-details">
                  <summary>Detalles del análisis</summary>
                  <p v-if="c.featuresImputadas?.length" data-prediction-imputed>Variables imputadas: {{ displayFeatures(c.featuresImputadas) }}</p>

                <p v-if="clusterAssignment('pacientes', 'paciente_id', c.paciente_id)?.featuresImputadas?.length" data-cluster-imputed>Variables imputadas: {{ displayFeatures(clusterAssignment('pacientes', 'paciente_id', c.paciente_id).featuresImputadas) }}</p>
                <p v-if="clusterAssignment('pacientes', 'paciente_id', c.paciente_id)?.featuresEstimadas?.length" data-cluster-estimated>Variables estimadas: {{ displayFeatures(clusterAssignment('pacientes', 'paciente_id', c.paciente_id).featuresEstimadas) }}</p>
                <div v-if="clusterAssignment('pacientes', 'paciente_id', c.paciente_id)" data-spending>
                  <p v-if="patientSpending(c.paciente_id).hasReal" data-spending-real>
                    Gasto real verificado: {{ patientSpending(c.paciente_id).realAmount }} Bs
                  </p>
                  <p v-if="patientSpending(c.paciente_id).hasEstimated" data-spending-estimated>
                    Gasto estimado (referencia): {{ patientSpending(c.paciente_id).estimatedAmount }} Bs
                  </p>
                  <p v-if="patientSpending(c.paciente_id).isUnavailable" data-spending-unavailable>
                    Gasto no disponible
                  </p>
                </div>
                </details>
              </td>
              <td>
                <CitaAcciones :cita="c" :stock="stock" :busy="enviando || stockBusy"
                  @cancelar="ejecutar(s => s.cancelarCita(c.id), 'Cita cancelada.')"
                  @no-asistio="ejecutar(s => s.noAsistio(c.id), 'Cita marcada como no asistió.')"
                  @reprogramar="fecha => ejecutar(s => s.reprogramarCita(c.id, toBackendDateTime(fecha)), 'Cita reprogramada.')"
                  @completar="datos => ejecutar(s => s.completarCita(c.id, datos), 'Cita completada.')" />
              </td>
            </tr>
            <tr v-if="citasFiltradas.length === 0">
              <td colspan="8" class="text-center">No hay citas agendadas</td>
            </tr>
          </tbody>
        </table></div>
      </section>

      <!-- TAB 2: HORARIOS -->
      <section v-if="tab === 'horarios' && !cargando">
        <h3 class="section-title">Disponibilidad de Odontólogos</h3>
        <div v-if="puedeEditarHorarios" class="card form-card">
          <h3>Crear horario (solo ADMIN)</h3>
          <HorarioForm :hosted="hosted" :catalogos="catalogos" :catalog-error="catalogError" :busy="enviando || stockBusy"
            @crear="horario => ejecutar(s => s.crearHorario(horario), 'Horario creado.')" />
          <p v-if="mensajeExito" class="success-msg">{{ mensajeExito }}</p>
        </div>
        <p v-else class="read-only">Los horarios son de solo lectura: crear o modificar horarios requiere el rol ADMIN.</p>
        <div class="table-wrap"><table class="data-table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Odontólogo</th>
              <th>Especialidad</th>
              <th>Consultorio</th>
              <th>Fecha</th>
              <th>Horario</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="h in horarios" :key="h.id">
              <td>{{ h.id }}</td>
              <td>{{ nombre('odontologos', h.odontologo_id) }}</td>
              <td>{{ h.especialidad }}</td>
              <td>{{ nombre('consultorios', h.consultorio_id) }}</td>
              <td>{{ h.fecha }}</td>
              <td>{{ h.hora_inicio }} - {{ h.hora_fin }}</td>
              <td>
                <span :class="['badge', h.disponible ? 'disponible' : 'ocupado']">
                  {{ h.disponible ? 'Disponible' : 'Ocupado' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table></div>
      </section>

      <!-- TAB 3: STOCK -->
      <section v-if="tab === 'stock' && !cargando">
        <h3 class="section-title">Stock de Insumos Odontológicos</h3>
        <p v-if="mlError" role="status">{{ mlError }}</p>
        <p v-if="stockClusters?.synthetic">Datos sintéticos: agrupación operativa estimada.</p>
        <div class="card form-card">
          <h3>Registrar movimiento de stock</h3>
          <MovimientoForm :key="stockFormVersion" :stock="stock" :busy="enviando || stockBusy"
            @registrar="registrarMovimiento" />
          <p v-if="mensajeExito" class="success-msg">{{ mensajeExito }}</p>
        </div>
        <div class="table-wrap"><table class="data-table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Insumo</th>
              <th>Stock Actual</th>
              <th>Mínimo</th>
              <th>Unidad</th>
              <th>Rotación K-Means</th>
              <th>Alerta Reposición</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in stock" :key="item.id">
              <td>{{ item.codigo }}</td>
              <td>{{ item.nombre }}</td>
              <td><strong>{{ item.stock_actual }}</strong></td>
              <td>{{ item.stock_minimo }}</td>
              <td>{{ item.unidad_medida }}</td>
              <td>
                <span class="badge">{{ clusterDe('stock', 'insumo_id', item.id) }}</span>
                <p v-if="clusterAssignment('stock', 'insumo_id', item.id)?.featuresImputadas?.length" data-cluster-imputed>Variables imputadas: {{ displayFeatures(clusterAssignment('stock', 'insumo_id', item.id).featuresImputadas) }}</p>
                <p v-if="clusterAssignment('stock', 'insumo_id', item.id)?.featuresEstimadas?.length" data-cluster-estimated>Variables estimadas: {{ displayFeatures(clusterAssignment('stock', 'insumo_id', item.id).featuresEstimadas) }}</p>
              </td>
              <td>
                <span :class="['badge', item.alerta_reposicion ? 'alerta' : 'ok']">
                  {{ item.alerta_reposicion ? '⚠️ Reponer urgente' : 'OK' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table></div>
      </section>

      <ModelosMl :service="ms3Service" />
    </main>
  </div>
</template>

<script setup>
import { displayCode, displayFeatures } from './display-labels.mjs';
import { computed, ref, onMounted, onUnmounted, watch } from 'vue';
import { createMs3Service, createIntent, describeError, hasRole, listFrom, Ms3CapabilityError, toBackendDateTime } from './api/ms3Api.js';
import { createErpCatalogService } from './api/erpCatalogApi.js';
import { tabForContext, navigateTab } from './lifecycle.js';
import CitaForm from './components/CitaForm.vue';
import CitaAcciones from './components/CitaAcciones.vue';
import HorarioForm from './components/HorarioForm.vue';
import MovimientoForm from './components/MovimientoForm.vue';
import ModelosMl from './components/ModelosMl.vue';
import { resolvePatientSpending } from './utils/spending.js';

const props = defineProps({ context: Object });
const hosted = computed(() => !!props.context);
// Hosted instances bind the exact host getter and base; replacing either
// retires the previous service so its late results never reach this view.
const ms3Service = computed(() => props.context
  ? createMs3Service({ hosted: true, apiBaseUrl: props.context.apiBaseUrl,
    getAccessToken: props.context.getAccessToken })
  : createMs3Service());
watch(ms3Service, (_, previous) => previous.retire());
// Catalog IDs come only from the ERP. erpUrl is a string, so unrelated context
// updates (navigation) do not recreate the client.
const erpUrl = computed(() => props.context?.serviceBaseUrls?.erp);
const erpService = computed(() => props.context
  ? createErpCatalogService({ hosted: true, erpUrl: erpUrl.value, getAccessToken: props.context.getAccessToken })
  : null);
watch(erpService, (_, previous) => previous?.retire());
const tab = ref(tabForContext(props.context));
watch(() => props.context?.path, () => { tab.value = tabForContext(props.context); });
function selectTab(next) {
  const local = navigateTab(props.context, next);
  if (local) tab.value = local;
}
let active = true;
let loadGeneration = 0;
let catalogGeneration = 0;
const citas = ref([]);
const horarios = ref([]);
const stock = ref([]);
const soloAltoRiesgo = ref(false);
const mlDisponible = ref(true);
// Without the Shell signal, MS3 remains authoritative as in the legacy UI.
const legacyPatientSegmentation = props.context?.subscribePatientSegmentation == null;
const puedeVerSegmentos = ref(legacyPatientSegmentation);
const patientClusters = ref(null);
const stockClusters = ref(null);
const mlError = ref('');
let clusterRequest = 0;
let stopPatientAccess;
const citasFiltradas = computed(() => soloAltoRiesgo.value ? citas.value.filter(c => c.nivelRiesgo === 'ALTO') : citas.value);
const clusterAssignment = (group, key, id) => (group === 'pacientes' ? patientClusters.value : stockClusters.value)
  ?.group?.asignaciones?.find(item => item[key] === id);
const clusterDe = (group, key, id) => clusterAssignment(group, key, id)?.cluster ?? 'Sin segmento';
const patientSpending = pacienteId => resolvePatientSpending(clusterAssignment('pacientes', 'paciente_id', pacienteId));
function setPatientAccess(allowed) {
  if (!active || puedeVerSegmentos.value === (allowed === true)) return;
  patientClusters.value = null;
  puedeVerSegmentos.value = allowed === true;
  // Any permission change supersedes in-flight requests: a late response can no
  // longer change stock, banners or patient state. Regrant reloads patient data;
  // a downgrade reloads only stock that had not arrived yet.
  if (puedeVerSegmentos.value || !stockClusters.value) void cargarClusters();
  else ++clusterRequest;
}
async function cargarClusters() {
  const service = ms3Service.value;
  const request = ++clusterRequest;
  const requestedPatients = puedeVerSegmentos.value;
  const current = () => active && service === ms3Service.value && request === clusterRequest;
  mlError.value = '';
  try {
    const result = await service.getClusters();
    if (!current()) return;
    const data = result.data ?? result;
    const synthetic = data.datosSinteticos || data.datosEntrenamientoSinteticos;
    // Retain the previously published `insumos` alias for stock only.
    const stockGroup = data.stock ?? data.insumos;
    stockClusters.value = stockGroup ? { group: stockGroup, synthetic } : null;
    const group = data.pacientes;
    if (requestedPatients && puedeVerSegmentos.value && (group || legacyPatientSegmentation)) {
      const hasSegments = group?.asignaciones?.length || Object.keys(group?.distribucion ?? {}).length;
      patientClusters.value = { group, synthetic: synthetic && (legacyPatientSegmentation || !!hasSegments) };
    }
  } catch {
    // A shared endpoint error may contain patient detail: show only availability,
    // with or without the Shell permission signal (S11).
    if (current()) mlError.value = 'ML no disponible.';
  }
}
const catalogos = ref({ odontologos: [], consultorios: [], pacientes: [] });
const catalogError = ref(null);
const puedeEditarHorarios = ref(true);
const cargando = ref(true);
const enviando = ref(false);
const error = ref(null);
const mensajeExito = ref('');
const formVersion = ref(0);
// One idempotency key per appointment-creation intent; retries of the same payload reuse it.
const citaIntent = createIntent();
const stockFormVersion = ref(0);
const stockBusy = ref(false);
// A form (including its unresolved intent) belongs to exactly one service.
watch(ms3Service, () => {
  stockFormVersion.value++;
  stockBusy.value = false;
}, { flush: 'sync' });

// Hosted views show the ERP label; unknown IDs fall back to the raw ID.
const nombre = (catalogo, id) => catalogos.value[catalogo].find(item => item.id === id)?.label ?? id;

// The backend guard stays authoritative; this only hides the ADMIN-only form.
function actualizarRol() {
  if (!props.context) { puedeEditarHorarios.value = true; return; }
  let token = null;
  try { token = props.context.getAccessToken(); } catch { /* the service fails closed */ }
  puedeEditarHorarios.value = hasRole(token, 'ADMIN');
}

async function leerDatos(service) {
  const [citasRes, horariosRes, stockRes] = await Promise.all([
    service.getCitas(),
    service.getHorarios(),
    service.getStock()
  ]);
  return { mlDisponible: citasRes?.data?.mlDisponible !== false, citas: listFrom(citasRes, 'citas'), horarios: listFrom(horariosRes, 'horarios'),
    stock: listFrom(stockRes, 'insumos') };
}

function aplicar(datos) {
  citas.value = datos.citas;
  mlDisponible.value = datos.mlDisponible;
  horarios.value = datos.horarios;
  stock.value = datos.stock;
}

const cargarDatos = async () => {
  const generation = ++loadGeneration;
  cargando.value = true;
  error.value = null;
  actualizarRol();
  try {
    const service = ms3Service.value;
    const datos = await leerDatos(service);
    if (!active || generation !== loadGeneration || service !== ms3Service.value) return;
    aplicar(datos);
  } catch (e) {
    if (active && generation === loadGeneration) error.value = describeError(e);
  } finally {
    if (active && generation === loadGeneration) cargando.value = false;
  }
};

const cargarCatalogos = async () => {
  const service = erpService.value;
  if (!service) return;
  const generation = ++catalogGeneration;
  catalogError.value = null;
  try {
    const [odontologos, consultorios, pacientes] = await Promise.all([
      service.listarOdontologos(), service.listarConsultorios(), service.listarPacientes()]);
    if (!active || generation !== catalogGeneration || service !== erpService.value) return;
    catalogos.value = { odontologos, consultorios, pacientes };
  } catch (e) {
    if (active && generation === catalogGeneration) catalogError.value = e.message;
  }
};

async function buscarPacientes(termino) {
  const service = erpService.value;
  try {
    const pacientes = await service.listarPacientes(termino);
    if (active && service === erpService.value) catalogos.value = { ...catalogos.value, pacientes };
  } catch (e) {
    if (active && service === erpService.value) catalogError.value = e.message;
  }
}

// Runs one explicit user action against the current service, then re-reads the
// server state. A failure keeps the form (and its idempotency intent) for a retry.
async function ejecutar(accion, mensajePorDefecto) {
  if (stockBusy.value) return false;
  const service = ms3Service.value;
  enviando.value = true;
  error.value = null;
  mensajeExito.value = '';
  try {
    const respuesta = await accion(service);
    if (!active || service !== ms3Service.value) return false;
    mensajeExito.value = respuesta?.mensaje || mensajePorDefecto;
    const datos = await leerDatos(service);
    if (active && service === ms3Service.value) aplicar(datos);
    return true;
  } catch (e) {
    if (active && service === ms3Service.value) error.value = describeError(e);
    return false;
  } finally {
    if (active) enviando.value = false;
  }
}

// Stock alone rechecks the live capability after every await. A token refresh
// behind the same getter is valid; a missing/throwing token retires this scope.
function stockScopeLive(service) {
  if (!active || service !== ms3Service.value || service.retired) return false;
  if (hosted.value) {
    let token;
    try { token = props.context.getAccessToken(); } catch { /* fail closed */ }
    if (typeof token !== 'string' || !token) {
      service.retire();
      return false;
    }
  }
  return true;
}

async function registrarMovimiento(payload, submission) {
  const service = ms3Service.value;
  if (stockBusy.value || enviando.value) return;
  if (!stockScopeLive(service)) {
    if (active && service === ms3Service.value) {
      error.value = describeError(new Ms3CapabilityError());
      submission.settle();
    }
    return;
  }
  stockBusy.value = true;
  error.value = null;
  mensajeExito.value = '';
  let acknowledged = false;
  try {
    const respuesta = await service.registrarMovimiento(payload, {
      idempotencyKey: submission.idempotencyKey,
    });
    if (!stockScopeLive(service)) return;
    // Commit the acknowledgement before GET: a failed refresh is not a failed
    // movement and must never leave the completed write available for retry.
    acknowledged = true;
    submission.complete();
    mensajeExito.value = respuesta?.mensaje || 'Movimiento registrado.';
    const datos = await leerDatos(service);
    if (stockScopeLive(service)) aplicar(datos);
  } catch (e) {
    if (stockScopeLive(service)) {
      error.value = acknowledged
        ? `Movimiento registrado; no se pudo actualizar los datos: ${describeError(e)}`
        : describeError(e);
    }
  } finally {
    // A revoked current scope must release its own lock without publishing
    // stale data. A replaced/unmounted scope must never release a newer lock.
    if (active && service === ms3Service.value) {
      const live = stockScopeLive(service);
      stockBusy.value = false;
      submission.settle();
      if (!live) error.value = describeError(new Ms3CapabilityError());
    }
  }
}

async function guardarCita(payload) {
  const idempotencyKey = citaIntent.key(payload);
  const creada = await ejecutar(service => service.crearCita(payload, { idempotencyKey }),
    '¡Cita agendada exitosamente!');
  if (creada) {
    citaIntent.renew();
    formVersion.value++;
  }
}

onMounted(() => {
  cargarDatos(); cargarCatalogos();
  stopPatientAccess = props.context?.subscribePatientSegmentation?.(setPatientAccess);
  if (legacyPatientSegmentation || !puedeVerSegmentos.value) cargarClusters();
});
watch(ms3Service, cargarDatos);
watch(ms3Service, () => {
  patientClusters.value = null;
  stockClusters.value = null;
  cargarClusters();
});
watch(erpService, cargarCatalogos);
onUnmounted(() => {
  active = false;
  stopPatientAccess?.();
  ms3Service.value.retire();
  erpService.value?.retire();
});
</script>

<style src="./style.css"></style>

<style scoped>
/* ML summary stays compact; technical provenance is preserved in a native disclosure. */
.ml-cell { min-width: 230px; max-width: 320px; vertical-align: top; }
.ml-risk-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.ml-risk-summary .ml-risk-badge { display: inline-flex; border-radius: var(--ws-radius-sm); white-space: nowrap; }
.ml-risk-summary p { flex-basis: 100%; margin: 2px 0 0; font-size: 13px; color: var(--ws-secondary); }
.ml-estimated { color: var(--ws-secondary); background: var(--ws-muted-bg); }
.ml-segment { margin: 10px 0; line-height: 1.5; font-size: 13px; overflow-wrap: anywhere; }
.ml-label { display: block; color: var(--ws-secondary); font-size: 12px; font-weight: 600; }
.ml-details { font-size: 12px; color: var(--ws-secondary); overflow-wrap: anywhere; }
.ml-details summary { cursor: pointer; color: var(--ws-action); padding: 6px 0; font-weight: 600; }
.ml-details summary:focus-visible { outline: 2px solid var(--ws-focus); outline-offset: 3px; }
.ml-details p { margin: 8px 0; line-height: 1.5; }
/* Layout only: colors, controls and states come from the scoped workspace layer in style.css. */
.container { margin: 0 auto; }
.header { margin-bottom: 24px; }
.header h1 { margin: 0; font-size: 24px; line-height: 1.18; letter-spacing: -.24px; }
.subtitle { font-size: 14px; margin: 8px 0 0; }
.tabs { display: flex; margin-bottom: 24px; }
.tabs button { padding: 10px 18px; font-weight: 600; }
.card { margin-bottom: 24px; }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); align-items: flex-end; }
.form-group label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 6px; }
.form-group input { width: 100%; }
.btn-primary { width: 100%; }
.success-msg { font-weight: 600; margin: 12px 0 0; }
.section-title { margin: 24px 0 12px; font-size: 17px; }
.data-table { width: 100%; font-size: 14px; }
.data-table th, .data-table td { padding: 12px 16px; text-align: left; }
.data-table th { font-weight: 600; }
.badge { padding: 4px 10px; font-size: 12px; font-weight: 600; }
.loading, .text-center { text-align: center; padding: 24px; color: var(--ws-secondary); }
.read-only { font-size: 14px; }
.error { padding: 12px 16px; border: 1px solid var(--ws-danger-line); border-radius: var(--ws-radius); margin-bottom: 20px; }
</style>
