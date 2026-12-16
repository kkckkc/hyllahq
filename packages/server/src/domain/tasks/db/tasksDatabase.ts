import type { TaskAssignee } from '@hyllahq/api-types/tasksContract';

export type TaskDb = {
  id: string;
  workspace_id: string;
  title: string;
  instructions: string;
  creator_id: string | null;
  assignee_kind: TaskAssignee['kind'];
  assignee_id: string;
  cancelled_at: Date | null;
  updated_at: Date;
};

export type TaskProductDb = {
  task_id: string;
  entity_id: string;
  done_at: Date | null;
  done_by: string | null;
};

export type TaskListScope =
  | { view: 'all' }
  | { view: 'created'; userId: string }
  | { view: 'assigned'; userId: string; roleIds: readonly string[] };

export type TasksDatabase = {
  /** Insert the task and its product rows in a transaction. */
  insert(task: TaskDb, entityIds: readonly string[]): Promise<void>;
  /** A locked read is used inside a transaction before changing any part of the task. */
  getTask(workspace: string, id: string, lock?: boolean): Promise<TaskDb | null>;
  list(workspace: string, scope: TaskListScope): Promise<TaskDb[]>;
  listProducts(workspace: string, taskIds: readonly string[]): Promise<TaskProductDb[]>;
  update(task: TaskDb): Promise<void>;
  setDone(workspace: string, product: TaskProductDb): Promise<boolean>;
};
