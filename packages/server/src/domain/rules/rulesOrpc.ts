import { randomBytes, randomUUID } from 'node:crypto';
import { authorize } from '@hyllahq/api-types/permissions';
import {
  catalogsKept,
  noActions,
  ruleActionsOf,
  toOldRuleActions
} from '@hyllahq/api-types/ruleActionConversion';
import { fromOldRule, toOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import {
  type Rule,
  type RuleAction,
  type RuleDraft,
  type RuleFilter,
  type RuleInput,
  rulesContract
} from '@hyllahq/api-types/rulesContract';
import { implement, ORPCError } from '@orpc/server';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { markReadinessStale } from '../readiness/markStale';
import { recordAudit, snapshot } from '../audit/auditService';
import { enqueueJob } from '../jobs/enqueueJob';
import { parseForAttribute } from '../values/valueService';
import type { RuleDb, RuleDefinition, StoredRuleDb } from './db/rulesDatabase';
import { finishedPartOf } from './ruleDrafts';
import { checkTotals, previewCheck } from './ruleCheckPreview';
import { previewRule } from './rulePreview';
import { APPLY_RULE, queueRuleRun } from './queueRuleRun';
import { isUnfinished, lastRunOf, ruleActivity, ruleRunErrors } from './ruleRuns';
import { ruleTotals } from './ruleTotals';
import { actionProblems, type RuleProblems, ruleProblems, wholeProblem } from './ruleValidation';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(rulesContract).$context<Context>().use(enforceAccess);

type Person = { id: string; name: string };

const NO_PROBLEMS: RuleProblems = { rule: null, actions: [] };

/** Who last changed the rules, by id. */
const editorsOf = async (db: DatabaseAdapter, rules: readonly RuleDb[]) => {
  const ids = new Set(rules.flatMap(({ updated_by }) => updated_by ?? []));
  const users = await Promise.all([...ids].map(id => db.auth.getUser(id)));
  return new Map(
    users.flatMap(user => (user ? [[user.id, { id: user.id, name: user.display_name }]] : []))
  );
};

const toApi = (
  rule: RuleDb,
  problems: RuleProblems,
  editors: ReadonlyMap<string, Person>
): Rule => ({
  id: rule.id,
  code: rule.code,
  entity_type_id: rule.entity_type_id,
  name: rule.name,
  status: rule.status,
  enabled: rule.status === 'active',
  updated_at: rule.updated_at.toISOString(),
  updated_by: (rule.updated_by !== null && editors.get(rule.updated_by)) || null,
  draft: rule.draft,
  ...rule.definition,
  catalogs: rule.definition.catalogs ?? [],
  check: rule.definition.check ?? null,
  // Left out when it cannot say the same
  ...toOldRule(rule.definition.record_filter),
  ...toOldRuleActions(rule.definition),
  actions: rule.definition.actions.map((action, index) => ({
    ...action,
    problem: problems.actions[index] ?? null
  })),
  problem: wholeProblem(problems)
});

/** What is missing in a draft is no problem of it, and is said when it is activated. */
const problemsOf = async (db: DatabaseAdapter, rule: RuleDb) =>
  rule.status === 'draft' ? NO_PROBLEMS : ruleProblems(db, rule);

const oneToApi = async (db: DatabaseAdapter, rule: RuleDb) =>
  toApi(rule, await problemsOf(db, rule), await editorsOf(db, [rule]));

const statusOf = ({ status, enabled }: RuleInput) => status ?? (enabled ? 'active' : 'paused');

const definitionOf = (
  { record_filter, family_ids = [], conditions, output, runs, check, ...rule }: RuleInput,
  current?: RuleDefinition
): RuleDefinition => {
  const filter = record_filter ?? fromOldRule({ family_ids, conditions });
  if (check) {
    // Both are given with a check, or it is refused
    const { locales = [], channels = [] } = rule;
    return {
      record_filter: filter,
      ...noActions({ locales, channels }),
      output: 'write',
      runs: 'on_change',
      check
    };
  }
  const catalogs = catalogsKept(rule, current?.catalogs);
  return {
    record_filter: filter,
    ...ruleActionsOf(rule),
    ...(catalogs.length > 0 && { catalogs }),
    // A client from before these does not change them by leaving them out
    output: output ?? current?.output ?? 'write',
    runs: runs ?? current?.runs ?? 'on_change'
  };
};

/**
 * Refuses anyone who does not manage the workspace when one of the rules, as it is saved or as it
 * is sent, overwrites what others wrote.
 */
const requireOverwrite = ({ event }: Context, ...definitions: (RuleDefinition | undefined)[]) => {
  const { access } = event.context;
  if (
    definitions.some(definition => definition?.mode === 'overwrite') &&
    !(access && authorize(access, 'members.manage'))
  ) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Only administrators can change a rule that overwrites everything'
    });
  }
};

