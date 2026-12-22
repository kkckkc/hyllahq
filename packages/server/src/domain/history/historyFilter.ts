import {
  isAiSource,
  isRuleSource,
  isTranslationSource,
  isUpstreamSource
} from '@hyllahq/api-types/attributeOwnership';
import type { HistoryFilter, HistorySource } from '@hyllahq/api-types/historyContract';
import type { EntityChangeDb, HistoryVersionDb, LoggedChangeDb } from './db/historyDatabase';
import { parseValueTargetKey } from './historyService';

type Change = Pick<EntityChangeDb, 'kind' | 'target_key' | 'new_value'>;
type Origin = Pick<HistoryVersionDb, 'actor' | 'token' | 'source'>;

const isMachineSource = (source: string) => isAiSource(source) || isTranslationSource(source);

const stateOf = (value: unknown) =>
  typeof value === 'object' && value !== null && 'state' in value ? value.state : undefined;

/**
 * Where a change came from; null for the system itself. A rule writes in the version of the change
 * that set it off, so for a value its own source is looked at too, unless someone else set the
 * value aside.
 */
export const sourceOf = (change: Change, version: Origin): HistorySource | null => {
  const own = change.kind === 'value' ? parseValueTargetKey(change.target_key).source : '';
  const state = stateOf(change.new_value);
  if (isRuleSource(version.source) || (isRuleSource(own) && state !== 'rejected')) return 'rule';
  if (isMachineSource(version.source) || (isMachineSource(own) && state === 'active')) return 'ai';
  if (version.token !== null || isUpstreamSource(version.source)) return 'import';
  return version.actor === null ? null : 'person';
};

/** What the field text of a filter is compared with, besides the kinds the caller names. */
const fieldNames = (
  { kind, target_key: key }: Pick<Change, 'kind' | 'target_key'>,
  attributeLabel: (id: string) => string | undefined
): string[] => {
  switch (kind) {
    case 'value':
    case 'conflict': {
      const { attributeId } = parseValueTargetKey(key);
      return [attributeId, attributeLabel(attributeId) ?? ''];
    }
    case 'field':
      return [key, key.replace(/_id$/, '').replaceAll('_', ' ')];
    case 'catalog':
      return [key];
    case 'identifier':
      return [key.split('|')[0] ?? ''];
    default:
      return [];
  }
};

export type ChangeMatcher = (change: Change, version: Origin) => boolean;

/** Whether a change is within the filter; null when the filter leaves nothing out. */
export const createMatcher = (
  filter: HistoryFilter,
  attributeLabel: (id: string) => string | undefined
): ChangeMatcher | null => {
  const text = filter.field?.trim().toLowerCase() ?? '';
  if (filter.source === undefined && text === '') return null;
  const kinds = new Set(filter.field_kinds?.split(',') ?? []);
  const isField = (change: Change) =>
    text === '' ||
    kinds.has(change.kind === 'field' ? `field:${change.target_key}` : change.kind) ||
    fieldNames(change, attributeLabel).some(name => name.toLowerCase().includes(text));
  return (change, version) =>
    (filter.source === undefined || sourceOf(change, version) === filter.source) && isField(change);
};

/**
 * The changes of each version, newest first, as the list of versions shows them: a version that
 * changed the record itself is about those changes only, others are of a record merged into it.
 */
export const toVersions = (log: readonly LoggedChangeDb[], entityId: string) =>
  [...Map.groupBy(log, change => change.sequence).values()].map(all => {
    const own = all.filter(change => change.entity_id === entityId);
    const changes = own.length > 0 ? own : all;
    const { sequence, actor, token, job, source, message, created_at } = changes[0]!;
    return {
      version: {
        sequence,
        actor,
        token,
        job,
        source,
        message,
        created_at,
        merged_record: own.length > 0 ? null : all.map(change => change.entity_id).toSorted()[0]!
      },
      changes
    };
  });
