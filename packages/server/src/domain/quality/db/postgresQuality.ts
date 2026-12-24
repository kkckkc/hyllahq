import type { CatalogLocaleScope } from '@hyllahq/api-types/permissions';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

type CriterionRow = Omit<QualityCriterionDb, 'config'> & { config: string };

const toCriterion = (row: CriterionRow): QualityCriterionDb => ({
  ...row,
  config: JSON.parse(row.config) as Record<string, unknown>
});

export class PostgresQualityDatabase extends PostgresDatabaseBase implements QualityDatabase {
  async listCriteria(workspaceId: string, entityTypeId?: string) {
    const rows = await this.sql<CriterionRow[]>`
      SELECT * FROM quality_criterion WHERE workspace_id = ${workspaceId}
        ${entityTypeId === undefined ? this.sql`` : this.sql`AND entity_type_id = ${entityTypeId}`}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(toCriterion);
  }

  async getCriterion(workspaceId: string, id: string) {
    const [row] = await this.sql<CriterionRow[]>`
      SELECT * FROM quality_criterion WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return row ? toCriterion(row) : null;
  }

  async createCriterion(criterion: QualityCriterionDb) {
    await this.sql`
      INSERT INTO quality_criterion
        (id, workspace_id, entity_type_id, kind, channel, weight, config, created_at)
      VALUES (${criterion.id}, ${criterion.workspace_id}, ${criterion.entity_type_id},
        ${criterion.kind}, ${criterion.channel}, ${criterion.weight},
        ${JSON.stringify(criterion.config)}, ${criterion.created_at})
    `.catch(normalizePostgresError);
  }

  async updateCriterion(criterion: QualityCriterionDb) {
    await this.sql`
      UPDATE quality_criterion SET kind = ${criterion.kind}, channel = ${criterion.channel},
        weight = ${criterion.weight}, config = ${JSON.stringify(criterion.config)}
      WHERE workspace_id = ${criterion.workspace_id} AND id = ${criterion.id}
    `.catch(normalizePostgresError);
  }