/** Refuses to turn a rule that has written values into a check, which would leave them behind. */
const requireSameSort = (before: RuleDefinition, after: RuleDefinition) => {
  if ((before.check === undefined) !== (after.check === undefined)) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'A rule that has been activated cannot change between writing and checking values'
    });
  }
};

const refusal = (rule: RuleDb, problems: RuleProblems) => {
  const [first] = actionProblems(problems);
  if (problems.rule === null && first === undefined) return null;
  // Which action it is only matters when there are several
  const message =
    problems.rule ??
    (rule.definition.actions.length > 1
      ? `Action ${first!.action + 1}: ${first!.message}`
      : first!.message);
  return new ORPCError('BAD_REQUEST', {
    message,
    data: { action_problems: actionProblems(problems) }
  });
};

/**
 * Refuses a rule that cannot be applied, and gives it as it is stored. A rule whose definition is
 * left as it was may be renamed or paused although something it refers to has since been removed.
 */
const checked = async (db: DatabaseAdapter, rule: RuleDb, previous?: RuleDb) => {
  const unchanged = previous && isDeepStrictEqual(previous.definition, rule.definition);
  if (rule.status !== 'active' && unchanged) return rule;
  const refused = refusal(rule, await ruleProblems(db, rule));
  if (refused) throw refused;
  return withParsedValues(db, rule);
};

/** The action with each value it can write as `parsed` gives it. */
const withParsedTargets = async (
  action: RuleAction,
  parsed: (value: unknown) => Promise<unknown>
): Promise<RuleAction> => {
  if (action.kind === 'default') {
    if (action.values === undefined) return { ...action, value: await parsed(action.value) };
    const texts = Object.entries(action.values).map(
      async ([locale, value]) => [locale, await parsed(value)] as const
    );
    return { ...action, values: Object.fromEntries(await Promise.all(texts)) };
  }
  if (action.kind !== 'map') return action;
  return {
    ...action,
    pairs: await Promise.all(
      action.pairs.map(async ({ from, to }) => ({ from, to: await parsed(to) }))
    ),
    ...(action.otherwise !== undefined && { otherwise: await parsed(action.otherwise) })
  };
};

/** The rule with the values in it as their attributes store them. Give it a rule without problems. */
const withParsedValues = async (db: DatabaseAdapter, rule: RuleDb): Promise<RuleDb> => {
  const { actions, record_filter, check } = rule.definition;
  const parsed = async (attributeId: string, value: unknown) => {
    const attribute = (await db.attributes.getAttribute(rule.workspace_id, attributeId))!;
    return parseForAttribute(db, rule.workspace_id, attribute, value);
  };
  const parsedFilter = async (filter: RuleFilter): Promise<RuleFilter> => ({
    ...filter,
    conditions: await Promise.all(
      filter.conditions.map(async condition =>
        condition.op === 'equals' || condition.op === 'not_equals'
          ? { ...condition, value: await parsed(condition.attribute_id, condition.value) }
          : condition
      )
    )
  });
  return {
    ...rule,
    definition: {
      ...rule.definition,
      record_filter: await parsedFilter(record_filter),
      ...(check && { check: { ...check, requirement: await parsedFilter(check.requirement) } }),
      actions: await Promise.all(
        actions.map(action =>
          withParsedTargets(action, value => parsed(action.attribute_id, value))
        )
      )
    }
  };
};

