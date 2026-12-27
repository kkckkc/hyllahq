import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ValueScope } from '../../values/valueScope';
import type {
  ChangeRequestDb,
  ChangeRequestFilter,
  ChangeRequestItemDb,
  ChangeRequestsDatabase,
  StoredStructure
} from './changeRequestsDatabase';

export class PostgresChangeRequestsDatabase
  extends PostgresDatabaseBase
  implements ChangeRequestsDatabase
{
  // sql.json(null) sends SQL NULL; the columns are NOT NULL and expect a JSON null
  private json(value: unknown) {
    return this.sql`${JSON.stringify(value ?? null)}::text::jsonb`;
  }

  private async insertItems(requestId: string, items: ChangeRequestItemDb[]) {
    for (const item of items) {
      await this.sql`
        INSERT INTO change_request_item (request_id, attribute_id, locale, catalog, channel,
          value, base_value, source, raw_ref, inputs_hash)
        VALUES (${requestId}, ${item.attribute_id}, ${item.locale}, ${item.catalog},
          ${item.channel},
          ${this.json(item.value)}, ${this.json(item.base_value)},
          ${item.source}, ${item.raw_ref}, ${item.inputs_hash})
      `.catch(normalizePostgresError);
    }
  }

  async insertRequest(request: ChangeRequestDb, items: ChangeRequestItemDb[]) {
    await this.sql`
      INSERT INTO change_request ${this.sql(request)}
    `.catch(normalizePostgresError);
    await this.insertItems(request.id, items);
  }

  async getStructure(requestId: string) {
    const [row] = await this.sql<
      { payload: StoredStructure }[]
    >`SELECT payload FROM change_request_structure WHERE request_id = ${requestId}`;
    return row?.payload ?? null;
  }

  async listStructured(requestIds: readonly string[]) {
    const rows = await this.sql<{ request_id: string }[]>`
      SELECT request_id FROM change_request_structure
      WHERE request_id = ANY(${[...requestIds]}::text[])
    `.catch(normalizePostgresError);
    return rows.map(row => row.request_id);
  }

  async setStructure(requestId: string, structure: StoredStructure | null) {
    await this.sql`DELETE FROM change_request_structure WHERE request_id = ${requestId}`;
    if (structure)
      await this
        .sql`INSERT INTO change_request_structure (request_id, payload) VALUES (${requestId}, ${this.json(structure)})`;
  }

  async countPending(
    workspace: string,
    entities: readonly string[],
    { catalog, channel }: Pick<ValueScope, 'catalog' | 'channel'>,
    locales: readonly string[]
  ) {
    const [row] = await this.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM change_request r
      WHERE r.workspace_id = ${workspace} AND r.status = 'pending' AND ((r.entity_id = ANY(${[...entities]}::text[])
        AND EXISTS (SELECT 1 FROM change_request_item i WHERE i.request_id = r.id
          AND i.catalog IN ('', ${catalog}) AND i.channel IN ('', ${channel}) AND i.locale = ANY(${[...locales]}::text[]))) OR EXISTS (SELECT 1 FROM change_request_structure s, jsonb_array_elements_text(s.payload->'entities') e(id) WHERE s.request_id = r.id AND e.id = ANY(${[...entities]}::text[])))
    `.catch(normalizePostgresError);
    return row!.count;
  }

  async getRequest(workspaceId: string, id: string) {
    const rows = await this.sql<ChangeRequestDb[]>`
      SELECT * FROM change_request WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listItems(requestId: string) {
    return [
      ...(await this.sql<ChangeRequestItemDb[]>`
        SELECT * FROM change_request_item WHERE request_id = ${requestId}
        ORDER BY attribute_id, locale, catalog, channel
      `.catch(normalizePostgresError))
    ];
  }

  async listItemsOf(requestIds: readonly string[]) {
    return [
      ...(await this.sql<ChangeRequestItemDb[]>`
        SELECT * FROM change_request_item WHERE request_id = ANY(${[...requestIds]}::text[])
        ORDER BY request_id, attribute_id, locale, catalog, channel
      `.catch(normalizePostgresError))
    ];
  }

  async listRequests(workspaceId: string, filter: ChangeRequestFilter) {
    const optional = (column: string, value: string | undefined) =>
      value === undefined ? this.sql`` : this.sql`AND ${this.sql(column)} = ${value}`;
    return [
      ...(await this.sql<ChangeRequestDb[]>`
        SELECT * FROM change_request
        WHERE workspace_id = ${workspaceId} AND (status <> 'draft' OR author = ${filter.viewer})
          ${optional('status', filter.status)}
          ${optional('entity_id', filter.entity_id)}
          ${optional('author', filter.author)}
          ${optional('job_run_id', filter.job_run_id)}
          ${optional('rule_code', filter.rule_code)}
          ${filter.without_run ? this.sql`AND job_run_id IS NULL AND rule_code IS NULL` : this.sql``}
        ORDER BY updated_at DESC, id
      `.catch(normalizePostgresError))
    ];
  }

  async listOpen(workspaceId: string, entityIds: readonly string[]) {
    const rows = await this.sql<ChangeRequestDb[]>`
      SELECT * FROM change_request
      WHERE workspace_id = ${workspaceId} AND status IN ('draft', 'pending')
        AND entity_id = ANY(${[...entityIds]}::text[])
      ORDER BY updated_at DESC, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async updateRequest(request: ChangeRequestDb, previousStatus: ChangeRequestDb['status']) {
    const result = await this.sql`
      UPDATE change_request SET title = ${request.title}, status = ${request.status},
        submitted_at = ${request.submitted_at}, decided_by = ${request.decided_by},
        decision_token = ${request.decision_token},
        decided_at = ${request.decided_at}, decision_comment = ${request.decision_comment},
        updated_at = ${request.updated_at}
      WHERE workspace_id = ${request.workspace_id} AND id = ${request.id}
        AND status = ${previousStatus}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async moveToEntity(workspaceId: string, from: string, to: string) {
    await this.sql`
      UPDATE change_request SET entity_id = ${to}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${from}
    `.catch(normalizePostgresError);
  }

  async replaceItems(requestId: string, items: ChangeRequestItemDb[]) {
    await this.sql`DELETE FROM change_request_item WHERE request_id = ${requestId}`.catch(
      normalizePostgresError
    );
    await this.insertItems(requestId, items);
  }
}
