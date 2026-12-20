import { createHash } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { effectivePolicy } from '@hyllahq/api-types/attributeOwnership';
import { policiesByAttribute } from '../attributes/attributePolicy';
import { ownValues } from '../values/ownValues';
import type { AnomalyDb } from './db/anomaliesDatabase';
import { type DetectorRecord, type Finding, findAnomalies, type Observation } from './detectors';

const CHUNK = 500;

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** The same text for the same JSON, however the database orders the keys. */
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : item
  );

const chunks = <T>(items: readonly T[]) =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) =>
    items.slice(index * CHUNK, (index + 1) * CHUNK)
  );

/** The values the records set themselves; nothing inherited, so none is counted twice. */
const observationsOf = async (db: DatabaseAdapter, workspaceId: string, ids: string[]) => {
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

const addressOf = ({ entity_id, attribute_id, locale, catalog, channel }: Observation) =>
  [entity_id, attribute_id, locale, catalog, channel].join('\u0000');

const toAnomaly = (workspaceId: string, finding: Finding, now: Date): AnomalyDb => {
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
    value_hash: hash(canonical(observation.value)),
    detail,
    detected_at: now
  };
};

/** Looks through the values of the workspace and replaces what was found before. */
export const scanWorkspace = async (
  db: DatabaseAdapter,
  workspaceId: string,
  signal?: AbortSignal
) => {
  const [attributes, entities, definitions] = await Promise.all([
    db.attributes.listAttributes(workspaceId, false),
    db.entities.listEntities(workspaceId, {}),
    db.variants.listDefinitions(workspaceId)
  ]);
  const records = new Map<string, DetectorRecord>(
    entities.filter(entity => entity.status !== 'archived').map(entity => [entity.id, entity])
  );
  const axes = new Map<string, Set<string>>();
  for (const definition of definitions) {
    const held = axes.get(definition.family_id) ?? new Set<string>();
    for (const level of definition.levels) for (const axis of level.axes) held.add(axis);
    axes.set(definition.family_id, held);
  }
  const observations = await observationsOf(db, workspaceId, [...records.keys()]);
  signal?.throwIfAborted();
  const findings = findAnomalies({
    records,
    attributes: new Map(attributes.map(attribute => [attribute.id, attribute])),
    axes,
    observations
  });

  return db.core.transaction(async tx => {
    const now = new Date();
    // Values may have changed while they were compared; what no longer holds is left out
    const flagged = [...new Set(findings.map(finding => finding.observation.entity_id))];
    const current = new Map(
      (await observationsOf(tx, workspaceId, flagged)).map(observation => [
        addressOf(observation),
        canonical(observation.value)
      ])
    );
    const anomalies = findings
      .filter(
        ({ observation }) => current.get(addressOf(observation)) === canonical(observation.value)
      )
      .map(finding => toAnomaly(workspaceId, finding, now));
    await tx.anomalies.replaceAll(workspaceId, anomalies);
    await tx.anomalies.setScanned(workspaceId, now);
    return anomalies.length;
  });
};
