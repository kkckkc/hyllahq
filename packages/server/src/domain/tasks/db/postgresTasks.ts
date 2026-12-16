import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { TaskDb, TaskListScope, TaskProductDb, TasksDatabase } from './tasksDatabase';

export class PostgresTasksDatabase extends PostgresDatabaseBase implements TasksDatabase {
  async insert(task: TaskDb, entityIds: readonly string[]) {
    await this.sql`INSERT INTO enrichment_task ${this.sql(task)}`.catch(normalizePostgresError);
    const products = entityIds.map(entity_id => ({
      workspace_id: task.workspace_id,
      task_id: task.id,
      entity_id
    }));
    if (products.length > 0) {
      await this.sql`INSERT INTO enrichment_task_product ${this.sql(products)}`.catch(
        normalizePostgresError
      );
    }
  }

  async getTask(workspace: string, id: string, lock = false) {
    const rows = await this.sql<TaskDb[]>`
      SELECT * FROM enrichment_task WHERE workspace_id = ${workspace} AND id = ${id}
      ${lock ? this.sql`FOR UPDATE` : this.sql``}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async list(workspace: string, scope: TaskListScope) {
    const scoped =
      scope.view === 'created'
        ? this.sql`AND creator_id = ${scope.userId}`
        : scope.view === 'assigned'
          ? this.sql`AND ((assignee_kind = 'user' AND assignee_id = ${scope.userId}) OR
                       (assignee_kind = 'role' AND assignee_id = ANY (${[...scope.roleIds]}::text[])))`
          : this.sql``;
    return [
      ...(await this.sql<TaskDb[]>`
      SELECT * FROM enrichment_task WHERE workspace_id = ${workspace} ${scoped}
      ORDER BY updated_at DESC, id DESC
    `.catch(normalizePostgresError))
    ];
  }

  async listProducts(workspace: string, taskIds: readonly string[]) {
    return [
      ...(await this.sql<TaskProductDb[]>`
      SELECT task_id, entity_id, done_at, done_by FROM enrichment_task_product
      WHERE workspace_id = ${workspace} AND task_id = ANY (${[...taskIds]}::text[])
      ORDER BY entity_id
    `.catch(normalizePostgresError))
    ];
  }

  async update(task: TaskDb) {
    await this.sql`
      UPDATE enrichment_task SET assignee_kind = ${task.assignee_kind}, assignee_id = ${task.assignee_id},
        cancelled_at = ${task.cancelled_at}, updated_at = ${task.updated_at}
      WHERE workspace_id = ${task.workspace_id} AND id = ${task.id}
    `.catch(normalizePostgresError);
  }

  async setDone(workspace: string, product: TaskProductDb) {
    const result = await this.sql`
      UPDATE enrichment_task_product SET done_at = ${product.done_at}, done_by = ${product.done_by}
      WHERE workspace_id = ${workspace} AND task_id = ${product.task_id} AND entity_id = ${product.entity_id}
    `.catch(normalizePostgresError);
    return result.count > 0;
  }
}
