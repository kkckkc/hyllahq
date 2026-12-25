import { scopeKey, type ValueScope } from '../values/valueScope';
import { createHash } from 'node:crypto';
import { dateOf } from '@hyllahq/api-types/assetRights';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { countWords, qualityScore } from '@hyllahq/api-types/quality';
import type { DatabaseAdapter } from '../../db/database';
import type { Misspelling, SpellChecker, SpellCheckResult } from '../../spellcheck/spellChecker';
import { countedAssets, loadChannelDelivery } from '../assets/channelAssetService';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import {
  chainOf,
  type CompletenessContext,
  isEmpty,
  loadCompletenessContext,
  scoreEntity
} from '../completeness/completenessService';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { attributeIdsOf } from '../entities/attributeSets';
import { assetEntriesOf, assetStatus, requiredAssets } from '../readiness/assetRequirements';
import { brokenRules } from '../validation/valueIssues';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { isOutdated } from '../values/valueService';
import type {
  CriterionResultDb,
  CriterionStatus,
  IgnoredWordDb,
  QualityCriterionDb,
  QualityScoreRow,
  SkippedTextDb,
  SpellingDb
} from './db/qualityDatabase';

/** What the entities of a workspace are judged by, loaded once so a batch does not repeat it. */
export type QualityContext = {
  completeness: CompletenessContext;
  criteria: QualityCriterionDb[];
  ignored: IgnoredWordDb[];
};

export const loadQualityContext = async (
  db: DatabaseAdapter,
  workspaceId: string
): Promise<QualityContext> => {
  const [completeness, criteria, ignored] = await Promise.all([
    loadCompletenessContext(db, workspaceId),
    db.quality.listCriteria(workspaceId),
    db.quality.listIgnoredWords(workspaceId)
  ]);
  return { completeness, criteria, ignored };
};

type Verdict = {
  status: CriterionStatus;
  fraction: number | null;
  attribute_ids: string[];
  skipped?: SkippedTextDb[];
};

const unjudged = (status: Exclude<CriterionStatus, 'evaluated'>): Verdict => ({
  status,
  fraction: null,
  attribute_ids: []
});

/** The share of the items that passed; not applicable when there are none. */
const share = (items: { attributeId: string; passed: boolean }[]): Verdict =>
  items.length === 0
    ? unjudged('not_applicable')
    : {
        status: 'evaluated',
        fraction: items.filter(item => item.passed).length / items.length,
        attribute_ids: [
          ...new Set(items.filter(item => !item.passed).map(item => item.attributeId))
        ]
      };

const proseOf = (attribute: AttributeDb, value: unknown) =>
  findAttributeType(attribute.type)?.prose?.(value, attribute.config) ?? null;

const address = (attributeId: string, scope: ValueScope) =>
  `${attributeId}\u0000${scopeKey(scope)}`;

/**
 * Scores one entity on the criteria of its type, for each channel and locale. Values count as they
 * do for completeness: its own and those of its variant parents, at the exact locale. Calls the
 * spell checker, so it must not run in a transaction. `unavailable` says that the checker could not
 * be reached, so that the entity is worth scoring again. A text the checker refuses for its size is
 * skipped, with the reason, and does not stop the other texts from being checked.
 */
