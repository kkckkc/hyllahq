import { createHash } from 'node:crypto';
import { sameScope, type ValueScope } from '../values/valueScope';
import type { SkipReason } from '@hyllahq/api-types/rulesContract';
import { effectivePolicy } from '@hyllahq/api-types/attributeOwnership';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { DatabaseAdapter } from '../../db/database';
import { listRules } from '../../plugins/extensions';
import { createLogger } from '../../utils/logger';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { markRuleProposalsStale } from './markProposalsStale';
import { loadExternalSets, unitsOfExternalSets } from './externalRules';
import { familiesAskedFor } from './ruleFamilies';
import { resolveValue } from '../values/resolveValue';
import { outrankingOf } from '../values/outranking';
import type * as values from '../values/valueService';
import {
  type Address,
  addressKey,
  orderUnits,
  RuleProblem,
  RuleSkip,
  type RuleUnit,
  ruleSource,
  unitsOfPluginRule,
  unitsOfRule
} from './ruleUnits';

const logger = createLogger('rules');

/**
 * What rules use of the value service. It calls them, so it passes these in: importing them would
 * be a cycle.
 */
export type ValueFunctions = {
  set: typeof values.setValue;
  remove: typeof values.removeValue;
  setState: typeof values.setValueState;
  subtree: typeof values.subtree;
  chain: typeof values.entityChain;
  familyIds: typeof values.familyAttributeIds;
  /** Whether an error is a value being refused, rather than a failure */
  isRefusal: (error: unknown) => error is Error;
};

/** The units of every active rule of the workspace, in the order they run. */
export const loadUnits = async (tx: DatabaseAdapter, workspaceId: string) => {
  const stored = (await tx.rules.listRules(workspaceId)).filter(rule => rule.status === 'active');
  const plugin = listRules();
  const sets = await loadExternalSets(tx, workspaceId);
  if (stored.length === 0 && plugin.length === 0 && sets.length === 0) return [];
  const attributes = await tx.attributes.listAttributes(workspaceId, true);
  const families = await familiesAskedFor(tx, workspaceId, stored);
  const external = unitsOfExternalSets(workspaceId, sets, attributes);
  return orderUnits([
    ...plugin.flatMap(rule => unitsOfPluginRule(rule, attributes)),
    ...external,
    ...stored.flatMap(rule => unitsOfRule(rule, attributes, families))
  ]).ordered;
};

type Evaluation = {
  units: RuleUnit[];
  /** The addresses that changed, to which what the rules write is added; `all` runs every rule */
  changed: Set<string> | 'all';
  /** The code of a rule to run whatever changed */
  forced?: string;
  /** Collects what became of the forced rule. Costs reads, so it is for previews only. */
  trace?: UnitTrace[] | undefined;
};

type Policies = Awaited<ReturnType<typeof policiesByAttribute>>;

/** The candidates at exactly the address, so that neither a fallback nor a wider scope counts */
const candidatesAt = (
  all: ValueCandidateDb[],
  { attributeId, locale, channel, catalog }: Address
) =>
  all.filter(
    candidate =>
      candidate.attribute_id === attributeId && sameScope(candidate, { locale, catalog, channel })
  );

/** What a record shows at the address, as rules read it: without fallbacks. */
export const shownAt = (
  ancestry: string[],
  all: ValueCandidateDb[],
  address: Address,
  policies: Policies
) =>
  resolveValue({
    chain: ancestry,
    candidates: candidatesAt(all, address),
    locale: address.locale,
    catalog: address.catalog,
    channel: address.channel,
    fallbacks: [],
    sources: (policies.get(address.attributeId) ?? effectivePolicy(null, [])).sources
  });

/** The candidate a value that is shown was taken from. */
export const winnerOf = (resolved: ReturnType<typeof shownAt>) =>
  resolved?.explanation.find(({ outcome }) => outcome === 'won')?.candidate;

/** Where a rule could not write a value for a record, and why. */
export type RuleUnitProblem = {
  rule: string;
  target: Address;
  code: string;
  message: string;
  /** With the code `no_pair`: the values that are not in the table */
  values?: unknown[];
};

/** Why a rule left a value as it is, with the value that stood in its way. */
export type RuleUnitSkip = {
  reason: SkipReason;
  message: string | null;
  by: ValueCandidateDb | null;
};

