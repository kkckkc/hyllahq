import type { Database } from 'better-sqlite3';

/**
 * That a record is in one of the catalogs: the same as finding it in `effective_catalog_entity`, but
 * read from the tree of that one record. SQLite cannot narrow the view to a record, so a condition on
 * the view for each row works out every catalog again for each of them.
 *
 * A record is in a catalog when the nearest setting at or above one of the leaves below it includes
 * it. `workspace` and `record` are columns of the surrounding query. `catalogs` is what gives the
 * codes, as a table with a `value` column, and holds the only parameter, if there is one.
 */
export const inCatalogsSql = (
  workspace: string,
  record: string,
  catalogs: string = 'json_each(?)'
) => `EXISTS (
  WITH RECURSIVE cm_below(id) AS (
    SELECT ${record}
    UNION ALL SELECT cm_child.id FROM cm_below CROSS JOIN entity cm_child
      WHERE cm_child.workspace_id = ${workspace} AND cm_child.parent_id = cm_below.id)
  SELECT 1 FROM ${catalogs} cm_catalog CROSS JOIN cm_below cm_leaf
  WHERE NOT EXISTS (SELECT 1 FROM entity cm_child
      WHERE cm_child.workspace_id = ${workspace} AND cm_child.parent_id = cm_leaf.id)
    AND (WITH RECURSIVE cm_above(id, distance) AS (
        SELECT cm_leaf.id, 0
        UNION ALL SELECT cm_entity.parent_id, distance + 1 FROM cm_above CROSS JOIN entity cm_entity
          WHERE cm_entity.workspace_id = ${workspace} AND cm_entity.id = cm_above.id
            AND cm_entity.parent_id IS NOT NULL)
      SELECT cm_set.included FROM cm_above CROSS JOIN catalog_entity cm_set
      WHERE cm_set.workspace_id = ${workspace} AND cm_set.entity_id = cm_above.id
        AND cm_set.catalog_code = cm_catalog.value
      ORDER BY distance LIMIT 1))`;

/** Every record in the catalogs, as `effective_catalog_entity` gives them, reading only those catalogs. */
const MEMBERS = `WITH RECURSIVE
  inherited(catalog_code, id) AS (
    SELECT catalog_code, entity_id FROM catalog_entity
      WHERE workspace_id = ? AND catalog_code IN (SELECT value FROM json_each(?)) AND included
    -- A child with a setting of its own is either listed above or excluded
    UNION ALL SELECT i.catalog_code, c.id FROM inherited i CROSS JOIN entity c
      WHERE c.workspace_id = ? AND c.parent_id = i.id
        AND NOT EXISTS (SELECT 1 FROM catalog_entity o WHERE o.workspace_id = c.workspace_id
          AND o.entity_id = c.id AND o.catalog_code = i.catalog_code)),
  effective(id) AS (
    SELECT i.id FROM inherited i
      WHERE NOT EXISTS (SELECT 1 FROM entity c WHERE c.workspace_id = ? AND c.parent_id = i.id)
    UNION SELECT e.parent_id FROM effective m CROSS JOIN entity e
      WHERE e.workspace_id = ? AND e.id = m.id AND e.parent_id IS NOT NULL)
  SELECT json_group_array(id) FROM effective`;

type MemberCache = { version: string; members: Map<string, string> };

const caches = new WeakMap<Database, MemberCache>();

/** Sets kept for one state of the database; each can hold every record id. */
const MAX_CACHED = 8;

/**
 * The ids of every record in the catalogs, as a JSON array to test rows against with
 * `IN (SELECT value FROM json_each(?))`. For conditions that go through many records, where working
 * the set out once is much cheaper than `inCatalogsSql` for each.
 *
 * Kept until anything is written, by this connection or another. Not kept inside a transaction:
 * rolling it back would undo the writes without a sign of it.
 */
export const catalogMembers = (
  db: Database,
  workspaceId: string,
  catalogs: readonly string[]
): string => {
  const codes = JSON.stringify([...new Set(catalogs)].sort());
  const read = () =>
    db
      .prepare(MEMBERS)
      .pluck()
      .get(workspaceId, codes, workspaceId, workspaceId, workspaceId) as string;
  if (db.inTransaction) return read();

  // data_version changes with the writes of other connections, total_changes() with our own
  const version = `${db.pragma('data_version', { simple: true })}:${db.prepare('SELECT total_changes()').pluck().get()}`;
  let cache = caches.get(db);
  if (cache?.version !== version) {
    cache = { version, members: new Map() };
    caches.set(db, cache);
  }
  const key = JSON.stringify([workspaceId, codes]);
  const known = cache.members.get(key);
  if (known !== undefined) return known;
  const members = read();
  if (cache.members.size >= MAX_CACHED) cache.members.clear();
  cache.members.set(key, members);
  return members;
};
