import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { Misspelling } from '../../../spellcheck/spellChecker';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import type {
  EntitySelector,
  IgnoredWordDb,
  LowestQualityRow,
  QualityCriterionDb,
  QualityDatabase,
  QualityFilter,
  QualityOverviewRow,
  QualityScoreRow,
  SpellKey
} from './qualityDatabase';

const toCriterion = (row: Record<string, unknown>): QualityCriterionDb => ({
  ...(row as Omit<QualityCriterionDb, 'config' | 'created_at'>),
  config: JSON.parse(row['config'] as string) as Record<string, unknown>,
  created_at: new Date(row['created_at'] as string)
});

export class SqliteQualityDatabase extends SqliteDatabaseBase implements QualityDatabase {
  async listCriteria(workspaceId: string, entityTypeId?: string) {
    return this.all(
      `SELECT * FROM quality_criterion WHERE workspace_id = ?
       ${entityTypeId === undefined ? '' : 'AND entity_type_id = ?'} ORDER BY created_at, id`,
      entityTypeId === undefined ? [workspaceId] : [workspaceId, entityTypeId],
      toCriterion
    );
  }

  async getCriterion(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM quality_criterion WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      toCriterion
    );
  }

  async createCriterion(criterion: QualityCriterionDb) {
    this.run(
      `INSERT INTO quality_criterion
         (id, workspace_id, entity_type_id, kind, channel, weight, config, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        criterion.id,
        criterion.workspace_id,
        criterion.entity_type_id,
        criterion.kind,
        criterion.channel,
        criterion.weight,
        JSON.stringify(criterion.config),
        criterion.created_at.toISOString()
      ]
    );
  }

  async updateCriterion(criterion: QualityCriterionDb) {
    this.run(
      `UPDATE quality_criterion SET kind = ?, channel = ?, weight = ?, config = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        criterion.kind,
        criterion.channel,
        criterion.weight,
        JSON.stringify(criterion.config),
        criterion.workspace_id,
        criterion.id
      ]
    );
  }

  async deleteCriterion(workspaceId: string, id: string) {
    this.run('DELETE FROM quality_criterion WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
  }

  async replaceScores(workspaceId: string, entityId: string, rows: QualityScoreRow[]) {
    this.run('DELETE FROM quality_score WHERE workspace_id = ? AND entity_id = ?', [
      workspaceId,
      entityId
    ]);
    for (const { channel, locale, score, criteria, spelling } of rows) {
      this.run(
        `INSERT INTO quality_score (workspace_id, entity_id, channel, locale, score, results)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [workspaceId, entityId, channel, locale, score, JSON.stringify({ criteria, spelling })]
      );
    }
  }

  async listScores(workspaceId: string, entityId: string) {
    return this.all<QualityScoreRow>(
      `SELECT channel, locale, score, results FROM quality_score
       WHERE workspace_id = ? AND entity_id = ? ORDER BY channel, locale`,
      [workspaceId, entityId],
      row => ({
        channel: row['channel'] as string,
        locale: row['locale'] as string,
        score: row['score'] as number | null,
        ...(JSON.parse(row['results'] as string) as Pick<QualityScoreRow, 'criteria' | 'spelling'>)
      })
    );
  }

  async deleteScoresOfType(workspaceId: string, entityTypeId: string) {
    // The marks first, as in PostgreSQL, where removing one waits for an evaluation that holds it
    for (const table of ['quality_stale', 'quality_score']) {
      this.run(
        `DELETE FROM ${table} WHERE workspace_id = ? AND entity_id IN
           (SELECT id FROM entity WHERE workspace_id = ? AND entity_type_id = ?)`,
        [workspaceId, workspaceId, entityTypeId]
      );
    }
  }

  async overview(workspaceId: string, filter: QualityFilter) {
    const { where, params } = this.scored(workspaceId, filter);
    return this.all<QualityOverviewRow>(
      `SELECT q.channel, q.locale, COUNT(*) AS entities,
              SUM(CASE WHEN q.score < 100 THEN 1 ELSE 0 END) AS below, SUM(q.score) AS total
       FROM quality_score q
       JOIN entity e ON e.workspace_id = q.workspace_id AND e.id = q.entity_id
       WHERE ${where}
       GROUP BY q.channel, q.locale ORDER BY q.channel, q.locale`,
      params,
      row => row as QualityOverviewRow
    );
  }

  async lowest(
    workspaceId: string,
    filter: QualityFilter & { channel: string; locale: string; limit: number }
  ) {
    const { where, params } = this.scored(workspaceId, filter);
    return this.all<LowestQualityRow>(
      `SELECT q.entity_id, e.entity_type_id, q.score
       FROM quality_score q
       JOIN entity e ON e.workspace_id = q.workspace_id AND e.id = q.entity_id
       WHERE ${where} AND q.channel = ? AND q.locale = ? AND q.score < 100
       ORDER BY q.score, q.entity_id LIMIT ?`,
      [...params, filter.channel, filter.locale, filter.limit],
      row => row as LowestQualityRow
    );
  }

  /** The scores of the non-archived entities that match the filter. */
  private scored(workspaceId: string, filter: QualityFilter) {
    const conditions = ['q.workspace_id = ?', "e.status <> 'archived'", 'q.score IS NOT NULL'];
    const params: unknown[] = [workspaceId];
    if (filter.entity_type_id !== undefined) {
      conditions.push('e.entity_type_id = ?');
      params.push(filter.entity_type_id);
    }
    if (filter.reach !== undefined) {
      const covered = filter.reach.map(scope => {
        const parts: string[] = [];
        if (scope.catalogs !== undefined) {
          parts.push(`e.id IN (SELECT ce.entity_id FROM effective_catalog_entity ce
              WHERE ce.workspace_id = ? AND ce.catalog_code IN (SELECT value FROM json_each(?))
    )`);
          params.push(workspaceId, JSON.stringify(scope.catalogs));
        }
        if (scope.locales !== undefined) {
          parts.push("(q.locale = '' OR q.locale IN (SELECT value FROM json_each(?)))");
          params.push(JSON.stringify(scope.locales));
        }
        return parts.length === 0 ? '1 = 1' : `(${parts.join(' AND ')})`;
      });
      conditions.push(covered.length === 0 ? '1 = 0' : `(${covered.join(' OR ')})`);
    }
    return { where: conditions.join(' AND '), params };
  }

  async markStale(workspaceId: string, selector: EntitySelector, token: string, now: Date) {
    const conditions: string[] = [];
    const params: unknown[] = [token, now.toISOString(), workspaceId];
    if (selector.entityIds !== undefined) {
      conditions.push('AND e.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(selector.entityIds));
    }
    if (selector.entityTypeId !== undefined) {
      conditions.push('AND e.entity_type_id = ?');
      params.push(selector.entityTypeId);
    }
    this.run(
      `INSERT INTO quality_stale (workspace_id, entity_id, token, attempts, next_attempt_at)
       SELECT e.workspace_id, e.id, ?, 0, ? FROM entity e
       WHERE e.workspace_id = ? ${conditions.join(' ')}
         AND EXISTS (SELECT 1 FROM quality_criterion c
           WHERE c.workspace_id = e.workspace_id AND c.entity_type_id = e.entity_type_id)
       ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
         token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at`,
      params
    );
  }

  async isStale(workspaceId: string, entityId: string) {
    return (
      this.get('SELECT 1 FROM quality_stale WHERE workspace_id = ? AND entity_id = ?', [
        workspaceId,
        entityId
      ]) !== null
    );
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const due = this.all<Omit<StaleEntity, 'claim'>>(
      `SELECT workspace_id, entity_id, token, attempts FROM quality_stale
       WHERE next_attempt_at <= ? ORDER BY next_attempt_at, entity_id LIMIT ?`,
      [now.toISOString(), limit],
      row => row as Omit<StaleEntity, 'claim'>
    );
    for (const stale of due) {
      this.run(
        `UPDATE quality_stale SET next_attempt_at = ?, claim = ?
         WHERE workspace_id = ? AND entity_id = ?`,
        [leaseUntil.toISOString(), claim, stale.workspace_id, stale.entity_id]
      );
    }
    return due.map(stale => ({ ...stale, claim }));
  }

  async holdsStale(stale: StaleEntity) {
    return (
      this.get(
        `SELECT 1 FROM quality_stale
         WHERE workspace_id = ? AND entity_id = ? AND token = ? AND claim = ?`,
        [stale.workspace_id, stale.entity_id, stale.token, stale.claim]
      ) !== null
    );
  }

  async clearStale(stale: StaleEntity) {
    this.run(
      `DELETE FROM quality_stale
       WHERE workspace_id = ? AND entity_id = ? AND token = ? AND claim = ?`,
      [stale.workspace_id, stale.entity_id, stale.token, stale.claim]
    );
  }

  async retryStale(stale: StaleEntity, at: Date) {
    this.run(
      `UPDATE quality_stale SET next_attempt_at = ?, attempts = ?
       WHERE workspace_id = ? AND entity_id = ? AND token = ? AND claim = ?`,
      [
        at.toISOString(),
        stale.attempts,
        stale.workspace_id,
        stale.entity_id,
        stale.token,
        stale.claim
      ]
    );
  }

  async getSpellResult(key: SpellKey) {
    return this.get(
      `SELECT issues FROM spell_result
       WHERE workspace_id = ? AND checker = ? AND locale = ? AND text_hash = ?`,
      [key.workspaceId, key.checker, key.locale, key.textHash],
      row => JSON.parse(row['issues'] as string) as Misspelling[]
    );
  }

  async saveSpellResult(key: SpellKey, issues: Misspelling[], now: Date) {
    this.run(
      `INSERT INTO spell_result (workspace_id, checker, locale, text_hash, issues, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, checker, locale, text_hash) DO UPDATE SET
         issues = excluded.issues, created_at = excluded.created_at`,
      [
        key.workspaceId,
        key.checker,
        key.locale,
        key.textHash,
        JSON.stringify(issues),
        now.toISOString()
      ]
    );
  }

  async deleteSpellResultsBefore(before: Date) {
    return this.run('DELETE FROM spell_result WHERE created_at < ?', [before.toISOString()])
      .changes;
  }

  async getSpellChecker(workspaceId: string) {
    return (
      this.get(
        'SELECT spell_checker FROM quality_setting WHERE workspace_id = ?',
        [workspaceId],
        row => row['spell_checker'] as string | null
      ) ?? null
    );
  }

  async saveSpellChecker(workspaceId: string, code: string | null) {
    this.run(
      `INSERT INTO quality_setting (workspace_id, spell_checker) VALUES (?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET spell_checker = excluded.spell_checker`,
      [workspaceId, code]
    );
  }

  async listIgnoredWords(workspaceId: string) {
    return this.all<IgnoredWordDb>(
      'SELECT * FROM quality_ignored_word WHERE workspace_id = ? ORDER BY lower(word), locale',
      [workspaceId],
      row => ({
        ...(row as Omit<IgnoredWordDb, 'created_at'>),
        created_at: new Date(row['created_at'] as string)
      })
    );
  }

  async addIgnoredWord(word: IgnoredWordDb) {
    this.run(
      `INSERT INTO quality_ignored_word (id, workspace_id, locale, word, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [word.id, word.workspace_id, word.locale, word.word, word.created_at.toISOString()]
    );
  }

  async deleteIgnoredWord(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM quality_ignored_word WHERE workspace_id = ? AND id = ?', [
        workspaceId,
        id
      ]).changes === 1
    );
  }
}
