import { NIGHTLY_RULES_TIME } from '@hyllahq/api-types/rulesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { queueNightlyRun } from './queueRuleRun';
import { addressKey, type RuleUnit } from './ruleUnits';
import { loadUnits } from './runRules';

const logger = createLogger('nightly-rules');

export const NIGHTLY_RULES_JOB_TYPE = 'rules.run-nightly';

export const nightlyRulesSchedule: SystemSchedule = {
  name: 'run-nightly-rules',
  jobType: NIGHTLY_RULES_JOB_TYPE,
  // Before the other nightly jobs, some of which look at what rules write
  recurrence: { type: 'daily', timeUtc: NIGHTLY_RULES_TIME }
};

/**
 * The rules with each after those it builds on, directly or through rules that are not among them.
 * `ordered` are all units of the workspace, as they run. Two rules whose actions each read what the
 * other writes cannot both be last, and stay in the order given.
 */
export const inOrderOfReading = (
  codes: readonly string[],
  ordered: readonly Pick<RuleUnit, 'code' | 'target' | 'inputs'>[]
): string[] => {
  const among = new Set(codes);
  // The rules behind what is at an address, and those behind what a rule reads
  const behind = new Map<string, Set<string>>();
  const reads = new Map(codes.map(code => [code, new Set<string>()]));
  for (const { code, target, inputs } of ordered) {
    const upstream = inputs.flatMap(input => [...(behind.get(addressKey(input)) ?? [])]);
    for (const other of upstream) if (other !== code) reads.get(code)?.add(other);
    const key = addressKey(target);
    behind.set(
      key,
      new Set([...(behind.get(key) ?? []), ...upstream, ...(among.has(code) ? [code] : [])])
    );
  }
  const placed = new Set<string>();
  while (placed.size < codes.length) {
    const left = codes.filter(code => !placed.has(code));
    placed.add(left.find(code => reads.get(code)!.isSubsetOf(placed)) ?? left[0]!);
  }
  return [...placed];
};

/** Starts the nightly rules of every workspace, which run one after the other in each. */
export const createNightlyRulesJob = (db: DatabaseAdapter): AnyJobDefinition => ({
  type: NIGHTLY_RULES_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async ({ runId, signal }) => {
    let started = 0;
    let failed = 0;
    for (const { id: workspaceId } of await db.workspaces.listWorkspaces()) {
      signal.throwIfAborted();
      try {
        const codes = (await db.rules.listRules(workspaceId))
          .filter(({ status, definition }) => status === 'active' && definition.runs === 'nightly')
          .map(({ code }) => code);
        if (codes.length === 0) continue;
        const next = inOrderOfReading(codes, await loadUnits(db, workspaceId));
        if (await queueNightlyRun(db, workspaceId, { id: runId, next })) started++;
      } catch (error) {
        // The rules of one workspace must not keep those of the others from running
        failed++;
        logger.error(`Could not start the nightly rules of ${workspaceId}`, error);
      }
    }
    return { started, failed };
  }
});
