import type { GlossaryHit } from '@hyllahq/api-types/translationsContract';
import type { DatabaseAdapter } from '../../db/database';
import { matchTerms } from '../glossary/matchTerms';
import { type Access, authorize } from '@hyllahq/api-types/permissions';
import { type ValueReach, valueReachOf } from '../workspace/recordAccess';
import type { MemoryEntryDb } from './db/translationMemoryDatabase';
import { matchScore, MIN_MATCH_SCORE, normalizeText } from './score';

/** How many earlier translations are suggested for a value. */
export const MAX_MATCHES = 3;
/** How many entries of the memory are scored for a value. */
const MAX_CANDIDATES = 200;

export type MemoryHit = { score: number; entry: MemoryEntryDb };

export type AssistedValue = {
  entity_id: string;
  attribute_id: string;
  catalog: string;
  channel: string;
  source: string;
};

/**
 * Finds what helps translate values into a locale: the glossary terms of their sources and earlier
 * translations of similar texts. Only translations of values `access` can read are given; none
 * when it is null.
 */
export const createAssistant = async (
  db: DatabaseAdapter,
  workspace: string,
  { locale, sourceLocale }: { locale: string; sourceLocale: string },
  access: Access | null
) => {
  const terms = await db.glossary.listTerms(workspace, [locale, '']);
  // Without a restriction everything can be read, also what was translated on records now gone
  const unrestricted = access !== null && authorize(access, 'data.view');
  const attributes = new Set(
    (await db.attributes.listAttributes(workspace, true)).map(attribute => attribute.id)
  );
  const load = access === null ? null : await valueReachOf(db, access, workspace);
  const reaches = new Map<string, Promise<ValueReach | null>>();
  const reachOf = (entityId: string) => {
    let reach = reaches.get(entityId);
    if (reach === undefined) {
      reach = db.entities
        .getEntity(workspace, entityId)
        .then(entity => (entity === null ? null : load!(entityId)));
      reaches.set(entityId, reach);
    }
    return reach;
  };
  const canRead = async (entry: MemoryEntryDb) => {
    if (access === null) return false;
    if (unrestricted) return true;
    if (!attributes.has(entry.attribute_id)) return false;
    const reach = await reachOf(entry.entity_id);
    return (
      reach?.(entry.attribute_id, entry.locale) === true &&
      reach(entry.attribute_id, entry.source_locale)
    );
  };

  const glossary = (source: string): GlossaryHit[] =>
    matchTerms(source, terms).map(({ term, translation }) => ({ term, translation }));

  /** The best translations of similar sources, not counting the one of the value itself. */
  const memory = async (value: AssistedValue): Promise<MemoryHit[]> => {
    const text = normalizeText(value.source);
    if (access === null || text === '') return [];
    const candidates = await db.translationMemory.candidates({
      workspaceId: workspace,
      sourceLocale,
      locale,
      text,
      minLength: Math.floor((text.length * MIN_MATCH_SCORE) / 100),
      maxLength: Math.ceil((text.length * 100) / MIN_MATCH_SCORE),
      limit: MAX_CANDIDATES
    });
    const scored = candidates
      .filter(
        entry =>
          entry.entity_id !== value.entity_id ||
          entry.attribute_id !== value.attribute_id ||
          entry.catalog !== value.catalog ||
          entry.channel !== value.channel
      )
      .map(entry => ({ score: matchScore(value.source, entry.source_text), entry }))
      .filter(({ score }) => score >= MIN_MATCH_SCORE)
      .sort(
        (a, b) => b.score - a.score || b.entry.updated_at.getTime() - a.entry.updated_at.getTime()
      );
    const hits: MemoryHit[] = [];
    const targets = new Set<string>();
    for (const hit of scored) {
      if (targets.has(hit.entry.target_text) || !(await canRead(hit.entry))) continue;
      targets.add(hit.entry.target_text);
      hits.push(hit);
      if (hits.length === MAX_MATCHES) break;
    }
    return hits;
  };

  return { glossary, memory };
};
