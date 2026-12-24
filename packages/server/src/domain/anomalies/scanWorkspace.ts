import { isDeepStrictEqual } from 'node:util';
import { effectivePolicy, mayWrite, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { isValueRefusal, parseForAttribute } from '../values/valueService';
import { recordsToCheck } from './consistencyInput';
import { type DetectorRecord, type Finding, findAnomalies } from './detectors';
import { obviousFix } from './fixes';
import { addressOf, canonical, observationsOf, toAnomaly } from './observations';

/** The findings, those with an obvious fix that a person could save by hand given it. */
const withFixes = async (
  db: DatabaseAdapter,
  workspaceId: string,
  findings: readonly Finding[],
  attributes: ReadonlyMap<string, AttributeDb>,
  isAxis: (finding: Finding) => boolean
): Promise<Finding[]> => {
  const policies = await policiesByAttribute(db, workspaceId);
  const result: Finding[] = [];
  for (const finding of findings) {
    const attribute = attributes.get(finding.observation.attribute_id)!;
    const fix = obviousFix(finding, attribute);
    const { sources } = policies.get(attribute.id) ?? effectivePolicy(null, []);
    let value: unknown;
    if (fix !== undefined && mayWrite(sources, UI_SOURCE) && !isAxis(finding)) {
      try {
        value = await parseForAttribute(db, workspaceId, attribute, fix.value);
      } catch (error) {
        if (!(error instanceof Error) || !isValueRefusal(error)) throw error;
      }
    }
    result.push(
      value === undefined || isDeepStrictEqual(value, finding.observation.value)
        ? finding
        : { ...finding, detail: { ...finding.detail, fix: { value } } }
    );
  }
  return result;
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
  const attributeById = new Map(attributes.map(attribute => [attribute.id, attribute]));
  const findings = await withFixes(
    db,
    workspaceId,
    findAnomalies({ records, attributes: attributeById, axes, observations }),
    attributeById,
    ({ observation }) =>
      axes.get(records.get(observation.entity_id)!.family_id)?.has(observation.attribute_id) ??
      false
  );
  // What the AI check found in a record holds for as long as nothing it compared has changed
  const contents = new Map(
    recordsToCheck(records.keys(), records, attributeById, observations).map(record => [
      record.id,
      record.content_hash
    ])
  );
  const outdated = (await db.anomalies.listAiChecks(workspaceId))
    .filter(check => contents.get(check.entity_id) !== check.content_hash)
    .map(check => check.entity_id);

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
    await tx.anomalies.forgetAiChecks(workspaceId, outdated);
    await tx.anomalies.setScanned(workspaceId, now);
    return anomalies.length;
  });
};
