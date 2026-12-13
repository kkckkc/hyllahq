import type { DatabaseAdapter } from '../../db/database';
import { listRules } from '../../plugins/extensions';
import { createLogger } from '../../utils/logger';
import type * as values from '../values/valueService';

const logger = createLogger('rules');

/**
 * What rules use of the value service. It calls them, so it passes these in: importing them would
 * be a cycle.
 */
export type ValueFunctions = {
  set: typeof values.setValue;
  remove: typeof values.removeValue;
  project: typeof values.projectValues;
  subtree: typeof values.subtree;
  chain: typeof values.entityChain;
  /** Whether an error is a value being refused, rather than a failure */
  isRefusal: (error: unknown) => error is Error;
};

/**
 * A variant that inherits every input shows what its parent shows, so it gets no value of its own,
 * which would hide one set by hand above it. Unless no ancestor holds the target, as when the
 * target belongs to the level of the variant.
 */
const inheritsTarget = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  [entityId, ...ancestors]: string[],
  inputIds: ReadonlySet<string>,
  targetId: string
) => {
  if (ancestors.length === 0) return false;
  const candidates = (
    await tx.values.listCandidates(workspaceId, [entityId!, ...ancestors])
  ).filter(candidate => candidate.state === 'active');
  return (
    !candidates.some(c => c.entity_id === entityId && inputIds.has(c.attribute_id)) &&
    candidates.some(c => c.entity_id !== entityId && c.attribute_id === targetId)
  );
};

/**
 * Derives again the values of the rules that read the attribute, on the record and on the variants
 * that inherit from it, in the transaction and change set of the write. A rule never fails that
 * write: a value it may not set, or an error of the rule itself, is left out.
 */
export const runRules = async (
  tx: DatabaseAdapter,
  context: values.WriteContext,
  changed: { entity_id: string; attribute_id: string },
  { set, remove, project, subtree, chain, isRefusal }: ValueFunctions
) => {
  const rules = listRules();
  if (rules.length === 0) return;
  const { workspaceId } = context;
  const attributes = await tx.attributes.listAttributes(workspaceId, true);
  const changedCode = attributes.find(attribute => attribute.id === changed.attribute_id)?.code;
  const triggered = rules.filter(({ item }) => item.inputs.includes(changedCode ?? ''));
  if (triggered.length === 0) return;

  const byCode = new Map(attributes.map(attribute => [attribute.code, attribute]));
  for (const entityId of await subtree(tx, workspaceId, changed.entity_id)) {
    const resolved = await project(tx, workspaceId, entityId);
    const ancestry = await chain(tx, workspaceId, entityId);
    for (const { code, item: rule, config } of triggered) {
      const target = byCode.get(rule.target);
      if (!target || target.archived || target.localizable || target.scopable) continue;
      const inputs = Object.fromEntries(
        rule.inputs.flatMap(input => {
          const value = resolved[byCode.get(input)?.id ?? '']?.['|'];
          return value === undefined ? [] : [[input, value]];
        })
      );
      const address = { entityId, attributeId: target.id, source: `rule:${code}` };

      const inputIds = new Set(rule.inputs.map(input => byCode.get(input)?.id ?? ''));
      let derived: unknown;
      if (!(await inheritsTarget(tx, workspaceId, ancestry, inputIds, target.id))) {
        try {
          derived = rule.derive(inputs, config);
        } catch (error) {
          logger.error(`Rule '${code}' failed on entity ${entityId}`, error);
          continue;
        }
      }
      try {
        if (derived === undefined) await remove(tx, context, address);
        else await set(tx, context, address, derived, { skipUnchanged: true });
      } catch (error) {
        // Such as a policy that leaves the rule out, or a variant level that inherits the value
        if (!isRefusal(error)) throw error;
        logger.debug(`Rule '${code}' left entity ${entityId} alone: ${error.message}`);
      }
    }
  }
};
