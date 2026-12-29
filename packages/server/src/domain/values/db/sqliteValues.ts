import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const parse = (json: unknown) => (typeof json === 'string' ? JSON.parse(json) : null);
const stringify = (value: unknown) => (value === null ? null : JSON.stringify(value));

const mapCandidate = (row: Record<string, unknown>): ValueCandidateDb => ({
  ...(row as ValueCandidateDb),
  value: parse(row['value']),
  updated_at: new Date(row['updated_at'] as string),
  reviewed_at: row['reviewed_at'] === null ? null : new Date(row['reviewed_at'] as string),
  reviewed_over: parse(row['reviewed_over'])
});

const mapChangeSet = (row: Record<string, unknown>): ChangeSetDb => ({
  ...(row as ChangeSetDb),
  created_at: new Date(row['created_at'] as string)
});

const mapChange = (row: Record<string, unknown>) =>
  ({
    ...row,
    old_value: parse(row['old_value']),
    new_value: parse(row['new_value'])
  }) as ValueChangeDb & { sequence: number };

const keyParams = (key: CandidateKey) => [
  key.workspace_id,
  key.entity_id,
  key.attribute_id,
  key.locale,
  key.catalog,
  key.channel,
  key.source
];

const KEY_WHERE = `workspace_id = ? AND entity_id = ? AND attribute_id = ? AND locale = ?
  AND catalog = ? AND channel = ? AND source = ?`;

export class SqliteValuesDatabase extends SqliteDatabaseBase implements ValuesDatabase {
  async listCandidates(workspaceId: string, entityIds: string[]) {
    if (entityIds.length === 0) return [];
    const marks = entityIds.map(() => '?').join(', ');
    return this.all(
      `SELECT * FROM value_candidate WHERE workspace_id = ? AND entity_id IN (${marks})`,
      [workspaceId, ...entityIds],
      mapCandidate
    );
  }

  async attributeHasValues(workspaceId: string, attributeId: string) {
    return (
      this.get(
        'SELECT 1 AS present FROM value_candidate WHERE workspace_id = ? AND attribute_id = ? LIMIT 1',
        [workspaceId, attributeId]
      ) !== null
    );
  }

  async listEntityIdsWithValue(
    workspaceId: string,
    attributeId: string,
    { locale, catalog, channel }: ValueScope,
    value: unknown
  ) {
    return this.all(
      `SELECT DISTINCT entity_id FROM value_candidate
       WHERE workspace_id = ? AND attribute_id = ? AND locale = ?
         AND catalog = ? AND channel = ? AND state = 'active' AND value = ?`,
      [workspaceId, attributeId, locale, catalog, channel, JSON.stringify(value)],
      row => row['entity_id'] as string
    );
  }

  async listAttributeEntityIds(workspaceId: string, attributeId: string) {
    return this.all(
      'SELECT DISTINCT entity_id FROM value_candidate WHERE workspace_id = ? AND attribute_id = ?',
      [workspaceId, attributeId],
      row => row['entity_id'] as string
    );
  }

  async listEntityIdsBySource(workspaceId: string, source: string) {
    return this.all(
      'SELECT DISTINCT entity_id FROM value_candidate WHERE workspace_id = ? AND source = ?',
      [workspaceId, source],
      row => row['entity_id'] as string
    );
  }

  async countBySource(workspaceId: string, sources: readonly string[]) {
    const rows = this.all(
      `SELECT source, COUNT(*) AS count FROM value_candidate
       WHERE workspace_id = ? AND state = 'active' AND source IN (SELECT value FROM json_each(?))
       GROUP BY source`,
      [workspaceId, JSON.stringify(sources)],
      row => [row['source'] as string, row['count'] as number] as const
    );
    return new Map(rows);
  }

  async getCandidate(key: CandidateKey) {
    return this.get(
      `SELECT * FROM value_candidate WHERE ${KEY_WHERE}`,
      keyParams(key),
      mapCandidate
    );
  }

