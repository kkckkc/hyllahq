export type JobFileKind = 'import' | 'export';

export type JobFileDb = {
  id: string;
  workspace_id: string;
  /** Null for an uploaded file until a run takes it. */
  run_id: string | null;
  kind: JobFileKind;
  name: string;
  content_type: string;
  /** Bytes in all parts. */
  size: number;
  created_by: string | null;
  created_at: Date;
};

/**
 * Files uploaded for runs and written by them, stored in numbered parts from 1 so a run can append
 * one in the transaction that saves its checkpoint. No method opens a transaction.
 */
export type JobFilesDatabase = {
  createFile(file: JobFileDb): Promise<void>;
  getFile(workspaceId: string, id: string): Promise<JobFileDb | null>;
  /** The file of the kind a run holds, if any. */
  getRunFile(runId: string, kind: JobFileKind): Promise<JobFileDb | null>;
  /** Gives an unclaimed file to a run. False if it is gone or another run has it. */
  attachToRun(id: string, runId: string): Promise<boolean>;
  /** Adds a part and its bytes to the size of the file. */
  appendPart(fileId: string, seq: number, data: Uint8Array): Promise<void>;
  /** Null after the last part. */
  readPart(fileId: string, seq: number): Promise<Uint8Array | null>;
  /** Deletes files no run took that were created before the given time. */
  deleteUnclaimedBefore(before: Date): Promise<number>;
};
