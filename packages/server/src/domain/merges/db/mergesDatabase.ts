/** A record that was merged away, and the record that holds what it held now. */
export type MergeDb = {
  workspace_id: string;
  merged_id: string;
  into_id: string;
  /** What the merged record was called when it was merged. */
  label: string;
  /** The change set of the merge. */
  sequence: number;
  merged_by: string | null;
  merged_at: Date;
};

export type MergeDetailsDb = MergeDb & { merged_by_name: string | null };

export type MergesDatabase = {
  getMerge(workspaceId: string, mergedId: string): Promise<MergeDetailsDb | null>;
  /** Every record that leads to this one, oldest merge first. */
  listMergedInto(workspaceId: string, intoId: string): Promise<MergeDb[]>;
  /**
   * Stores the merge and points what led to the merged record at the survivor, so that a lookup is
   * always one step. Call it while the merged record still exists, in the merging transaction.
   */
  recordMerge(merge: MergeDb): Promise<void>;
};