export const evaluateEntity = async (
  db: DatabaseAdapter,
  checker: SpellChecker,
  workspaceId: string,
  entity: EntityDb,
  context: QualityContext,
  signal?: AbortSignal
): Promise<{ rows: QualityScoreRow[]; unavailable: Error | null }> => {
  const criteria = context.criteria.filter(c => c.entity_type_id === entity.entity_type_id);
  if (criteria.length === 0) return { rows: [], unavailable: null };

  const { attributes, channels, enabled } = context.completeness;
  const inSet = attributeIdsOf(context.completeness, entity.entity_type_id, entity.family_id)
    .map(id => attributes.get(id))
    .filter(attribute => attribute !== undefined);
  const chain = await chainOf(db, workspaceId, entity);
  // What counts at each address: the value of the entity, or else of its nearest ancestor
  const values = new Map<string, ValueCandidateDb>();
  const candidates = (await db.values.listCandidates(workspaceId, chain))
    .filter(candidate => candidate.state === 'active' && !isEmpty(candidate.value))
    .toSorted((a, b) => chain.indexOf(a.entity_id) - chain.indexOf(b.entity_id));
  for (const candidate of candidates) {
    const key = address(candidate.attribute_id, candidate);
    if (!values.has(key)) values.set(key, candidate);
  }
  const completeness = criteria.some(c => c.kind === 'completeness')
    ? await scoreEntity(db, workspaceId, entity, context.completeness)
    : [];

  let unavailable: Error | null = null;
  const checked = new Map<string, SpellCheckResult>();
  /** The answer for a text, from the cache when it has been checked before. */
  const spell = async (text: string, locale: string): Promise<SpellCheckResult | null> => {
    const textHash = createHash('sha256').update(text).digest('hex');
    const known = checked.get(`${locale}\u0000${textHash}`);
    if (known) return known;
    const key = { workspaceId, checker: checker.code, locale, textHash };
    const cached = await db.quality.getSpellResult(key);
    let result: SpellCheckResult;
    if (cached) result = { status: 'checked', issues: cached };
    else {
      // One failure is enough; the other texts would most likely fail too
      if (unavailable) return null;
      try {
        result = await checker.check(text, locale, signal);
      } catch (error) {
        unavailable = error as Error;
        return null;
      }
      if (result.status === 'checked') {
        await db.quality.saveSpellResult(key, result.issues, new Date());
      }
    }
    checked.set(`${locale}\u0000${textHash}`, result);
    return result;
  };

  const broken = new Map<ValueCandidateDb, boolean>();
  const isBroken = async (candidate: ValueCandidateDb, attribute: AttributeDb) => {
    let result = broken.get(candidate);
    if (result === undefined) {
      result = (await brokenRules(db, workspaceId, entity.id, attribute, candidate)).length > 0;
      broken.set(candidate, result);
    }
    return result;
  };

  const rows: QualityScoreRow[] = [];
  for (const channel of channels) {
    const judged = criteria.filter(c => c.channel === '' || c.channel === channel.code);
    if (judged.length === 0) continue;
    const locales = channel.locale_codes.filter(code => enabled.has(code)).toSorted();
    for (const locale of locales.length > 0 ? locales : ['']) {
      const valueAt = (attribute: AttributeDb) => {
        const at = attribute.localizable ? locale : '';
        const scopes: ValueScope[] = [
          { locale: at, catalog: '', channel: attribute.scopable ? channel.code : '' },
          {
            locale: at,
            catalog: attribute.scopable ? (channel.catalog_code ?? '') : '',
            channel: ''
          },
          { locale: at, catalog: '', channel: '' }
        ];
        for (const scope of scopes) {
          const value = values.get(address(attribute.id, scope));
          if (value) return value;
        }
        return undefined;
      };
      const present = inSet.flatMap(attribute => {
        const candidate = valueAt(attribute);
        return candidate ? [{ attribute, candidate }] : [];
      });
      const spelling = new Map<string, Map<string, Misspelling>>();

      const judge = async (criterion: QualityCriterionDb): Promise<Verdict> => {
        const config = criterion.config;
        switch (criterion.kind) {
          case 'completeness': {
            const row = completeness.find(r => r.channel === channel.code && r.locale === locale);
            if (!row || row.required === 0) return unjudged('not_applicable');
            return {
              status: 'evaluated',
              fraction: row.filled / row.required,
              // Missing images and asset rules are listed by completeness itself
              attribute_ids: row.missing.filter(id => attributes.has(id))
            };
          }
          case 'text_length': {
            const attribute = inSet.find(a => a.id === config['attribute_id']);
            if (!attribute) return unjudged('not_applicable');
            const value = valueAt(attribute)?.value;
            const text =
              value === undefined
                ? ''
                : (proseOf(attribute, value) ?? (typeof value === 'string' ? value : ''));
            const length = config['unit'] === 'words' ? countWords(text) : text.length;
            const min = (config['min'] as number | undefined) ?? 1;
            const max = (config['max'] as number | undefined) ?? Number.POSITIVE_INFINITY;
            return share([{ attributeId: attribute.id, passed: length >= min && length <= max }]);
          }
          case 'image_count': {
            const { entries } = await loadChannelDelivery(
              db,
              workspaceId,
              entity.id,
              channel.code,
              locale
            );
            const images = countedAssets(entries).filter(
              asset =>
                asset.kind === 'image' &&
                (config['role_code'] === undefined || asset.role === config['role_code'])
            );
            const passed = new Set(images.map(a => a.asset_id)).size >= (config['min'] as number);
            return { status: 'evaluated', fraction: passed ? 1 : 0, attribute_ids: [] };
          }
          case 'asset_requirements': {
            const required = requiredAssets(
              context.completeness.assetRequirements,
              entity,
              channel.code
            );
            if (required.length === 0) return unjudged('not_applicable');
            const { entries } = await loadChannelDelivery(
              db,
              workspaceId,
              entity.id,
              channel.code,
              locale
            );
            const assets = assetEntriesOf(entries);
            const today = dateOf(new Date());
            const met = required.filter(requirement => {
              const { status } = assetStatus(assets, requirement, today);
              return status === 'ok' || status === 'expiring';
            });
            return {
              status: 'evaluated',
              fraction: met.length / required.length,
              attribute_ids: []
            };
          }
          case 'spelling': {
            const wanted = config['attribute_ids'] as string[];
            const texts: { attributeId: string; passed: boolean }[] = [];
            const skipped: SkippedTextDb[] = [];
            for (const { attribute, candidate } of present) {
              // A value that is not localizable is in no known language
              if (!attribute.localizable) continue;
              if (wanted.length > 0 && !wanted.includes(attribute.id)) continue;
              const text = proseOf(attribute, candidate.value);
              if (text === null || text.trim() === '') continue;
              const result = await spell(text, locale);
              if (result === null) return unjudged('unavailable');
              if (result.status === 'unsupported') return unjudged('unsupported');
              if (result.status === 'too_long') {
                skipped.push({ attribute_id: attribute.id, reason: 'too_long' });
                continue;
              }
              const issues = result.issues.filter(
                issue =>
                  !context.ignored.some(
                    ignored =>
                      (ignored.locale === '' || ignored.locale === locale) &&
                      ignored.word.toLowerCase() === issue.word.toLowerCase()
                  )
              );
              if (issues.length > 0) {
                spelling.set(attribute.id, new Map(issues.map(issue => [issue.word, issue])));
              }
              texts.push({ attributeId: attribute.id, passed: issues.length === 0 });
            }
            return skipped.length > 0 ? { ...share(texts), skipped } : share(texts);
          }
          case 'rule_warnings': {
            const items: { attributeId: string; passed: boolean }[] = [];
            for (const { attribute, candidate } of present) {
              items.push({
                attributeId: attribute.id,
                passed: !(await isBroken(candidate, attribute))
              });
            }
            return share(items);
          }
          case 'translations_current': {
            const items: { attributeId: string; passed: boolean }[] = [];
            for (const { attribute, candidate } of present) {
              if (candidate.source_locale === null) continue;
              items.push({
                attributeId: attribute.id,
                passed: !(await isOutdated(db, workspaceId, chain, candidate))
              });
            }
            return share(items);
          }
        }
      };

      const results: CriterionResultDb[] = [];
      for (const criterion of judged) {
        results.push({
          criterion_id: criterion.id,
          kind: criterion.kind,
          weight: criterion.weight,
          ...(await judge(criterion))
        });
      }
      const words: SpellingDb[] = [...spelling].map(([attribute_id, issues]) => ({
        attribute_id,
        words: [...issues.values()]
      }));
      rows.push({
        channel: channel.code,
        locale,
        score: qualityScore(results),
        criteria: results,
        spelling: words
      });
    }
  }
  return { rows, unavailable };
};