const enqueueApply = (context: Context, tx: DatabaseAdapter, rule: RuleDb, remove: boolean) =>
  enqueueJob(
    tx,
    APPLY_RULE,
    { code: rule.code, remove },
    { workspaceId: rule.workspace_id, createdBy: context.event.context.user.id }
  );

/** A rule as it is logged: without its runs, and without who changed it, which the log has. */
const logged = (rule: RuleDb & { last_run?: unknown }) => {
  const { last_run: _run, updated_by: _by, ...rest } = rule;
  return snapshot(rest);
};

const isCheck = (rule: RuleDb | undefined) => rule?.definition.check !== undefined;

/**
 * Records the change and queues the job that brings the records in line with it. A rule that is
 * paused keeps its values unless `removeValues`. A nightly or manual rule waits for its next run,
 * and a check only has readiness worked out again.
 */
const save = (
  context: Context,
  workspaceId: string,
  before: RuleDb | undefined,
  after: RuleDb | undefined,
  removeValues = false
) =>
  context.db.core.transaction(async tx => {
    const rule = (after ?? before)!;
    if (before) {
      const now = found(await tx.rules.getRule(workspaceId, before.id), 'Rule not found');
      // What may be done with it depends on it, such as saving it as a draft
      if (now.status !== before.status) {
        throw new ORPCError('CONFLICT', { message: 'Someone else changed the status of the rule' });
      }
    }
    if (!after) await tx.rules.deleteRule(workspaceId, rule.id);
    else if (before) await tx.rules.updateRule(after);
    else await orConflict(tx.rules.createRule(after), 'A rule with this code');
    await recordAudit(tx, auditContextOf(context.event, workspaceId), [
      {
        kind: 'rule',
        targetId: rule.id,
        label: rule.name,
        action: before ? (after ? 'update' : 'delete') : 'create',
        old: before && logged(before),
        new: after && logged(after)
      }
    ]);
    if (isCheck(before) || isCheck(after)) {
      // It holds no values. Records are judged again, also those it is no longer about
      if (before?.status === 'active' || after?.status === 'active') {
        await markReadinessStale(tx, workspaceId);
      }
    } else if (after?.status === 'active') {
      if (after.definition.runs === 'on_change') {
        await queueRuleRun(tx, after, { createdBy: context.event.context.user.id });
      }
    } else if (!after) {
      // A draft has never written anything
      if (rule.status !== 'draft') await enqueueApply(context, tx, rule, true);
    } else if (before?.status === 'active') {
      // Its values stay as they are, but nobody is to approve what it no longer keeps up to date
      if (removeValues || before.definition.output === 'propose') {
        await enqueueApply(context, tx, after, removeValues);
      }
    }
  });

/** The rule with a change, by the user of the request. */
const changedRule = <Changes extends Partial<RuleDb>>(
  { event }: Context,
  current: RuleDb,
  changes: Changes
): RuleDb => ({
  ...current,
  ...changes,
  updated_at: new Date(),
  updated_by: event.context.user.id
});

const newRule = async (
  context: Context,
  input: { workspace: string; code: string; entity_type_id: string },
  rest: Pick<RuleDb, 'name' | 'status' | 'definition' | 'draft'>
): Promise<RuleDb> => {
  const { db, event } = context;
  await requireWorkspace(db, input.workspace);
  found(
    await db.entities.getEntityType(input.workspace, input.entity_type_id),
    'Entity type not found'
  );
  requireOverwrite(context, rest.definition);
  const now = new Date();
  return {
    id: randomUUID(),
    workspace_id: input.workspace,
    entity_type_id: input.entity_type_id,
    code: input.code,
    ...rest,
    created_at: now,
    updated_at: now,
    updated_by: event.context.user.id
  };
};

const draftFields = (draft: RuleDraft) => ({
  name: draft.name,
  status: 'draft' as const,
  definition: finishedPartOf(draft),
  draft
});

const currentRule = async (
  { db }: Context,
  { workspace, id }: { workspace: string; id: string }
): Promise<StoredRuleDb> => {
  await requireWorkspace(db, workspace);
  return found(await db.rules.getRule(workspace, id), 'Rule not found');
};

