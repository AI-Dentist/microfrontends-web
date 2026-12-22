export interface ConsultationWorkspace {
  status(): Promise<{status: string; capabilities: readonly string[]}>;
  putCachedRecords(records: readonly {category: string; id: string; value: unknown}[], guard?: () => void): Promise<void>;
}
export interface ConsultationOnlineContext {
  token: string;
  identityIssuer: string;
  identitySubject: string;
  epoch: string | number;
}
export function consultationCategories(capabilities?: readonly string[]): {id: string; label: string}[];
export function populateConsultation(options: {
  workspace: ConsultationWorkspace;
  endpoint: string;
  getOnlineContext: () => ConsultationOnlineContext | null;
  fetcher?: typeof fetch;
  from: string;
  to: string;
}): Promise<{saved: number}>;