  async upsertCandidate(candidate: ValueCandidateDb) {
    this.run(
      `INSERT INTO value_candidate (workspace_id, entity_id, attribute_id, locale, catalog, channel,
         source, state, value, number, actor, token, job, raw_ref, source_locale, source_sequence,
         updated_at, reviewed_by, reviewed_at, reviewed_over)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, attribute_id, locale, catalog, channel, source)
       DO UPDATE SET state = excluded.state, value = excluded.value, number = excluded.number,
         actor = excluded.actor, token = excluded.token, job = excluded.job, raw_ref = excluded.raw_ref,
         source_locale = excluded.source_locale, source_sequence = excluded.source_sequence,
         updated_at = excluded.updated_at, reviewed_by = excluded.reviewed_by,
         reviewed_at = excluded.reviewed_at, reviewed_over = excluded.reviewed_over`,
      [
        ...keyParams(candidate),
        candidate.state,
        JSON.stringify(candidate.value),
        candidate.number,
        candidate.actor,
        candidate.token,
        candidate.job,
        candidate.raw_ref,
        candidate.source_locale,
        candidate.source_sequence,
        candidate.updated_at.toISOString(),
        candidate.reviewed_by,
        candidate.reviewed_at?.toISOString() ?? null,
        stringify(candidate.reviewed_over)
      ]
    );
  }

  async deleteCandidate(key: CandidateKey) {
    return this.run(`DELETE FROM value_candidate WHERE ${KEY_WHERE}`, keyParams(key)).changes === 1;
  }

  async nextSequence(workspaceId: string) {
    const row = this.get<{ last_sequence: number }>(
      `INSERT INTO change_counter (workspace_id, last_sequence) VALUES (?, 1)
       ON CONFLICT (workspace_id) DO UPDATE SET last_sequence = last_sequence + 1
       RETURNING last_sequence`,
      [workspaceId]
    );
    return row!.last_sequence;
  }

  async currentSequence(workspaceId: string) {
    return (
      this.get<{ last_sequence: number }>(
        'SELECT last_sequence FROM change_counter WHERE workspace_id = ?',
        [workspaceId]
      )?.last_sequence ?? 0
    );
  }