/**
 * The rule of a preview without the actions that cannot be applied, or null when nothing of it can,
 * and the saved one when that is being edited.
 */
const ruleToTry = async (
  context: Context,
  input: {
    workspace: string;
    entity_type_id: string;
    rule: RuleInput;
    id?: string | undefined;
    code?: string | undefined;
  }
) => {
  const { db } = context;
  await requireWorkspace(db, input.workspace);
  found(
    await db.entities.getEntityType(input.workspace, input.entity_type_id),
    'Entity type not found'
  );
  const existing =
    input.id === undefined
      ? null
      : found(await db.rules.getRule(input.workspace, input.id), 'Rule not found');
  if (existing && existing.entity_type_id !== input.entity_type_id) {
    throw new ORPCError('BAD_REQUEST', { message: 'The rule is for another entity type' });
  }
  const definition = definitionOf(input.rule, existing?.definition);
  requireOverwrite(context, existing?.definition, definition);
  if (existing && existing.status !== 'draft') requireSameSort(existing.definition, definition);
  const now = new Date();
  // A code that is taken is refused when the rule is saved; the preview tries it under another
  const taken = (await db.rules.listRules(input.workspace)).some(
    other => other.code === input.code
  );
  const code =
    existing?.code ??
    (input.code !== undefined && !taken ? input.code : `preview_${randomBytes(6).toString('hex')}`);
  // A preview tries the rule as if it were active, whatever it is saved as
  const rule: RuleDb = {
    id: existing?.id ?? randomUUID(),
    workspace_id: input.workspace,
    entity_type_id: input.entity_type_id,
    code,
    name: input.rule.name,
    status: 'active',
    definition,
    draft: null,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    updated_by: context.event.context.user.id
  };
  const problems = await ruleProblems(db, rule);
  const problem = wholeProblem(problems);
  const action_problems = actionProblems(problems);
  if (problem !== null) return { problem, action_problems, rule: null, existing };
  const applicable: RuleDb = {
    ...rule,
    definition: {
      ...rule.definition,
      actions: rule.definition.actions.filter((_, index) => problems.actions[index] === null)
    }
  };
  return { problem, action_problems, rule: await withParsedValues(db, applicable), existing };
};

