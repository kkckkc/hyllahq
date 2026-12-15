import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  TranslationCounts,
  TranslationQueueFilter,
  TranslationScope,
  TranslationsDatabase,
  TranslationWorkRow
} from './translationsDatabase';

export class PostgresTranslationsDatabase
  extends PostgresDatabaseBase
  implements TranslationsDatabase
{
  /** The values a scope covers with where each stands, as the common table `work`. */
  private work(workspaceId: string, { locale, sourceLocale, ...scope }: TranslationScope) {
    const sql = this.sql;
    return sql`WITH src AS (
        SELECT v.entity_id, v.attribute_id, v.channel FROM value_candidate v
        WHERE v.workspace_id = ${workspaceId} AND v.locale = ${sourceLocale} AND v.state = 'active'
        UNION
        SELECT o.entity_id, o.attribute_id, o.channel FROM outdated_translation o
        WHERE o.workspace_id = ${workspaceId} AND o.locale = ${locale}
      ),
      work AS (
        SELECT s.entity_id, e.entity_type_id, s.attribute_id, s.channel,
          CASE
            WHEN EXISTS (SELECT 1 FROM outdated_translation o
              WHERE o.workspace_id = ${workspaceId} AND o.entity_id = s.entity_id
                AND o.attribute_id = s.attribute_id AND o.locale = ${locale}
                AND o.channel = s.channel)
              THEN 'outdated'
            WHEN EXISTS (SELECT 1 FROM value_candidate t
              WHERE t.workspace_id = ${workspaceId} AND t.entity_id = s.entity_id
                AND t.attribute_id = s.attribute_id AND t.locale = ${locale}
                AND t.channel = s.channel AND t.state = 'active')
              THEN 'done'
            ELSE 'missing'
          END AS status,
          (SELECT r.id FROM change_request r
            JOIN change_request_item ci ON ci.request_id = r.id
            WHERE r.workspace_id = ${workspaceId} AND r.entity_id = s.entity_id
              AND r.status = 'pending' AND ci.attribute_id = s.attribute_id
              AND ci.locale = ${locale} AND ci.channel = s.channel
            ORDER BY r.created_at DESC, r.id LIMIT 1) AS change_request_id
        FROM src s
        JOIN entity e ON e.workspace_id = ${workspaceId} AND e.id = s.entity_id
        JOIN attribute a ON a.workspace_id = ${workspaceId} AND a.id = s.attribute_id
        WHERE e.status <> 'archived' AND NOT a.archived AND a.localizable
          AND a.type IN ('text', 'rich_text')
          ${scope.entityTypeId === undefined ? sql`` : sql`AND e.entity_type_id = ${scope.entityTypeId}`}
          ${
            scope.inCatalogs === undefined
              ? sql``
              : // The records of the catalogs and their variants, worked out once rather than per record
                sql`AND e.id IN (WITH RECURSIVE d(id) AS (
              SELECT ce.entity_id FROM catalog_entity ce
                WHERE ce.workspace_id = ${workspaceId}
                  AND ce.catalog_code = ANY(${[...scope.inCatalogs]}::text[])
              UNION SELECT c.id FROM d JOIN entity c ON c.parent_id = d.id
                WHERE c.workspace_id = ${workspaceId}) SELECT id FROM d)`
          }
          ${
            scope.attributeIds === undefined
              ? sql``
              : sql`AND s.attribute_id = ANY(${[...scope.attributeIds]}::text[])`
          }
      )`;
  }

  async listQueue(workspaceId: string, filter: TranslationQueueFilter) {
    const sql = this.sql;
    const rows = await sql<TranslationWorkRow[]>`
      ${this.work(workspaceId, filter)}
      SELECT * FROM work
      WHERE status = ANY(${[...filter.statuses]}::text[])
        AND change_request_id IS ${filter.inReview ? sql`NOT NULL` : sql`NULL`}
        ${
          filter.after === undefined
            ? sql``
            : sql`AND (entity_id, attribute_id, channel) >
                (${filter.after.entity_id}::text, ${filter.after.attribute_id}::text,
                 ${filter.after.channel}::text)`
        }
      ORDER BY entity_id, attribute_id, channel LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async counts(workspaceId: string, scope: TranslationScope) {
    const rows = await this.sql<TranslationCounts[]>`
      ${this.work(workspaceId, scope)}
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'missing' AND change_request_id IS NULL)::int AS missing,
        COUNT(*) FILTER (WHERE status = 'outdated' AND change_request_id IS NULL)::int
          AS outdated,
        COUNT(*) FILTER (WHERE status <> 'done' AND change_request_id IS NOT NULL)::int
          AS in_review
      FROM work
    `.catch(normalizePostgresError);
    return rows[0]!;
  }

  async sourceAt(
    workspaceId: string,
    chain: readonly string[],
    attributeId: string,
    locale: string,
    channel: string,
    sequence: number
  ) {
    const rows = await this.sql<{ new_value: unknown }[]>`
      SELECT c.new_value FROM value_change c
      JOIN change_set s ON s.id = c.change_set_id
      WHERE s.workspace_id = ${workspaceId} AND c.entity_id = ANY(${[...chain]}::text[])
        AND c.attribute_id = ${attributeId} AND c.locale = ${locale}
        AND c.channel IN (${channel}, '') AND s.sequence <= ${sequence}
      ORDER BY s.sequence DESC, c.ordinal DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : { value: rows[0].new_value };
  }
}
