import type postgres from 'postgres';
import type { PostgresQueryClient } from '../../../db/postgresBase';
import { isAmong } from '../../catalogs/db/postgresCatalogMembership';

type Fragment = postgres.PendingQuery<postgres.Row[]>;

/**
 * That the conditions of a channel keep `record` from being sent: its product is of a type with
 * conditions and not among those that meet them. Worked out once for the statement, and there is
 * nothing to work out for a channel without conditions. `channel` is its code, or a query of it.
 */
export const isLeftOut = (
  sql: PostgresQueryClient,
  workspaceId: string,
  channel: string | Fragment,
  record: Fragment
) =>
  isAmong(
    sql,
    record,
    sql`
      WITH RECURSIVE left_out(id) AS (
        SELECT r.id FROM channel h
          CROSS JOIN LATERAL jsonb_array_elements(h.criteria) AS t(criterion)
          JOIN entity r ON r.workspace_id = h.workspace_id
            AND r.entity_type_id = t.criterion ->> 'entity_type_id' AND r.parent_id IS NULL
          WHERE h.workspace_id = ${workspaceId}
            AND h.code = ${typeof channel === 'string' ? sql`${channel}` : sql`(${channel})`}
            AND h.criteria IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM channel_product p WHERE p.workspace_id = h.workspace_id
              AND p.channel_code = h.code AND p.entity_id = r.id)
        UNION ALL SELECT c.id FROM left_out l
          JOIN entity c ON c.workspace_id = ${workspaceId} AND c.parent_id = l.id
            AND c.parent_id IS NOT NULL)
      SELECT id FROM left_out`
  );