export const rulesRouter = base.router({
  rules: {
    list: base.rules.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const rules = await context.db.rules.listRules(input.workspace);
      const editors = await editorsOf(context.db, rules);
      return Promise.all(
        rules.map(async rule => toApi(rule, await problemsOf(context.db, rule), editors))
      );
    }),

    create: base.rules.create.handler(async ({ input, context }) => {
      const { db } = context;
      const rule = await checked(
        db,
        await newRule(context, input, {
          name: input.rule.name,
          status: statusOf(input.rule),
          definition: definitionOf(input.rule),
          draft: null
        })
      );
      await save(context, input.workspace, undefined, rule);
      return toApi(rule, NO_PROBLEMS, await editorsOf(db, [rule]));
    }),

    createDraft: base.rules.createDraft.handler(async ({ input, context }) => {
      const rule = await newRule(context, input, draftFields(input.draft));
      await save(context, input.workspace, undefined, rule);
      return oneToApi(context.db, rule);
    }),

    updateDraft: base.rules.updateDraft.handler(async ({ input, context }) => {
      const current = await currentRule(context, input);
      if (current.status !== 'draft') {
        throw new ORPCError('CONFLICT', { message: 'The rule is no longer a draft' });
      }
      const rule = changedRule(context, current, draftFields(input.draft));
      requireOverwrite(context, current.definition, rule.definition);
      await save(context, input.workspace, current, rule);
      return oneToApi(context.db, rule);
    }),

    setStatus: base.rules.setStatus.handler(async ({ input, context }) => {
      const { db } = context;
      const current = await currentRule(context, input);
      if (current.status === 'draft') {
        throw new ORPCError('CONFLICT', { message: 'A draft is activated by saving all of it' });
      }
      requireOverwrite(context, current.definition);
      if (current.status === input.status) return oneToApi(db, current);
      const rule = await checked(
        db,
        changedRule(context, current, { status: input.status }),
        current
      );
      await save(context, input.workspace, current, rule);
      return oneToApi(db, rule);
    }),

    removeValues: base.rules.removeValues.handler(async ({ input, context }) => {
      const current = await currentRule(context, input);
      requireOverwrite(context, current.definition);
      if (isCheck(current)) {
        throw new ORPCError('BAD_REQUEST', { message: 'A check writes no values' });
      }
      if (current.status !== 'paused') {
        throw new ORPCError('CONFLICT', {
          message: 'Pause the rule before its values are removed'
        });
      }
      await enqueueApply(context, context.db, current, true);
      return { success: true as const };
    }),

    run: base.rules.run.handler(async ({ input, context }) => {
      const { db } = context;
      const current = await currentRule(context, input);
      requireOverwrite(context, current.definition);
      if (current.status !== 'active') {
        throw new ORPCError('CONFLICT', { message: 'Only an active rule can be run' });
      }
      if (isCheck(current)) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'A check is always up to date, so it is not run'
        });
      }
      const problem = wholeProblem(await ruleProblems(db, current));
      // A run would only take back its values
      if (problem !== null) throw new ORPCError('BAD_REQUEST', { message: problem });
      await db.core.transaction(async tx => {
        const now = found(await tx.rules.getRule(input.workspace, input.id), 'Rule not found');
        if (isUnfinished((await lastRunOf(tx, now))?.status)) {
          throw new ORPCError('CONFLICT', { message: 'The rule is running already' });
        }
        await queueRuleRun(tx, now, { createdBy: context.event.context.user.id });
      });
      return { success: true as const };
    }),

    activity: base.rules.activity.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return ruleActivity(context.db, input.workspace);
    }),

    runErrors: base.rules.runErrors.handler(async ({ input, context }) =>
      ruleRunErrors(
        context.db,
        context.event.context.access!,
        await currentRule(context, input),
        input
      )
    ),

    preview: base.rules.preview.handler(async ({ input, context }) => {
      const { problem, action_problems, rule, existing } = await ruleToTry(context, input);
      if (rule === null) {
        return { problem, action_problems, truncated: false, restricted: false, records: [] };
      }
      const access = context.event.context.access!;
      const tried = rule.definition.check
        ? await previewCheck(context.db, access, rule, input.entity_ids)
        : await previewRule(context.db, access, rule, existing, input.entity_ids);
      return { problem, action_problems, ...tried };
    }),

    previewTotals: base.rules.previewTotals.handler(async ({ input, context }) => {
      const { problem, action_problems, rule, existing } = await ruleToTry(context, input);
      if (rule === null) {
        return {
          problem,
          action_problems,
          restricted: false,
          total: 0,
          done: 0,
          next: null,
          matched: 0,
          set: 0,
          removed: 0,
          errors: 0,
          unpaired: [],
          unpaired_truncated: false,
          failing: 0,
          failing_live: 0,
          skipped: []
        };
      }
      const access = context.event.context.access!;
      const totals = rule.definition.check
        ? await checkTotals(context.db, access, rule, input.after)
        : await ruleTotals(context.db, access, rule, existing, input.after);
      return { problem, action_problems, ...totals };
    }),

    update: base.rules.update.handler(async ({ input, context }) => {
      const { db } = context;
      const current = await currentRule(context, input);
      const definition = definitionOf(input.rule, current.definition);
      requireOverwrite(context, current.definition, definition);
      if (current.status !== 'draft') requireSameSort(current.definition, definition);
      const rule = await checked(
        db,
        changedRule(context, current, {
          name: input.rule.name,
          status: statusOf(input.rule),
          definition,
          draft: null
        }),
        current.status === 'draft' ? undefined : current
      );
      // Turned off as before there was a status, which takes back what the rule wrote
      await save(context, input.workspace, current, rule, input.rule.status === undefined);
      return oneToApi(db, rule);
    }),

    delete: base.rules.delete.handler(async ({ input, context }) => {
      const current = await currentRule(context, input);
      requireOverwrite(context, current.definition);
      await save(context, input.workspace, current, undefined);
      return { success: true as const };
    })
  }
});

export const createRulesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(rulesRouter, event => ({ db, event: event as AuthenticatedEvent }));