/** What became of one address of the rule that is tried; see `reconcileRule`. */
export type UnitTrace = {
  target: Address;
  matches: boolean;
  /** The conditions that keep the rule from the record, by place from 0 */
  unmet: number[];
  skip: RuleUnitSkip | null;
  /** A digest of what the rule read, conditions included */
  inputsHash?: string;
};

/** What evaluating the rules on a record did. */
export type RuleOutcome = { written: boolean; problems: RuleUnitProblem[] };

const evaluate = async (
  tx: DatabaseAdapter,
  context: values.WriteContext,
  entityId: string,
  { units, changed, forced, trace }: Evaluation,
  { set, remove, setState, chain, familyIds, isRefusal }: ValueFunctions
): Promise<RuleOutcome> => {
  const { workspaceId } = context;
  const problems: RuleUnitProblem[] = [];
  const entity = await tx.entities.getEntity(workspaceId, entityId);
  if (!entity) return { written: false, problems };
  let written = false;
  const ancestry = await chain(tx, workspaceId, entityId);
  const allowed = await familyIds(tx, workspaceId, entityId);
  const policies = await policiesByAttribute(tx, workspaceId);
  let loaded: ValueCandidateDb[] | null = null;
  const candidates = async () => {
    loaded ??= await tx.values.listCandidates(workspaceId, ancestry);
    return loaded;
  };

  let memberships: Set<string> | null = null;
  /** Whether the rule is for the record: of its type and, for a catalog, in that */
  const isFor = async (unit: RuleUnit) => {
    if (!unit.applies(entity)) return false;
    if (unit.target.catalog === '') return true;
    memberships ??= new Set(
      (await tx.catalogs.listEffectiveForEntities(workspaceId, [entityId])).map(
        row => row.catalog_code
      )
    );
    return memberships.has(unit.target.catalog);
  };

  const at = candidatesAt;
  const shown = (all: ValueCandidateDb[], address: Address) =>
    shownAt(ancestry, all, address, policies);

  /** Rejects what would be shown instead of the value of the rule; precedence stays as it is */
  const setAsideOthers = async (address: values.ValueAddress) => {
    const now = await tx.values.listCandidates(workspaceId, [entityId]);
    const { attributeId, locale = '', channel = '', catalog = '', source } = address;
    const mine = candidatesAt(now, { attributeId, locale, channel, catalog }).find(
      candidate => candidate.source === source
    );
    const { sources } = policies.get(attributeId) ?? effectivePolicy(null, []);
    const inTheWay = mine ? outrankingOf(now, sources, address, mine.value) : [];
    for (const candidate of inTheWay) {
      await setState(tx, context, { ...address, source: candidate.source }, 'rejected');
    }
    return inTheWay.length > 0;
  };

  // The sources of administrator rules by the address they write
  const ruleSources = new Map<string, Set<string>>();
  for (const { exclusive, target, code } of units) {
    if (!exclusive) continue;
    const key = addressKey(target);
    ruleSources.set(key, (ruleSources.get(key) ?? new Set()).add(ruleSource(code)));
  }

  /** Whether a value is from another source than the rule, which one that fills gives way to */
  const isOtherThan = (unit: RuleUnit) => {
    const source = ruleSource(unit.code);
    // Another rule for the address holds a value only where its conditions held, which rule out
    // those of this one; it may be about to take that value back
    const alternatives = unit.exclusive ? ruleSources.get(addressKey(unit.target)) : undefined;
    return (candidate: ValueCandidateDb) =>
      candidate.source === source
        ? candidate.entity_id !== entityId
        : !alternatives?.has(candidate.source);
  };

  /**
   * Takes back what a rule that waits for its next run filled in, if another source has a value
   * now, which it would otherwise hide until then.
   */
  const givesWay = async (unit: RuleUnit) => {
    const { target } = unit;
    if (!unit.fillEmpty || (changed !== 'all' && !changed.has(addressKey(target)))) return false;
    const all = await candidates();
    const source = ruleSource(unit.code);
    const own = at(all, target).some(c => c.entity_id === entityId && c.source === source);
    if (!own || !shown(all.filter(isOtherThan(unit)), target)) return false;
    return remove(tx, context, { entityId, ...target, source });
  };

  for (const unit of units) {
    // Its values are proposed by a job, and other rules read them once they are approved
    if (unit.proposes && unit.code !== forced) continue;
    if (unit.scheduled && unit.code !== forced) {
      if (await givesWay(unit)) {
        loaded = null;
        written = true;
        if (changed !== 'all') changed.add(addressKey(unit.target));
      }
      continue;
    }
    const triggered =
      changed === 'all' ||
      unit.code === forced ||
      unit.inputs.some(input => changed.has(addressKey(input))) ||
      (unit.fillEmpty && changed.has(addressKey(unit.target)));
    if (!triggered) continue;

    const all = await candidates();
    const source = ruleSource(unit.code);
    const isOwn = (candidate: ValueCandidateDb) =>
      candidate.entity_id === entityId && candidate.source === source;
    const own = at(all, unit.target).some(isOwn);
    const isOther = isOtherThan(unit);
    // A variant that inherits every input shows what its parent shows, so it gets no value of its
    // own, which would hide one set by hand above it. Unless no ancestor holds the target, as when
    // the target belongs to the level of the variant.
    const inherits = () =>
      ancestry.length > 1 &&
      unit.inputs.length > 0 &&
      !unit.inputs.some(input =>
        at(all, input).some(c => c.state === 'active' && c.entity_id === entityId)
      ) &&
      at(all, unit.target).some(c => c.state === 'active' && c.entity_id !== entityId);

    const read = (input: Address) =>
      allowed.has(input.attributeId) ? shown(all, input)?.value : undefined;

    const concerned = await isFor(unit);
    const traced: UnitTrace | undefined =
      trace && unit.code === forced
        ? {
            target: unit.target,
            matches: concerned && (unit.matches?.(read, entity) ?? true),
            unmet: concerned ? (unit.unmet?.(read, entity) ?? []) : [],
            skip: null,
            inputsHash: createHash('sha256')
              .update(
                JSON.stringify([entity.family_id, unit.inputs.map(input => read(input) ?? null)])
              )
              .digest('hex')
          }
        : undefined;
    const skip = (reason: SkipReason, message: string | null = null, by?: ValueCandidateDb) => {
      if (traced?.matches) traced.skip ??= { reason, message, by: by ?? null };
    };
    if (traced) {
      trace!.push(traced);
      const blocking = unit.fillEmpty
        ? winnerOf(shown(all.filter(isOther), unit.target))
        : undefined;
      if (!allowed.has(unit.target.attributeId)) skip('not_in_family');
      else if (blocking) {
        skip(blocking.entity_id === entityId ? 'has_value' : 'inherited', null, blocking);
      } else if (inherits()) skip('inherited');
    }

    // Filled before, and nothing else has a value: it stays, whatever the rule would write now
    if (unit.once && own && !shown(all.filter(isOther), unit.target)) {
      const mine = at(all, unit.target).find(isOwn);
      skip('already_filled', null, mine);
      continue;
    }

    let value: unknown;
    if (
      concerned &&
      allowed.has(unit.target.attributeId) &&
      !(unit.fillEmpty && shown(all.filter(isOther), unit.target)) &&
      (unit.matches?.(read, entity) ?? true) &&
      !inherits()
    ) {
      try {
        value = await unit.compute(read);
        const unpaired = unit.unpaired?.(read) ?? [];
        if (unpaired.length > 0) {
          problems.push({
            rule: unit.code,
            target: unit.target,
            code: 'no_pair',
            message: `The table has no pair for ${unpaired.map(item => `'${item}'`).join(', ')}`,
            values: unpaired
          });
        } else if (value === undefined) skip('no_result');
      } catch (error) {
        if (error instanceof RuleSkip) {
          // The record keeps what the rule wrote before
          problems.push({
            rule: unit.code,
            target: unit.target,
            code: error.code,
            message: error.message
          });
          continue;
        }
        if (!(error instanceof RuleProblem)) {
          logger.error(`Rule '${unit.code}' failed on entity ${entityId}`, error);
          skip('no_result');
          continue;
        }
        // No value, as for a missing input of a template, but the reason is told
        problems.push({
          rule: unit.code,
          target: unit.target,
          code: error.code,
          message: error.message
        });
        value = undefined;
      }
    }

    const address = { entityId, ...unit.target, source };
    try {
      const wrote =
        value === undefined
          ? own && (await remove(tx, context, address))
          : await set(tx, context, address, value, { skipUnchanged: true });
      // Only once its own value is accepted, so that a refused one leaves the others as they were
      const setAside =
        unit.overwrites && value !== undefined ? await setAsideOthers(address) : false;
      if (wrote || setAside) {
        loaded = null;
        written = true;
        if (changed !== 'all') changed.add(addressKey(unit.target));
      }
    } catch (error) {
      // Such as a policy that leaves the rule out, or a variant level that inherits the value
      if (!isRefusal(error)) throw error;
      // A value the attribute does not accept is a fault of the rule; other refusals, such as a
      // policy that leaves the rule out, are how it is meant to be
      if (error instanceof AttributeValueError) {
        problems.push({
          rule: unit.code,
          target: unit.target,
          code: 'refused',
          message: error.message
        });
      } else {
        skip('not_accepted', error.message);
      }
      logger.debug(`Rule '${unit.code}' left entity ${entityId} alone: ${error.message}`);
    }
  }
  return { written, problems };
};

