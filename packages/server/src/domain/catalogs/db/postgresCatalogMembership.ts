import type postgres from 'postgres';
import type { PostgresQueryClient } from '../../../db/postgresBase';

type Fragment = postgres.PendingQuery<postgres.Row[]>;

/** Every record in the catalogs, as `effective_catalog_entity` gives them, reading only those catalogs. */
const membersSql = (sql: PostgresQueryClient, workspaceId: string, codes: Fragment) => sql`
  WITH RECURSIVE
    inherited(catalog_code, id) AS (
      SELECT catalog_code, entity_id FROM catalog_entity
        WHERE workspace_id = ${workspaceId} AND catalog_code = ANY(${codes}) AND included
      -- A child with a setting of its own is either listed above or excluded
      UNION ALL SELECT i.catalog_code, c.id FROM inherited i
        JOIN entity c ON c.workspace_id = ${workspaceId} AND c.parent_id = i.id
          -- Leaves the roots out before joining
          AND c.parent_id IS NOT NULL
        WHERE NOT EXISTS (SELECT 1 FROM catalog_entity o WHERE o.workspace_id = ${workspaceId}
          AND o.entity_id = c.id AND o.catalog_code = i.catalog_code)),
    effective(id) AS (
      SELECT i.id FROM inherited i WHERE NOT EXISTS (
        SELECT 1 FROM entity c WHERE c.workspace_id = ${workspaceId} AND c.parent_id = i.id)
      UNION SELECT e.parent_id FROM effective m
        JOIN entity e ON e.workspace_id = ${workspaceId} AND e.id = m.id
        WHERE e.parent_id IS NOT NULL)
  SELECT id FROM effective`;

/**
 * The ids of every record in the catalogs, for a query that checks them in several places. Given as the
 * text of a PostgreSQL array, to pass back as it is: there can be as many as there are records.
 */
export const catalogMembers = async (
  sql: PostgresQueryClient,
  workspaceId: string,
  catalogs: readonly string[]
) => {
  const [row] = await sql<{ ids: string }[]>`
    SELECT ARRAY(${membersSql(sql, workspaceId, sql`${[...catalogs]}::text[]`)})::text AS ids`;
  return row!.ids;
};

/**
 * That `record` is among the ids a query gives, or a list of them. `IS TRUE` keeps this from becoming a
 * join, and the array hides how many there are, so that they are always looked up in a hash table.
 */
export const isAmong = (sql: PostgresQueryClient, record: Fragment, ids: Fragment) =>
  sql`(${record} IN (SELECT unnest(ARRAY(${ids})))) IS TRUE`;

/**
 * That `record` is in one of the catalogs: the same as finding it in `effective_catalog_entity`, worked
 * out once for the statement. PostgreSQL cannot tell how many rows the recursive view gives and plans
 * for one, so a query with a few conditions on it nests loops over all of them.
 */
export const memberOfCatalogs = (
  sql: PostgresQueryClient,
  workspaceId: string,
  record: Fragment,
  /** The codes, or a query of them. */
  catalogs: readonly string[] | Fragment,
  /** The only records asked about, when they are few. */
  among?: readonly string[]
) => {
  const codes = Array.isArray(catalogs) ? sql`${[...catalogs]}::text[]` : sql`ARRAY(${catalogs})`;
  return isAmong(
    sql,
    record,
    among === undefined
      ? membersSql(sql, workspaceId, codes)
      : sql`SELECT c.entity_id FROM (${catalogsOfRecords(sql, workspaceId, among)}) c
          WHERE c.catalog_code = ANY(${codes})`
  );
};

/**
 * The catalogs each of these records is in, as rows of `entity_id` and `catalog_code`, reading only
 * the trees of those records. A record is in a catalog when the nearest setting at or above one of
 * the leaves below it includes it. `OFFSET 0` keeps each step an index lookup; PostgreSQL would
 * otherwise read all records to find the tree of one.
 */
export const catalogsOfRecords = (
  sql: PostgresQueryClient,
  workspaceId: string,
  ids: readonly string[]
) => sql`
  WITH RECURSIVE
    below(entity_id, id) AS (
      SELECT id, id FROM entity WHERE workspace_id = ${workspaceId} AND id = ANY(${[...ids]}::text[])
      UNION SELECT b.entity_id, c.id FROM below b CROSS JOIN LATERAL (
        SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND parent_id = b.id OFFSET 0) c),
    leaf(id) AS (
      SELECT DISTINCT b.id FROM below b LEFT JOIN LATERAL (
        SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND parent_id = b.id LIMIT 1) c
        ON TRUE WHERE c.id IS NULL),
    above(leaf_id, id, distance) AS (
      SELECT id, id, 0 FROM leaf
      UNION ALL SELECT a.leaf_id, e.parent_id, a.distance + 1 FROM above a CROSS JOIN LATERAL (
        SELECT parent_id FROM entity WHERE workspace_id = ${workspaceId} AND id = a.id
          AND parent_id IS NOT NULL OFFSET 0) e),
    nearest AS (
      SELECT DISTINCT ON (a.leaf_id, o.catalog_code) a.leaf_id, o.catalog_code, o.included
      FROM above a CROSS JOIN LATERAL (
        SELECT catalog_code, included FROM catalog_entity
          WHERE workspace_id = ${workspaceId} AND entity_id = a.id OFFSET 0) o
      ORDER BY a.leaf_id, o.catalog_code, a.distance)
  SELECT DISTINCT b.entity_id, n.catalog_code FROM below b
    JOIN nearest n ON n.leaf_id = b.id WHERE n.included`;
