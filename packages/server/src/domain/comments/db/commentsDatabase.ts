/** The value a thread was started about. */
export type ThreadValueDb = { value: unknown; source: string; entity_id: string };

export type CommentThreadDb = {
  id: string;
  workspace_id: string;
  entity_id: string;
  /** Null for a thread on the record itself. */
  attribute_id: string | null;
  /** `''` for a value that is not scoped by it, and for the record. */
  locale: string;
  catalog: string;
  channel: string;
  created_by: string | null;
  /** What the value was when the thread was started; null when there was none or it is unknown. */
  value_snapshot: ThreadValueDb | null;
  /** The sequence of the workspace's changes when the thread was started. */
  value_version: number | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

export type CommentDb = {
  id: string;
  thread_id: string;
  author: string | null;
  body: string;
  /** The ids of the users mentioned in the body. */
  mentions: string[];
  created_at: Date;
};

export type CommentsDatabase = {
  insertThread(thread: CommentThreadDb): Promise<void>;
  /** Saves who resolved the thread, if anyone, and when it last changed. */
  updateThread(thread: CommentThreadDb): Promise<void>;
  getThread(workspaceId: string, id: string): Promise<CommentThreadDb | null>;
  /** The threads of a record, oldest first. */
  listThreads(workspaceId: string, entityId: string): Promise<CommentThreadDb[]>;
  /** The threads of the records, oldest first. */
  listThreadsForEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<CommentThreadDb[]>;
  insertComment(comment: CommentDb): Promise<void>;
  /** The comments of the threads, oldest first. */
  listComments(threadIds: readonly string[]): Promise<CommentDb[]>;
  /** Moves the threads of a record to another, as when they are merged. */
  moveThreads(workspaceId: string, fromEntityId: string, toEntityId: string): Promise<void>;
};