/**
 * Runs the rules that read the address, on the record and on the variants that inherit from it,
 * in the transaction and change set of the write. A rule never fails that write: a value it may
 * not set, or an error of the rule itself, is left out.
 */
export const runRules = async (
  tx: DatabaseAdapter,
  context: values.WriteContext,
  written: { entity_id: string; attribute_id: string } & ValueScope,
  functions: ValueFunctions
) => {
  const units = await loadUnits(tx, context.workspaceId);
  if (units.length === 0) return;
  const changed = new Set([addressKey({ ...written, attributeId: written.attribute_id })]);
  for (const id of await functions.subtree(tx, context.workspaceId, written.entity_id)) {
    await evaluate(tx, context, id, { units, changed }, functions);
  }
};

/**
 * Runs every rule on the record and its variants, for what changes a record without writing
 * values, such as creating it or changing its family.
 */
export const runAllRules = async (
  tx: DatabaseAdapter,
  context: values.WriteContext,
  entityId: string,
  functions: ValueFunctions
) => {
  const units = await loadUnits(tx, context.workspaceId);
  if (units.length === 0) return;
  const ids = await functions.subtree(tx, context.workspaceId, entityId);
  await markRuleProposalsStale(tx, context.workspaceId, ids);
  for (const id of ids) {
    await evaluate(tx, context, id, { units, changed: 'all' }, functions);
  }
};