  async deleteCriterion(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM quality_criterion WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async replaceScores(workspaceId: string, entityId: string, rows: QualityScoreRow[]) {
    await this.sql`
      DELETE FROM quality_score WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    for (const { channel, locale, score, criteria, spelling } of rows) {
      await this.sql`
        INSERT INTO quality_score (workspace_id, entity_id, channel, locale, score, results)
        VALUES (${workspaceId}, ${entityId}, ${channel}, ${locale}, ${score},
          ${JSON.stringify({ criteria, spelling })})
      `.catch(normalizePostgresError);
    }
  }

  async listScores(workspaceId: string, entityId: string) {
    const rows = await this.sql<
      { channel: string; locale: string; score: number | null; results: string }[]
    >`
      SELECT channel, locale, score, results FROM quality_score
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
      ORDER BY channel, locale
    `.catch(normalizePostgresError);
    return rows.map(({ results, ...row }) => ({
      ...row,
      ...(JSON.parse(results) as Pick<QualityScoreRow, 'criteria' | 'spelling'>)
    }));
  }

  async deleteScoresOfType(workspaceId: string, entityTypeId: string) {
    const ofType = this.sql`
      SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
    `;
    // The marks first: removing one waits for an evaluation that holds it, so that the scores it
    // saves are seen and removed below
    await this.sql`
      DELETE FROM quality_stale WHERE workspace_id = ${workspaceId} AND entity_id IN (${ofType})
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM quality_score WHERE workspace_id = ${workspaceId} AND entity_id IN (${ofType})
    `.catch(normalizePostgresError);
  }

  async overview(workspaceId: string, filter: QualityFilter) {
    const rows = await this.sql<QualityOverviewRow[]>`
      SELECT q.channel, q.locale, COUNT(*)::int AS entities,
             SUM(CASE WHEN q.score < 100 THEN 1 ELSE 0 END)::int AS below,
             SUM(q.score)::int AS total
      FROM quality_score q
      JOIN entity e ON e.workspace_id = q.workspace_id AND e.id = q.entity_id
      WHERE ${this.scored(workspaceId, filter)}
      GROUP BY q.channel, q.locale ORDER BY q.channel, q.locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async lowest(
    workspaceId: string,
    filter: QualityFilter & { channel: string; locale: string; limit: number }
  ) {
    const rows = await this.sql<LowestQualityRow[]>`
      SELECT q.entity_id, e.entity_type_id, q.score
      FROM quality_score q
      JOIN entity e ON e.workspace_id = q.workspace_id AND e.id = q.entity_id
      WHERE ${this.scored(workspaceId, filter)} AND q.channel = ${filter.channel}
        AND q.locale = ${filter.locale} AND q.score < 100
      ORDER BY q.score, q.entity_id LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  /** The scores of the non-archived entities that match the filter. */
  private scored(workspaceId: string, filter: QualityFilter) {
    return this.sql`q.workspace_id = ${workspaceId} AND e.status <> 'archived'
      AND q.score IS NOT NULL
      ${
        filter.entity_type_id === undefined
          ? this.sql``
          : this.sql`AND e.entity_type_id = ${filter.entity_type_id}`
      }
      ${
        filter.reach === undefined
          ? this.sql``
          : this.sql`AND (${filter.reach
              .map(scope => this.covered(workspaceId, scope))
              .reduce((all, one) => this.sql`${all} OR ${one}`, this.sql`FALSE`)})`
      }`;
  }

  /** Whether one entry of a filter's reach covers a score. */
  private covered(workspaceId: string, scope: CatalogLocaleScope) {
    return this.sql`(${
      scope.catalogs === undefined
        ? this.sql`TRUE`
        : this.sql`e.id IN (SELECT ce.entity_id FROM effective_catalog_entity ce
              WHERE ce.workspace_id = ${workspaceId}
                AND ce.catalog_code = ANY(${[...scope.catalogs]}))`
    } AND ${
      scope.locales === undefined
        ? this.sql`TRUE`
        : this.sql`(q.locale = '' OR q.locale = ANY(${[...scope.locales]}))`
    })`;
  }

  async markStale(workspaceId: string, selector: EntitySelector, token: string, now: Date) {
    await this.sql`
      INSERT INTO quality_stale (workspace_id, entity_id, token, attempts, next_attempt_at)
      SELECT e.workspace_id, e.id, ${token}, 0, ${now}::timestamptz FROM entity e
      WHERE e.workspace_id = ${workspaceId}
        ${
          selector.entityIds === undefined
            ? this.sql``
            : this.sql`AND e.id = ANY(${[...selector.entityIds]})`
        }
        ${
          selector.entityTypeId === undefined
            ? this.sql``
            : this.sql`AND e.entity_type_id = ${selector.entityTypeId}`
        }
        AND EXISTS (SELECT 1 FROM quality_criterion c
          WHERE c.workspace_id = e.workspace_id AND c.entity_type_id = e.entity_type_id)
      ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
        token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at
    `.catch(normalizePostgresError);
  }

  async isStale(workspaceId: string, entityId: string) {
    const rows = await this.sql`
      SELECT 1 FROM quality_stale WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const rows = await this.sql<StaleEntity[]>`
      UPDATE quality_stale SET next_attempt_at = ${leaseUntil}, claim = ${claim}
      WHERE (workspace_id, entity_id) IN (
        SELECT workspace_id, entity_id FROM quality_stale WHERE next_attempt_at <= ${now}
        ORDER BY next_attempt_at, entity_id LIMIT ${limit} FOR UPDATE SKIP LOCKED
      )
      RETURNING workspace_id, entity_id, token, claim, attempts
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async holdsStale(stale: StaleEntity) {
    const rows = await this.sql`
      SELECT 1 FROM quality_stale WHERE workspace_id = ${stale.workspace_id}
        AND entity_id = ${stale.entity_id} AND token = ${stale.token} AND claim = ${stale.claim}
      FOR UPDATE
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async clearStale(stale: StaleEntity) {
    await this.sql`
      DELETE FROM quality_stale WHERE workspace_id = ${stale.workspace_id}
        AND entity_id = ${stale.entity_id} AND token = ${stale.token} AND claim = ${stale.claim}
    `.catch(normalizePostgresError);
  }

  async retryStale(stale: StaleEntity, at: Date) {
    await this.sql`
      UPDATE quality_stale SET next_attempt_at = ${at}, attempts = ${stale.attempts}
      WHERE workspace_id = ${stale.workspace_id} AND entity_id = ${stale.entity_id}
        AND token = ${stale.token} AND claim = ${stale.claim}
    `.catch(normalizePostgresError);
  }

  async getSpellResult(key: SpellKey) {
    const [row] = await this.sql<{ issues: string }[]>`
      SELECT issues FROM spell_result WHERE workspace_id = ${key.workspaceId}
        AND checker = ${key.checker} AND locale = ${key.locale} AND text_hash = ${key.textHash}
    `.catch(normalizePostgresError);
    return row ? (JSON.parse(row.issues) as Misspelling[]) : null;
  }

  async saveSpellResult(key: SpellKey, issues: Misspelling[], now: Date) {
    await this.sql`
      INSERT INTO spell_result (workspace_id, checker, locale, text_hash, issues, created_at)
      VALUES (${key.workspaceId}, ${key.checker}, ${key.locale}, ${key.textHash},
        ${JSON.stringify(issues)}, ${now})
      ON CONFLICT (workspace_id, checker, locale, text_hash) DO UPDATE SET
        issues = excluded.issues, created_at = excluded.created_at
    `.catch(normalizePostgresError);
  }

  async deleteSpellResultsBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM spell_result WHERE created_at < ${before}
    `.catch(normalizePostgresError);
    return result.count;
  }

  async getSpellChecker(workspaceId: string) {
    const [row] = await this.sql<{ spell_checker: string | null }[]>`
      SELECT spell_checker FROM quality_setting WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return row?.spell_checker ?? null;
  }

  async saveSpellChecker(workspaceId: string, code: string | null) {
    await this.sql`
      INSERT INTO quality_setting (workspace_id, spell_checker) VALUES (${workspaceId}, ${code})
      ON CONFLICT (workspace_id) DO UPDATE SET spell_checker = excluded.spell_checker
    `.catch(normalizePostgresError);
  }

  async listIgnoredWords(workspaceId: string) {
    const rows = await this.sql<IgnoredWordDb[]>`
      SELECT * FROM quality_ignored_word WHERE workspace_id = ${workspaceId}
      ORDER BY lower(word), locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async addIgnoredWord(word: IgnoredWordDb) {
    await this.sql`
      INSERT INTO quality_ignored_word (id, workspace_id, locale, word, created_at)
      VALUES (${word.id}, ${word.workspace_id}, ${word.locale}, ${word.word}, ${word.created_at})
    `.catch(normalizePostgresError);
  }

  async deleteIgnoredWord(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM quality_ignored_word WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
