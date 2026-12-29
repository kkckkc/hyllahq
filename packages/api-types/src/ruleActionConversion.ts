import { sorted } from './recordFilterConversion';
import { unscoped } from './valuesContract';
import type { OldRuleAction, OldRuleTarget, RuleAction, RuleMode } from './rulesContract';

/** What a rule does, where and how it gives way. */
export type RuleActions = {
  locales: string[];
  channels: string[];
  mode: RuleMode;
  actions: RuleAction[];
};

/** What a rule did before it could have several actions. */
export type OldRuleActions = { target: OldRuleTarget; action: OldRuleAction };

type ScopedTarget = { locales: string[]; channels: string[] };
type ActionWithMode = { kind: string; mode?: RuleMode | undefined };

/**
 * One target and action as a list of one. Also for a model document, which names the attribute by
 * its code: whatever names it moves from the target to the action.
 */
export const fromOldActions = <Target extends ScopedTarget, Action extends ActionWithMode>({
  target,
  action
}: {
  target: Target;
  action: Action;
}) => {
  const { locales, channels, ...attribute } = target;
  const { mode = 'fill_empty', ...rest } = action;
  return { locales, channels, mode, actions: [{ ...rest, ...attribute }] };
};

export const fromOldRuleActions = (old: OldRuleActions) => fromOldActions(old) as RuleActions;

/** Defaults only fill what is empty, so a rule with nothing else has no other mode. */
export const withUsedMode = <Rule extends { mode: RuleMode; actions: { kind: string }[] }>(
  rule: Rule
): Rule =>
  rule.actions.every(({ kind }) => kind === 'default') ? { ...rule, mode: 'fill_empty' } : rule;

/** The old form, or null for several actions or for catalogs, which it cannot say. */
export const toOldRuleActions = ({
  locales,
  channels,
  catalogs = [],
  mode,
  actions
}: RuleActions & { catalogs?: readonly string[] }): OldRuleActions | null => {
  const [only, ...others] = actions;
  if (only === undefined || others.length > 0 || catalogs.length > 0) return null;
  const { attribute_id, ...action } = only;
  return {
    target: { attribute_id, locales, channels },
    action: action.kind === 'default' ? action : { ...action, mode }
  };
};

/** What a check does to values: nothing. Its locales and channels say where it is judged. */
export const noActions = ({
  locales,
  channels
}: Pick<RuleActions, 'locales' | 'channels'>): RuleActions => ({
  locales,
  channels,
  mode: 'fill_empty',
  actions: []
});

type InEitherForm = {
  [K in keyof RuleActions]?: RuleActions[K] | undefined;
} & {
  [K in keyof OldRuleActions]?: OldRuleActions[K] | undefined;
};

/** The new form when all of it is given. */
const newFormOf = ({ locales, channels, mode, actions }: InEitherForm): RuleActions | null =>
  locales && channels && mode && actions ? { locales, channels, mode, actions } : null;

const oldFormOf = ({ target, action }: InEitherForm): OldRuleActions | null =>
  target && action ? { target, action } : null;

type WithCheck = { check?: unknown };

const isCheck = ({ check }: WithCheck) => check !== undefined && check !== null;

/** For `refine`: that a check says where it is judged and for which channels, and does nothing. */
export const checksOrActs = (
  rule: WithCheck & {
    locales?: string[] | undefined;
    channels?: string[] | undefined;
    actions?: unknown[] | undefined;
    target?: unknown;
    action?: unknown;
  }
) =>
  !isCheck(rule) ||
  (rule.locales !== undefined &&
    rule.channels !== undefined &&
    !rule.channels.includes(unscoped) &&
    (rule.actions?.length ?? 0) === 0 &&
    rule.target === undefined &&
    rule.action === undefined);

/** For `refine`: that a rule for catalogs only sets defaults, and for no channels. */
export const catalogsFit = (
  rule: WithCheck & {
    catalogs?: string[] | undefined;
    channels?: string[] | undefined;
    actions?: { kind: string }[] | undefined;
    target?: unknown;
    action?: unknown;
  }
) =>
  !rule.catalogs?.length ||
  (!isCheck(rule) &&
    isForNoChannel(rule.channels) &&
    rule.target === undefined &&
    rule.action === undefined &&
    (rule.actions?.every(({ kind }) => kind === 'default') ?? false));

const isForNoChannel = (channels: readonly string[] | undefined) =>
  channels?.length === 1 && channels[0] === unscoped;

/**
 * The catalogs of a rule that is changed. A client from before there were any leaves them out, and
 * does not change them by that unless it makes the rule one for channels, or for something else.
 */
export const catalogsKept = (
  rule: { catalogs?: string[] | undefined; channels?: string[] | undefined } & {
    actions?: { kind: string }[] | undefined;
  },
  current: readonly string[] | undefined
): string[] =>
  rule.catalogs ??
  (isForNoChannel(rule.channels) && rule.actions?.every(({ kind }) => kind === 'default')
    ? [...(current ?? [])]
    : []);

/** For `refine`: that a rule has all of one form, and nothing of one it only has a part of. */
export const hasWholeActions = (rule: WithCheck & { [K in keyof InEitherForm]?: unknown }) => {
  if (isCheck(rule)) return true;
  if (Array.isArray(rule.actions) && rule.actions.length === 0) return false;
  const given = (part: unknown) => part !== undefined;
  const newForm = [rule.locales, rule.channels, rule.mode, rule.actions];
  return newForm.some(given) ? newForm.every(given) : given(rule.target) && given(rule.action);
};

/** For `refine`: that a rule given in both forms does the same, as when a response is sent back. */
export const ruleActionsAgree = (rule: InEitherForm) => {
  const actions = newFormOf(rule);
  if (actions === null || (rule.target === undefined && rule.action === undefined)) return true;
  const old = oldFormOf(rule);
  return old !== null && sorted(fromOldRuleActions(old)) === sorted(withUsedMode(actions));
};

/** What a rule that was let through does, in the new form. */
export const ruleActionsOf = (rule: InEitherForm): RuleActions =>
  withUsedMode(newFormOf(rule) ?? fromOldRuleActions(oldFormOf(rule)!));