/**
 * Runs the rules for catalogs on the record and its variants, for when it may have entered or left
 * one. Give it the root of a tree, as the setting of a variant can decide for those above it.
 */
export const runCatalogRules = async (
  tx: DatabaseAdapter,
  context: values.WriteContext,
  entityId: string,
  functions: ValueFunctions
) => {
  const units = (await loadUnits(tx, context.workspaceId)).filter(
    ({ target }) => target.catalog !== ''
  );
  if (units.length === 0) return;
  const ids = await functions.subtree(tx, context.workspaceId, entityId);
  await markRuleProposalsStale(tx, context.workspaceId, ids);
  for (const id of ids) {
    await evaluate(tx, context, id, { units, changed: 'all' }, functions);
  }
};

/**
 * Brings one record in line with a rule as it is now, also when it was changed, turned off or
 * deleted: values of it at addresses it no longer writes are removed, it is run, and then what
 * reads its target. Variants are not included, so call it for parents before their variants.
 * Returns whether anything was written, and where the rule could not write a value. With `trace`,
 * what became of each address of the rule is added to it.
 */
export const reconcileRule = async (
  tx: DatabaseAdapter,
  context: values.WriteContext,
  entityId: string,
  code: string,
  functions: ValueFunctions,
  trace?: UnitTrace[]
): Promise<RuleOutcome> => {
  const units = await loadUnits(tx, context.workspaceId);
  const targets = new Set(
    units.filter(unit => unit.code === code).map(unit => addressKey(unit.target))
  );
  const changed = new Set<string>();
  const source = ruleSource(code);
  for (const candidate of await tx.values.listCandidates(context.workspaceId, [entityId])) {
    if (candidate.source !== source) continue;
    const address = {
      attributeId: candidate.attribute_id,
      locale: candidate.locale,
      channel: candidate.channel,
      catalog: candidate.catalog
    };
    if (targets.has(addressKey(address))) continue;
    await functions.remove(tx, context, { entityId, ...address, source });
    changed.add(addressKey(address));
  }
  const removed = changed.size > 0;
  const { written, problems } = await evaluate(
    tx,
    context,
    entityId,
    { units, changed, forced: code, trace },
    functions
  );
  return {
    written: removed || written,
    problems: problems.filter(problem => problem.rule === code)
  };
};