  async createChangeSet(changeSet: ChangeSetDb) {
    this.run(
      `INSERT INTO change_set (id, workspace_id, sequence, actor, token, job, source, message,
         created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        changeSet.id,
        changeSet.workspace_id,
        changeSet.sequence,
        changeSet.actor,
        changeSet.token,
        changeSet.job,
        changeSet.source,
        changeSet.message,
        changeSet.created_at.toISOString()
      ]
    );
  }

  async insertValueChanges(changes: ValueChangeDb[]) {
    for (const change of changes) {
      this.run(
        `INSERT INTO value_change (change_set_id, ordinal, entity_id, attribute_id, locale, catalog,
           channel, source, old_state, new_state, old_value, new_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          change.change_set_id,
          change.ordinal,
          change.entity_id,
          change.attribute_id,
          change.locale,
          change.catalog,
          change.channel,
          change.source,
          change.old_state,
          change.new_state,
          stringify(change.old_value),
          stringify(change.new_value)
        ]
      );
    }
  }

  async listChanges(workspaceId: string, after: number, upTo: number) {
    return this.all(
      `SELECT value_change.*, change_set.sequence FROM value_change
       JOIN change_set ON change_set.id = value_change.change_set_id
       WHERE change_set.workspace_id = ? AND change_set.sequence > ? AND change_set.sequence <= ?
       ORDER BY change_set.sequence, value_change.ordinal`,
      [workspaceId, after, upTo],
      mapChange
    );
  }

  async latestCandidateChangeSequence(key: CandidateKey) {
    const row = this.get<{ latest: number | null }>(
      `SELECT MAX(s.sequence) AS latest FROM value_change v
       CROSS JOIN change_set s ON s.id = v.change_set_id
       WHERE s.workspace_id = ? AND v.entity_id = ? AND v.attribute_id = ?
         AND v.locale = ? AND v.catalog = ? AND v.channel = ? AND v.source = ?`,
      keyParams(key)
    );
    return row?.latest ?? null;
  }

  async latestChangeSequence(
    workspaceId: string,
    entityIds: string[],
    attributeId: string,
    { locale, catalog, channel }: ValueScope
  ) {
    if (entityIds.length === 0) return 0;
    const marks = entityIds.map(() => '?').join(', ');
    // CROSS JOIN finds the changes of the records first; SQLite would otherwise read every change
    const row = this.get<{ latest: number | null }>(
      `SELECT MAX(change_set.sequence) AS latest FROM value_change
       CROSS JOIN change_set ON change_set.id = value_change.change_set_id
       WHERE change_set.workspace_id = ? AND value_change.attribute_id = ?
         AND value_change.locale = ? AND value_change.catalog IN (?, '')
         AND value_change.channel IN (?, '')
         AND value_change.entity_id IN (${marks})`,
      [workspaceId, attributeId, locale, catalog, channel, ...entityIds]
    );
    return row?.latest ?? 0;
  }

  async listChangeSets(workspaceId: string) {
    return this.all(
      'SELECT * FROM change_set WHERE workspace_id = ? ORDER BY sequence',
      [workspaceId],
      mapChangeSet
    );
  }

  async getResolved(workspaceId: string, entityId: string) {
    const row = this.get<{ resolved: string }>(
      'SELECT resolved FROM entity_resolved WHERE workspace_id = ? AND entity_id = ?',
      [workspaceId, entityId]
    );
    return row ? (JSON.parse(row.resolved) as ResolvedValues) : null;
  }

  async setResolved(workspaceId: string, entityId: string, resolved: ResolvedValues) {
    this.run(
      `INSERT INTO entity_resolved (workspace_id, entity_id, resolved) VALUES (?, ?, ?)
       ON CONFLICT (workspace_id, entity_id) DO UPDATE SET resolved = excluded.resolved`,
      [workspaceId, entityId, JSON.stringify(resolved)]
    );
  }

  async refreshOutdatedTranslations(workspaceId: string, chain: readonly string[]) {
    const [entityId, rootId] = [chain[0]!, chain.at(-1)!];
    this.run('DELETE FROM outdated_translation WHERE workspace_id = ? AND entity_id = ?', [
      workspaceId,
      entityId
    ]);
    this.run(
      `INSERT INTO outdated_translation
         (workspace_id, entity_id, root_id, attribute_id, locale, catalog, channel)
       SELECT DISTINCT v.workspace_id, v.entity_id, ?, v.attribute_id, v.locale, v.catalog, v.channel
       FROM value_candidate v
       LEFT JOIN channel ch ON ch.workspace_id = v.workspace_id AND ch.code = v.channel
       WHERE v.workspace_id = ? AND v.entity_id = ? AND v.state = 'active'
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
         AND EXISTS (SELECT 1 FROM value_change c CROSS JOIN change_set s
           WHERE c.entity_id IN (SELECT value FROM json_each(?))
             AND c.attribute_id = v.attribute_id AND c.locale = v.source_locale
             AND c.catalog IN (COALESCE(ch.catalog_code, v.catalog), '')
             AND c.channel IN (v.channel, '') AND s.id = c.change_set_id
             AND s.workspace_id = v.workspace_id AND s.sequence > v.source_sequence)`,
      [rootId, workspaceId, entityId, JSON.stringify(chain)]
    );
  }

  async replaceSearchValues(
    workspaceId: string,
    entityId: string,
    rootId: string,
    values: readonly SearchValueDb[]
  ) {
    this.run('DELETE FROM search_value WHERE workspace_id = ? AND entity_id = ?', [
      workspaceId,
      entityId
    ]);
    for (const value of values) {
      this.run(
        `INSERT INTO search_value (workspace_id, entity_id, root_id, attribute_id, locale, catalog,
           channel, value_key, text, number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          entityId,
          rootId,
          value.attribute_id,
          value.locale,
          value.catalog,
          value.channel,
          value.value_key,
          value.text,
          value.number
        ]
      );
    }
  }

  async listUnindexedRichText() {
    return this.all(
      `SELECT DISTINCT s.workspace_id, s.entity_id FROM attribute a
      JOIN search_value s ON s.workspace_id = a.workspace_id AND s.attribute_id = a.id
      WHERE a.type = 'rich_text' AND s.text IS NULL
        AND (s.value_key IS NULL OR s.value_key <> '')`,
      [],
      row => row as { workspace_id: string; entity_id: string }
    );
  }

  async deleteAllResolved(workspaceId: string) {
    this.run('DELETE FROM entity_resolved WHERE workspace_id = ?', [workspaceId]);
  }
}
