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

export type AnomalyScanDb = { scanned_at: Date | null; run_id: string | null };

export type AnomaliesDatabase = {
  /** Replaces every finding of the workspace; dismissals are kept. Run in a transaction. */
  replaceAll(workspaceId: string, anomalies: readonly AnomalyDb[]): Promise<void>;
  /**
   * The findings of records that are not archived, by entity type, attribute and entity.
   * `dismissed` tells those dismissed at their current value from the others.
   */
  list(workspaceId: string, filter: AnomalyFilter): Promise<ListedAnomalyDb[]>;
  /** Removes the findings about an attribute of an entity, as after its value changed. */
  deleteForValue(workspaceId: string, entityId: string, attributeId: string): Promise<void>;
  dismiss(dismissals: readonly AnomalyDismissalDb[]): Promise<void>;
  restore(workspaceId: string, ids: readonly string[]): Promise<void>;
  getScan(workspaceId: string): Promise<AnomalyScanDb | null>;
  setScanned(workspaceId: string, at: Date): Promise<void>;
  setScanRun(workspaceId: string, runId: string): Promise<void>;
};
