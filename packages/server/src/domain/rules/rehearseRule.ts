import { isDeepStrictEqual } from 'node:util';
import { MODEL_READS, RECORD_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import { type ChangeSetHandle, openChangeSet } from '../history/historyService';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { applyRule, entityChain } from '../values/valueService';
import type { RuleDb } from './db/rulesDatabase';
import { type Address, addressKey, ruleSource } from './ruleUnits';
import { type RuleUnitProblem, shownAt, type UnitTrace } from './runRules';

/** A value the rule would write for a record, or with null take back. */
export type RehearsedValue = { target: Address; value: unknown; inputsHash: string | null };

export type Rehearsal = { values: RehearsedValue[]; problems: RuleUnitProblem[] };

/** Carries the outcome out of the savepoint it rolls back. */
class RehearsalRollback extends Error {
  constructor(readonly rehearsal: Rehearsal) {
    super('rule rehearsal');
  }
}

/**
 * What a saved rule would change on a record if it wrote its values, without writing them. Only
 * what the record would then show differently counts: a value that another stands in front of is
 * not worth anyone's review.
 */
export const rehearseRule = async (
  db: DatabaseAdapter,
  rule: Pick<RuleDb, 'workspace_id' | 'code'>,
  entityId: string
): Promise<Rehearsal> => {
  const { workspace_id: workspaceId, code } = rule;
  const source = ruleSource(code);
  try {
    return await db.core.transaction(outer =>
      outer.core.savepoint(async (savepoint): Promise<Rehearsal> => {
        const tx = withCachedReads(withCachedReads(savepoint, MODEL_READS), RECORD_READS);
        const chain = await entityChain(tx, workspaceId, entityId);
        const policies = await policiesByAttribute(tx, workspaceId);
        const before = await tx.values.listCandidates(workspaceId, chain);

        let changeSet: ChangeSetHandle | undefined;
        const context = {
          workspaceId,
          lazyChangeSet: async (on: DatabaseAdapter) => {
            changeSet ??= await openChangeSet(on, { workspaceId, source });
            return changeSet;
          },
          // Never rebuilt: the projections are rolled back too
          staleRecords: new Set<string>()
        };
        // Those above first, so that a variant inherits what is proposed for them instead of
        // getting the same proposal
        const traces: UnitTrace[] = [];
        let problems: RuleUnitProblem[] = [];
        for (const id of chain.toReversed()) {
          const own = id === entityId;
          const outcome = await applyRule(tx, context, id, code, own ? traces : undefined);
          if (own) problems = outcome.problems;
        }
        const after = await tx.values.listCandidates(workspaceId, chain);

        const ownOf = (candidates: readonly ValueCandidateDb[]) =>
          new Map(
            candidates
              .filter(
                candidate =>
                  candidate.entity_id === entityId &&
                  candidate.source === source &&
                  candidate.catalog === ''
              )
              .map(({ attribute_id, locale, channel, value }) => {
                const target = { attributeId: attribute_id, locale, channel };
                return [addressKey(target), { target, value }] as const;
              })
          );
        const held = ownOf(before);
        const written = ownOf(after);
        const hashes = new Map(
          traces.map(({ target, inputsHash }) => [addressKey(target), inputsHash])
        );
        const values = [...new Map([...held, ...written])].flatMap(
          ([key, { target }]): RehearsedValue[] => {
            const now = written.get(key);
            if (isDeepStrictEqual(held.get(key)?.value, now?.value)) return [];
            const shown = (candidates: ValueCandidateDb[]) =>
              shownAt(chain, candidates, target, policies)?.value;
            if (isDeepStrictEqual(shown(before), shown(after))) return [];
            return [{ target, value: now?.value ?? null, inputsHash: hashes.get(key) ?? null }];
          }
        );
        throw new RehearsalRollback({ values, problems });
      })
    );
  } catch (error) {
    if (error instanceof RehearsalRollback) return error.rehearsal;
    throw error;
  }
};
