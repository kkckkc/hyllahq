import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import {
  type ExternalConnectorEnv,
  type ExternalRuleSet,
  loadExternalRules
} from '../externalConnectors/externalConnector';
import { RuleSkip, type RuleUnit } from './ruleUnits';

const logger = createLogger('external-rules');

let env: ExternalConnectorEnv | null = null;

/** Lets writes run the rules of sandboxed bundles; without it, they are left out. */
export const configureExternalRules = (value: ExternalConnectorEnv | null) => {
  env = value;
};

/** Failures in a row after which an installation is left alone for a while. */
export const BREAKER_FAILURES = 5;
export const BREAKER_COOLDOWN_MS = 60_000;

type Breaker = { failures: number; openUntil: number };
const breakers = new Map<string, Breaker>();

/** Forgets what the breakers know; for tests. */
export const resetExternalRuleBreakers = () => breakers.clear();

const breakerFor = (workspaceId: string, installation: string) => {
  const key = `${workspaceId}/${installation}`;
  let breaker = breakers.get(key);
  if (!breaker) {
    breaker = { failures: 0, openUntil: 0 };
    breakers.set(key, breaker);
  }
  return breaker;
};

/**
 * Once an installation failed several times in a row, its rules are skipped for a while, so
 * that a slow or broken bundle does not make every write wait for its timeout.
 */
const trip = (breaker: Breaker, ok: boolean) => {
  if (ok) {
    breaker.failures = 0;
    return;
  }
  if (++breaker.failures >= BREAKER_FAILURES) {
    breaker.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
    breaker.failures = 0;
  }
};

/** The full code of a rule of a bundle, as a unit and its source are named. */
export const externalRuleCode = (installation: string, rule: string) =>
  `sandbox.${installation}.${rule}`;

const unitsOfSet = (
  workspaceId: string,
  set: ExternalRuleSet,
  attributes: readonly AttributeDb[]
): RuleUnit[] => {
  const byCode = new Map(attributes.map(attribute => [attribute.code, attribute]));
  const breaker = breakerFor(workspaceId, set.installation);
  // Rules are pure, so what a rule answered for an input stays true for the writes of this load
  const memo = new Map<string, Promise<unknown>>();
  return set.rules.flatMap(rule => {
    const target = byCode.get(rule.target);
    if (!target || target.archived || target.localizable || target.scopable) return [];
    const inputs = rule.inputs.flatMap(code => {
      const attribute = byCode.get(code);
      if (!attribute || attribute.localizable || attribute.scopable) return [];
      return [
        { code, address: { attributeId: attribute.id, locale: '', channel: '', catalog: '' } }
      ];
    });
    if (inputs.length === 0) return [];
    const code = externalRuleCode(set.installation, rule.code);
    return [
      {
        code,
        applies: () => true,
        target: { attributeId: target.id, locale: '', channel: '', catalog: '' },
        inputs: inputs.map(input => input.address),
        fillEmpty: false,
        compute: read => {
          const values = Object.fromEntries(
            inputs.flatMap(input => {
              const value = read(input.address);
              return value === undefined ? [] : [[input.code, value]];
            })
          );
          if (Date.now() < breaker.openUntil) {
            throw new RuleSkip('external_disabled', `'${code}' is paused after repeated failures`);
          }
          const key = `${rule.code}:${JSON.stringify(values)}`;
          let answer = memo.get(key);
          if (!answer) {
            answer = set.derive(rule.code, values).then(result => {
              // A full sandbox says nothing about the rule, so it does not count towards pausing it
              if (result.ok || result.failure.code !== 'external_busy') trip(breaker, result.ok);
              if (!result.ok) {
                logger.warn(`Rule '${code}' failed: ${result.failure.message}`);
                throw new RuleSkip(result.failure.code, result.failure.message);
              }
              return result.value;
            });
            memo.set(key, answer);
          }
          return answer;
        }
      }
    ];
  });
};

/** The rules of sandboxed bundles installed in the workspace; none where they are not configured. */
export const loadExternalSets = async (
  tx: DatabaseAdapter,
  workspaceId: string
): Promise<ExternalRuleSet[]> => (env ? loadExternalRules(tx, env, workspaceId) : []);

export const unitsOfExternalSets = (
  workspaceId: string,
  sets: readonly ExternalRuleSet[],
  attributes: readonly AttributeDb[]
): RuleUnit[] => sets.flatMap(set => unitsOfSet(workspaceId, set, attributes));
