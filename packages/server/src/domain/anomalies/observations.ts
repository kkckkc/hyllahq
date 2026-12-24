import { createHash } from 'node:crypto';
import { effectivePolicy } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import { ownValues } from '../values/ownValues';
import type { AnomalyDb } from './db/anomaliesDatabase';
import type { Finding, Observation } from './detectors';

const CHUNK = 500;

export const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** The same text for the same JSON, however the database orders the keys. */
export const canonical = (value: unknown) =>
  JSON.stringify(value, (_, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : item
  );

/** Of a value, which a finding and its dismissal hold for. */
export const valueHash = (value: unknown) => hash(canonical(value));

const chunks = <T>(items: readonly T[]) =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) =>
    items.slice(index * CHUNK, (index + 1) * CHUNK)
  );

/** The values the records set themselves; nothing inherited, so none is counted twice. */
export const observationsOf = async (db: DatabaseAdapter, workspaceId: string, ids: string[]) => {
  const policies = await policiesByAttribute(db, workspaceId);
  const sourcesOf = (attributeId: string) =>
    (policies.get(attributeId) ?? effectivePolicy(null, [])).sources;
  const observations: Observation[] = [];
  for (const chunk of chunks(ids)) {
    const candidates = await db.values.listCandidates(workspaceId, chunk);
    observations.push(...ownValues(candidates, sourcesOf));
  }
  return observations;
};

export const addressOf = ({
  entity_id,
  attribute_id,
  locale,
  catalog,
  channel
}: Omit<Observation, 'value'>) =>
  [entity_id, attribute_id, locale, catalog, channel].join('\u0000');

export const toAnomaly = (
  workspaceId: string,
  finding: Finding,
  now: Date,
  relatedAttributeId: string | null = null
): AnomalyDb => {
  const { observation, kind, currency, detail } = finding;
  return {
    id: hash([workspaceId, addressOf(observation), kind, currency].join('\u0000')).slice(0, 32),
    workspace_id: workspaceId,
    entity_id: observation.entity_id,
    attribute_id: observation.attribute_id,
    locale: observation.locale,
    catalog: observation.catalog,
    channel: observation.channel,
    kind,
    currency,
    value: observation.value,
    value_hash: valueHash(observation.value),
    detail,
    related_attribute_id: relatedAttributeId,
    detected_at: now
  };
};
