import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { TaskDb, TaskListScope, TaskProductDb, TasksDatabase } from './tasksDatabase';

const date = (value: unknown) => (value === null ? null : new Date(value as string));

const taskRow = (row: Record<string, unknown>): TaskDb => ({
  ...(row as unknown as TaskDb),
  cancelled_at: date(row['cancelled_at']),
  updated_at: new Date(row['updated_at'] as string)
});

const productRow = (row: Record<string, unknown>): TaskProductDb => ({
  ...(row as unknown as TaskProductDb),
  done_at: date(row['done_at'])
});

export class SqliteTasksDatabase extends SqliteDatabaseBase implements TasksDatabase {
  async insert(task: TaskDb, entityIds: readonly string[]) {
    this.run(
      `INSERT INTO enrichment_task
         (id, workspace_id, title, instructions, creator_id, assignee_kind, assignee_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.id,
        task.workspace_id,
        task.title,
        task.instructions,
        task.creator_id,
        task.assignee_kind,
        task.assignee_id,
        task.updated_at.toISOString()
      ]
    );
    for (const id of entityIds) {
      this.run(
        'INSERT INTO enrichment_task_product (workspace_id, task_id, entity_id) VALUES (?, ?, ?)',
        [task.workspace_id, task.id, id]
      );
    }
  }

  async getTask(workspace: string, id: string) {
    return this.get(
      'SELECT * FROM enrichment_task WHERE workspace_id = ? AND id = ?',
      [workspace, id],
      taskRow
    );
  }

  async list(workspace: string, scope: TaskListScope) {
    const scopeCondition =
      scope.view === 'created'
        ? 'AND creator_id = ?'
        : scope.view === 'assigned'
          ? `AND ((assignee_kind = 'user' AND assignee_id = ?) OR
                  (assignee_kind = 'role' AND assignee_id IN (SELECT value FROM json_each(?))))`
          : '';
    const params =
      scope.view === 'all'
        ? []
        : scope.view === 'created'
          ? [scope.userId]
          : [scope.userId, JSON.stringify(scope.roleIds)];
    return this.all(
      `SELECT * FROM enrichment_task WHERE workspace_id = ? ${scopeCondition}
       ORDER BY updated_at DESC, id DESC`,
      [workspace, ...params],
      taskRow
    );
  }

  async listProducts(workspace: string, taskIds: readonly string[]) {
    return this.all(
      `SELECT task_id, entity_id, done_at, done_by FROM enrichment_task_product
       WHERE workspace_id = ? AND task_id IN (SELECT value FROM json_each(?)) ORDER BY entity_id`,
      [workspace, JSON.stringify(taskIds)],
      productRow
    );
  }

  async update(task: TaskDb) {
    this.run(
      `UPDATE enrichment_task SET assignee_kind = ?, assignee_id = ?, cancelled_at = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        task.assignee_kind,
        task.assignee_id,
        task.cancelled_at?.toISOString() ?? null,
        task.updated_at.toISOString(),
        task.workspace_id,
        task.id
      ]
    );
  }

  async setDone(workspace: string, product: TaskProductDb) {
    return (
      this.run(
        `UPDATE enrichment_task_product SET done_at = ?, done_by = ?
       WHERE workspace_id = ? AND task_id = ? AND entity_id = ?`,
        [
          product.done_at?.toISOString() ?? null,
          product.done_by,
          workspace,
          product.task_id,
          product.entity_id
        ]
      ).changes > 0
    );
  }
}
