import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ValueScope } from '../valueScope';
import type {
  CandidateKey,
  ChangeSetDb,
  ResolvedValues,
  SearchValueDb,
  ValueCandidateDb,
  ValueChangeDb,
  ValuesDatabase
} from './valuesDatabase';

export class PostgresValuesDatabase extends PostgresDatabaseBase implements ValuesDatabase {
  // The driver's JSON parameter type is narrower than the values stored here
  private json(value: unknown) {
    return this.sql.json(value as never);
  }

  async listCandidates(workspaceId: string, entityIds: string[]) {
    if (entityIds.length === 0) return [];
    return await this.sql<ValueCandidateDb[]>`
      SELECT * FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND entity_id IN ${this.sql(entityIds)}
    `.catch(normalizePostgresError);
  }

  async attributeHasValues(workspaceId: string, attributeId: string) {
    const rows = await this.sql`
      SELECT 1 FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND attribute_id = ${attributeId} LIMIT 1
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listEntityIdsWithValue(
    workspaceId: string,
    attributeId: string,
    { locale, catalog, channel }: ValueScope,
    value: unknown
  ) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT DISTINCT entity_id FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND attribute_id = ${attributeId}
        AND locale = ${locale} AND catalog = ${catalog} AND channel = ${channel}
        AND state = 'active' AND value = ${this.json(value)}
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async listAttributeEntityIds(workspaceId: string, attributeId: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT DISTINCT entity_id FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND attribute_id = ${attributeId}
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async listEntityIdsBySource(workspaceId: string, source: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT DISTINCT entity_id FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND source = ${source}
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async countBySource(workspaceId: string, sources: readonly string[]) {
    if (sources.length === 0) return new Map<string, number>();
    const rows = await this.sql<{ source: string; count: number }[]>`
      SELECT source, COUNT(*)::int AS count FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND state = 'active' AND source IN ${this.sql([...sources])}
      GROUP BY source
    `.catch(normalizePostgresError);
    return new Map(rows.map(({ source, count }) => [source, count]));
  }

  async getCandidate(key: CandidateKey) {
    const rows = await this.sql<ValueCandidateDb[]>`
      SELECT * FROM value_candidate
      WHERE workspace_id = ${key.workspace_id} AND entity_id = ${key.entity_id}
        AND attribute_id = ${key.attribute_id} AND locale = ${key.locale}
        AND catalog = ${key.catalog} AND channel = ${key.channel} AND source = ${key.source}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async upsertCandidate(candidate: ValueCandidateDb) {
    await this.sql`
      INSERT INTO value_candidate (workspace_id, entity_id, attribute_id, locale, catalog, channel,
        source, state, value, number, actor, token, job, raw_ref, source_locale, source_sequence,
        updated_at, reviewed_by, reviewed_at, reviewed_over)
      VALUES (${candidate.workspace_id}, ${candidate.entity_id}, ${candidate.attribute_id},
        ${candidate.locale}, ${candidate.catalog}, ${candidate.channel}, ${candidate.source},
        ${candidate.state},
        ${this.json(candidate.value)}, ${candidate.number}, ${candidate.actor}, ${candidate.token},
        ${candidate.job},
        ${candidate.raw_ref}, ${candidate.source_locale}, ${candidate.source_sequence},
        ${candidate.updated_at}, ${candidate.reviewed_by}, ${candidate.reviewed_at},
        ${candidate.reviewed_over === null ? null : this.json(candidate.reviewed_over)})
      ON CONFLICT (workspace_id, entity_id, attribute_id, locale, catalog, channel, source)
      DO UPDATE SET state = EXCLUDED.state, value = EXCLUDED.value, number = EXCLUDED.number,
        actor = EXCLUDED.actor, token = EXCLUDED.token, job = EXCLUDED.job, raw_ref = EXCLUDED.raw_ref,
        source_locale = EXCLUDED.source_locale, source_sequence = EXCLUDED.source_sequence,
        updated_at = EXCLUDED.updated_at, reviewed_by = EXCLUDED.reviewed_by,
        reviewed_at = EXCLUDED.reviewed_at, reviewed_over = EXCLUDED.reviewed_over
    `.catch(normalizePostgresError);
  }

  async deleteCandidate(key: CandidateKey) {
    const result = await this.sql`
      DELETE FROM value_candidate
      WHERE workspace_id = ${key.workspace_id} AND entity_id = ${key.entity_id}
        AND attribute_id = ${key.attribute_id} AND locale = ${key.locale}
        AND catalog = ${key.catalog} AND channel = ${key.channel} AND source = ${key.source}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async nextSequence(workspaceId: string) {
    const rows = await this.sql<{ last_sequence: number }[]>`
      INSERT INTO change_counter (workspace_id, last_sequence) VALUES (${workspaceId}, 1)
      ON CONFLICT (workspace_id) DO UPDATE SET last_sequence = change_counter.last_sequence + 1
      RETURNING last_sequence
    `.catch(normalizePostgresError);
    return rows[0]!.last_sequence;
  }

  async currentSequence(workspaceId: string) {
    const [row] = await this.sql<{ last_sequence: number }[]>`
      SELECT last_sequence FROM change_counter WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return row?.last_sequence ?? 0;
  }

  async createChangeSet(changeSet: ChangeSetDb) {
    await this.sql`INSERT INTO change_set ${this.sql(changeSet)}`.catch(normalizePostgresError);
  }

  async insertValueChanges(changes: ValueChangeDb[]) {
    for (const change of changes) {
      await this.sql`
        INSERT INTO value_change (change_set_id, ordinal, entity_id, attribute_id, locale, catalog,
          channel, source, old_state, new_state, old_value, new_value)
        VALUES (${change.change_set_id}, ${change.ordinal}, ${change.entity_id},
          ${change.attribute_id}, ${change.locale}, ${change.catalog}, ${change.channel},
          ${change.source},
          ${change.old_state}, ${change.new_state},
          ${change.old_value === null ? null : this.json(change.old_value)},
          ${change.new_value === null ? null : this.json(change.new_value)})
      `.catch(normalizePostgresError);
    }
  }

  async listChanges(workspaceId: string, after: number, upTo: number) {
    return await this.sql<(ValueChangeDb & { sequence: number })[]>`
      SELECT value_change.*, change_set.sequence FROM value_change
      JOIN change_set ON change_set.id = value_change.change_set_id
      WHERE change_set.workspace_id = ${workspaceId} AND change_set.sequence > ${after}
        AND change_set.sequence <= ${upTo}::bigint
      ORDER BY change_set.sequence, value_change.ordinal
    `.catch(normalizePostgresError);
  }

  async latestCandidateChangeSequence(key: CandidateKey) {
    const [row] = await this.sql<{ latest: number | null }[]>`
      SELECT MAX(s.sequence) AS latest FROM value_change v
      JOIN change_set s ON s.id = v.change_set_id
      WHERE s.workspace_id = ${key.workspace_id} AND v.entity_id = ${key.entity_id}
        AND v.attribute_id = ${key.attribute_id} AND v.locale = ${key.locale}
        AND v.catalog = ${key.catalog} AND v.channel = ${key.channel} AND v.source = ${key.source}
    `.catch(normalizePostgresError);
    return row?.latest ?? null;
  }

  async latestChangeSequence(
    workspaceId: string,
    entityIds: string[],
    attributeId: string,
    { locale, catalog, channel }: ValueScope
  ) {
    if (entityIds.length === 0) return 0;
    const rows = await this.sql<{ latest: number | null }[]>`
      SELECT MAX(change_set.sequence)::int AS latest FROM value_change
      JOIN change_set ON change_set.id = value_change.change_set_id
      WHERE change_set.workspace_id = ${workspaceId} AND value_change.attribute_id = ${attributeId}
        AND value_change.locale = ${locale} AND value_change.catalog IN (${catalog}, '')
        AND value_change.channel IN (${channel}, '')
        AND value_change.entity_id IN ${this.sql(entityIds)}
    `.catch(normalizePostgresError);
    return rows[0]?.latest ?? 0;
  }

  async listChangeSets(workspaceId: string) {
    return await this.sql<ChangeSetDb[]>`
      SELECT * FROM change_set WHERE workspace_id = ${workspaceId} ORDER BY sequence
    `.catch(normalizePostgresError);
  }

  async getResolved(workspaceId: string, entityId: string) {
    const rows = await this.sql<{ resolved: ResolvedValues }[]>`
      SELECT resolved FROM entity_resolved
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    return rows[0]?.resolved ?? null;
  }

  async setResolved(workspaceId: string, entityId: string, resolved: ResolvedValues) {
    await this.sql`
      INSERT INTO entity_resolved (workspace_id, entity_id, resolved)
      VALUES (${workspaceId}, ${entityId}, ${this.json(resolved)})
      ON CONFLICT (workspace_id, entity_id) DO UPDATE SET resolved = EXCLUDED.resolved
    `.catch(normalizePostgresError);
  }

  async refreshOutdatedTranslations(workspaceId: string, chain: readonly string[]) {
    const [entityId, rootId] = [chain[0]!, chain.at(-1)!];
    await this.sql`
      DELETE FROM outdated_translation
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    await this.sql`
      INSERT INTO outdated_translation
        (workspace_id, entity_id, root_id, attribute_id, locale, catalog, channel)
      SELECT DISTINCT v.workspace_id, v.entity_id, ${rootId}::text, v.attribute_id, v.locale,
        v.catalog, v.channel
      FROM value_candidate v
      LEFT JOIN channel ch ON ch.workspace_id = v.workspace_id AND ch.code = v.channel
      WHERE v.workspace_id = ${workspaceId} AND v.entity_id = ${entityId} AND v.state = 'active'
        AND v.source_locale IS NOT NULL AND v.source_sequence IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM entity he
      JOIN entity_type_hidden_attribute ha ON ha.workspace_id = he.workspace_id
        AND ha.entity_type_id = he.entity_type_id
      WHERE he.workspace_id = v.workspace_id AND he.id = v.entity_id
        AND ha.attribute_id = v.attribute_id)
         AND NOT EXISTS (SELECT 1 FROM entity he
      JOIN family_hidden_attribute fh ON fh.workspace_id = he.workspace_id
        AND fh.family_id = he.family_id
      WHERE he.workspace_id = v.workspace_id AND he.id = v.entity_id
        AND fh.attribute_id = v.attribute_id)
        AND EXISTS (SELECT 1 FROM value_change c
          JOIN change_set s ON s.id = c.change_set_id AND s.workspace_id = v.workspace_id
          WHERE c.entity_id IN ${this.sql([...chain])} AND c.attribute_id = v.attribute_id
            AND c.locale = v.source_locale
            AND c.catalog IN (COALESCE(ch.catalog_code, v.catalog), '')
            AND c.channel IN (v.channel, '')
            AND s.sequence > v.source_sequence)
    `.catch(normalizePostgresError);
  }

  async replaceSearchValues(
    workspaceId: string,
    entityId: string,
    rootId: string,
    values: readonly SearchValueDb[]
  ) {
    await this.sql`
      DELETE FROM search_value WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    // In slices, so that one statement stays below the limit on parameters
    for (let start = 0; start < values.length; start += 1000) {
      const rows = values.slice(start, start + 1000).map(value => ({
        workspace_id: workspaceId,
        entity_id: entityId,
        root_id: rootId,
        ...value
      }));
      await this.sql`INSERT INTO search_value ${this.sql(rows)}`.catch(normalizePostgresError);
    }
  }

  async listUnindexedRichText() {
    const rows = await this.sql<{ workspace_id: string; entity_id: string }[]>`
      SELECT DISTINCT s.workspace_id, s.entity_id FROM attribute a
      JOIN search_value s ON s.workspace_id = a.workspace_id AND s.attribute_id = a.id
      WHERE a.type = 'rich_text' AND s.text IS NULL
        AND (s.value_key IS NULL OR s.value_key <> '')
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async deleteAllResolved(workspaceId: string) {
    await this.sql`
      DELETE FROM entity_resolved WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
  }
}
