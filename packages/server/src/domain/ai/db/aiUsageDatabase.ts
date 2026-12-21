export type AiUsageDb = {
  id: string;
  workspace_id: string;
  /** Code of the provider, `sandbox.` and the code of the installation */
  provider: string;
  operation: string;
  model: string;
  /** Null when the provider did not report them */
  input_tokens: number | null;
  output_tokens: number | null;
  /** Millionths of the currency */
  cost_micros: number | null;
  currency: string | null;
  created_at: Date;
};

export type AiUsageTotals = {
  provider: string;
  operation: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  /** Null when no call reported a cost; one row per currency otherwise */
  cost_micros: number | null;
  currency: string | null;
};

export type AiUsageDatabase = {
  insertUsage(usage: AiUsageDb): Promise<void>;
  /** Calls since a time, per provider, operation and currency */
  usageTotals(workspaceId: string, since: Date): Promise<AiUsageTotals[]>;
};
