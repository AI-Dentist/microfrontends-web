import { gql } from 'apollo-angular';
import type { TypedDocumentNode } from '@apollo/client/core';

export type EstadoMonitoreoNegocio = 'ACTIVE' | 'PAUSED' | 'CANCELLED';
export type SenalMonitoreoNegocio = 'OVERDUE_DEBT' | 'FALLING_INCOME' | 'STOCK_SHORTAGE';
export type EstadoHallazgoMonitoreo = 'DETECTED' | 'NOT_DETECTED' | 'UNAVAILABLE';
export type EstadoEjecucionMonitoreo = 'EVALUATING' | 'COMPLETED' | 'SUPERSEDED' | 'ABANDONED' | 'FAILED';
export type ResultadoNotificacionMonitoreo =
  | 'NOT_ATTEMPTED' | 'SUPPRESSED_UNCHANGED' | 'NO_DETECTION' | 'DISABLED' | 'NOT_CONFIGURED'
  | 'INVALID_DECISION' | 'WEBHOOK_ACCEPTED' | 'WEBHOOK_REJECTED' | 'UNCONFIRMED';

export interface MonitoreoNegocio {
  id: string;
  estado: EstadoMonitoreoNegocio;
  frecuenciaMinutos: number;
  senales: SenalMonitoreoNegocio[];
  proximaEjecucion: string | null;
}

export interface HallazgoMonitoreo {
  senal: SenalMonitoreoNegocio;
  estado: EstadoHallazgoMonitoreo;
  mensaje: string;
  recomendacion: string | null;
}

export interface NotificacionMonitoreo {
  resultado: ResultadoNotificacionMonitoreo;
  aceptadaPorN8n: boolean;
  entregaConfirmada: boolean;
}

export interface EjecucionMonitoreo {
  eventoId: string;
  vencimiento: string;
  evaluadaEn: string | null;
  estado: EstadoEjecucionMonitoreo;
  hallazgos: HallazgoMonitoreo[];
  notificacion: NotificacionMonitoreo;
}

export const MONITOREO_FIELDS = 'id estado frecuenciaMinutos senales proximaEjecucion';
export const EJECUCION_FIELDS = `eventoId vencimiento evaluadaEn estado
  hallazgos { senal estado mensaje recomendacion }
  notificacion { resultado aceptadaPorN8n entregaConfirmada }`;

export const LISTAR_MONITOREOS_NEGOCIO = gql`
  query ListarMonitoreosNegocio { listarMonitoreosNegocio { ${MONITOREO_FIELDS} } }
` as TypedDocumentNode<{ listarMonitoreosNegocio: MonitoreoNegocio[] }, Record<string, never>>;

export const LISTAR_EJECUCIONES_MONITOREO = gql`
  query ListarEjecucionesMonitoreo($monitoreoId: UUID!, $limite: Int) {
    listarEjecucionesMonitoreo(monitoreoId: $monitoreoId, limite: $limite) { ${EJECUCION_FIELDS} }
  }
` as TypedDocumentNode<{ listarEjecucionesMonitoreo: EjecucionMonitoreo[] }, { monitoreoId: string; limite?: number }>;

export const CREAR_MONITOREO_NEGOCIO = gql`
  mutation CrearMonitoreoNegocio($instruccion: String!) {
    crearMonitoreoNegocio(instruccion: $instruccion) { ${MONITOREO_FIELDS} }
  }
` as TypedDocumentNode<{ crearMonitoreoNegocio: MonitoreoNegocio }, { instruccion: string }>;

export const PAUSAR_MONITOREO_NEGOCIO = gql`
  mutation PausarMonitoreoNegocio($monitoreoId: UUID!) {
    pausarMonitoreoNegocio(monitoreoId: $monitoreoId) { ${MONITOREO_FIELDS} }
  }
` as TypedDocumentNode<{ pausarMonitoreoNegocio: MonitoreoNegocio }, { monitoreoId: string }>;

export const REANUDAR_MONITOREO_NEGOCIO = gql`
  mutation ReanudarMonitoreoNegocio($monitoreoId: UUID!) {
    reanudarMonitoreoNegocio(monitoreoId: $monitoreoId) { ${MONITOREO_FIELDS} }
  }
` as TypedDocumentNode<{ reanudarMonitoreoNegocio: MonitoreoNegocio }, { monitoreoId: string }>;

export const CANCELAR_MONITOREO_NEGOCIO = gql`
  mutation CancelarMonitoreoNegocio($monitoreoId: UUID!) {
    cancelarMonitoreoNegocio(monitoreoId: $monitoreoId) { ${MONITOREO_FIELDS} }
  }
` as TypedDocumentNode<{ cancelarMonitoreoNegocio: MonitoreoNegocio }, { monitoreoId: string }>;
