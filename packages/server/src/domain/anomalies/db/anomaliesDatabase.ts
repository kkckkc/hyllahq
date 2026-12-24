import type { AnomalyDetail, AnomalyKind } from '@hyllahq/api-types/anomaliesContract';

/** One suspicious value. */
export type AnomalyDb = {
  /** The same from one scan to the next for the same value address and kind of finding. */
  id: string;
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  /** '' when the value has none */
  locale: string;
  /** '' when the value has none */
  catalog: string;
  channel: string;
  kind: AnomalyKind;
  /** The currency of the price that is suspicious; '' for other values */
  currency: string;
  value: unknown;
  /** Of the stored value, which a dismissal holds for */
  value_hash: string;
  detail: AnomalyDetail;
  /** The attribute whose value it contradicts, for a finding of the AI check */
  related_attribute_id: string | null;
  detected_at: Date;
};

export type ListedAnomalyDb = AnomalyDb & { entity_type_id: string };

export type AnomalyFilter = {
  dismissed: boolean;
  kind?: AnomalyKind;
  entity_type_id?: string;
  attribute_id?: string;
  ids?: readonly string[];
};

export type AnomalyDismissalDb = {
  workspace_id: string;
  anomaly_id: string;
  value_hash: string;
  entity_id: string;
  attribute_id: string;
  dismissed_by: string | null;
  dismissed_at: Date;
};

export type AnomalyScanDb = {
  scanned_at: Date | null;
  run_id: string | null;
  ai_waiting: number | null;
};

/** What the AI check has seen of a record. */
export type AnomalyAiCheckDb = { entity_id: string; content_hash: string };

export type AnomaliesDatabase = {
  /**
   * Replaces every statistical finding of the workspace; those of the AI check and dismissals are
   * kept. Run in a transaction.
   */
  replaceAll(workspaceId: string, anomalies: readonly AnomalyDb[]): Promise<void>;
  /**
   * The findings of records that are not archived, by entity type, attribute and entity.
   * `dismissed` tells those dismissed at their current value from the others.
   */
  list(workspaceId: string, filter: AnomalyFilter): Promise<ListedAnomalyDb[]>;
  /**
   * Removes the findings about an attribute of an entity, as after its value changed, and those of
   * the AI check that it contradicts. A record that loses one is checked again.
   */
  deleteForValue(workspaceId: string, entityId: string, attributeId: string): Promise<void>;
  dismiss(dismissals: readonly AnomalyDismissalDb[]): Promise<void>;
  restore(workspaceId: string, ids: readonly string[]): Promise<void>;
  getScan(workspaceId: string): Promise<AnomalyScanDb | null>;
  setScanned(workspaceId: string, at: Date): Promise<void>;
  setScanRun(workspaceId: string, runId: string): Promise<void>;
  /** The records the AI check has seen, with what they held then. */
  listAiChecks(workspaceId: string): Promise<AnomalyAiCheckDb[]>;
  /** Replaces the AI findings of the records checked. Run in a transaction. */
  saveAiChecks(
    workspaceId: string,
    checks: readonly AnomalyAiCheckDb[],
    findings: readonly AnomalyDb[],
    at: Date
  ): Promise<void>;
  /** Removes the AI findings of the records, which are then checked again. */
  forgetAiChecks(workspaceId: string, entityIds: readonly string[]): Promise<void>;
  /** Records the last AI check left for the next one. */
  setAiWaiting(workspaceId: string, waiting: number): Promise<void>;
};
