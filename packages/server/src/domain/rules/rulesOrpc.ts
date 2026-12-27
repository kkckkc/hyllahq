import { randomBytes, randomUUID } from 'node:crypto';
import { authorize } from '@hyllahq/api-types/permissions';
import { ruleActionsOf, toOldRuleActions } from '@hyllahq/api-types/ruleActionConversion';
import { fromOldRule, toOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import {
  type Rule,
  type RuleInput,
  RULES_APPLY_JOB_TYPE,
  rulesContract
} from '@hyllahq/api-types/rulesContract';
import { implement, ORPCError } from '@orpc/server';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import { enqueueJob } from '../jobs/enqueueJob';
import { parseForAttribute } from '../values/valueService';
import type { RuleDb, RuleDefinition } from './db/rulesDatabase';
import { applyRulePayloadSchema } from './applyRulePayload';
import { previewRule } from './rulePreview';
import { ruleTotals } from './ruleTotals';
import { actionProblems, type RuleProblems, ruleProblems, wholeProblem } from './ruleValidation';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(rulesContract).$context<Context>().use(enforceAccess);

const toApi = (rule: RuleDb, problems: RuleProblems): Rule => ({
  id: rule.id,
  code: rule.code,
  entity_type_id: rule.entity_type_id,
  name: rule.name,
  enabled: rule.enabled,
  ...rule.definition,
  // Left out when it cannot say the same
  ...toOldRule(rule.definition.record_filter),
  ...toOldRuleActions(rule.definition),
  actions: rule.definition.actions.map((action, index) => ({
    ...action,
    problem: problems.actions[index] ?? null
  })),
  problem: wholeProblem(problems)
});

const definitionOf = (
  { record_filter, family_ids = [], conditions, output, ...rule }: RuleInput,
  current?: RuleDefinition
): RuleDefinition => ({
  record_filter: record_filter ?? fromOldRule({ family_ids, conditions }),
  ...ruleActionsOf(rule),
  // A client from before rules could propose does not make one write by leaving it out
  output: output ?? current?.output ?? 'write'
});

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
 * left as it was may be renamed or disabled although something it refers to has since been removed.
 */
const checked = async (db: DatabaseAdapter, rule: RuleDb, previous?: RuleDb) => {
  const unchanged = previous && isDeepStrictEqual(previous.definition, rule.definition);
  if (!rule.enabled && unchanged) return rule;
  const refused = refusal(rule, await ruleProblems(db, rule));
  if (refused) throw refused;
  return withParsedValues(db, rule);
};

/** The rule with the values in it as their attributes store them. Give it a rule without problems. */
const withParsedValues = async (db: DatabaseAdapter, rule: RuleDb): Promise<RuleDb> => {
  const { actions, record_filter } = rule.definition;
  const parsed = async (attributeId: string, value: unknown) => {
    const attribute = (await db.attributes.getAttribute(rule.workspace_id, attributeId))!;
    return parseForAttribute(db, rule.workspace_id, attribute, value);
  };
  return {
    ...rule,
    definition: {
      ...rule.definition,
      record_filter: {
        ...record_filter,
        conditions: await Promise.all(
          record_filter.conditions.map(async condition =>
            condition.op === 'equals' || condition.op === 'not_equals'
              ? { ...condition, value: await parsed(condition.attribute_id, condition.value) }
              : condition
          )
        )
      },
      actions: await Promise.all(
        actions.map(async action =>
          action.kind === 'default'
            ? { ...action, value: await parsed(action.attribute_id, action.value) }
            : action
        )
      )
    }
  };
};

/** Records the change and queues the job that brings the records in line with it. */
const save = (
  context: Context,
  workspaceId: string,
  before: RuleDb | undefined,
  after: RuleDb | undefined
) =>
  context.db.core.transaction(async tx => {
    const rule = (after ?? before)!;
    if (!after) await tx.rules.deleteRule(workspaceId, rule.id);
    else if (before) await tx.rules.updateRule(after);
    else await orConflict(tx.rules.createRule(after), 'A rule with this code');
    await recordAudit(tx, auditContextOf(context.event, workspaceId), [
      {
        kind: 'rule',
        targetId: rule.id,
        label: rule.name,
        action: before ? (after ? 'update' : 'delete') : 'create',
        old: before && snapshot(before),
        new: after && snapshot(after)
      }
    ]);
    // A rule that was not and is not enabled has nothing to write or take back
    if (before?.enabled || after?.enabled) {
      await enqueueJob(
        tx,
        { type: RULES_APPLY_JOB_TYPE, payloadSchema: applyRulePayloadSchema },
        { code: rule.code },
        { workspaceId, createdBy: context.event.context.user.id }
      );
    }
  });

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
  const now = new Date();
  // A code that is taken is refused when the rule is saved; the preview tries it under another
  const taken = (await db.rules.listRules(input.workspace)).some(
    other => other.code === input.code
  );
  const code =
    existing?.code ??
    (input.code !== undefined && !taken ? input.code : `preview_${randomBytes(6).toString('hex')}`);
  // A preview tries the rule as if it were on, also when it is saved turned off
  const rule: RuleDb = {
    id: existing?.id ?? randomUUID(),
    workspace_id: input.workspace,
    entity_type_id: input.entity_type_id,
    code,
    name: input.rule.name,
    enabled: true,
    definition,
    created_at: existing?.created_at ?? now,
    updated_at: now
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
      return Promise.all(
        rules.map(async rule => toApi(rule, await ruleProblems(context.db, rule)))
      );
    }),

    create: base.rules.create.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(
        await db.entities.getEntityType(input.workspace, input.entity_type_id),
        'Entity type not found'
      );
      const definition = definitionOf(input.rule);
      requireOverwrite(context, definition);
      const now = new Date();
      const rule = await checked(db, {
        id: randomUUID(),
        workspace_id: input.workspace,
        entity_type_id: input.entity_type_id,
        code: input.code,
        name: input.rule.name,
        enabled: input.rule.enabled,
        definition,
        created_at: now,
        updated_at: now
      });
      await save(context, input.workspace, undefined, rule);
      return toApi(rule, { rule: null, actions: [] });
    }),

    preview: base.rules.preview.handler(async ({ input, context }) => {
      const { problem, action_problems, rule, existing } = await ruleToTry(context, input);
      if (rule === null) {
        return { problem, action_problems, truncated: false, restricted: false, records: [] };
      }
      const access = context.event.context.access!;
      const tried = await previewRule(context.db, access, rule, existing, input.entity_ids);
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
          skipped: []
        };
      }
      const access = context.event.context.access!;
      const totals = await ruleTotals(context.db, access, rule, existing, input.after);
      return { problem, action_problems, ...totals };
    }),

    update: base.rules.update.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const current = found(await db.rules.getRule(input.workspace, input.id), 'Rule not found');
      const definition = definitionOf(input.rule, current.definition);
      requireOverwrite(context, current.definition, definition);
      const rule = await checked(
        db,
        {
          ...current,
          name: input.rule.name,
          enabled: input.rule.enabled,
          definition,
          updated_at: new Date()
        },
        current
      );
      await save(context, input.workspace, current, rule);
      return toApi(rule, await ruleProblems(db, rule));
    }),

    delete: base.rules.delete.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const current = found(
        await context.db.rules.getRule(input.workspace, input.id),
        'Rule not found'
      );
      requireOverwrite(context, current.definition);
      await save(context, input.workspace, current, undefined);
      return { success: true as const };
    })
  }
});

export const createRulesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(rulesRouter, event => ({ db, event: event as AuthenticatedEvent }));
