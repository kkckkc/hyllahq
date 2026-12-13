import { isUiEditable, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { BulkAction, BulkSkipReason } from '@hyllahq/api-types/bulkActionsContract';
import { findReplace, findReplaceRichText } from '@hyllahq/api-types/findReplace';
import type { Access } from '@hyllahq/api-types/permissions';
import type { BulkRecord } from '@hyllahq/api-types/recordsContract';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { recordRights, toStoredScope } from '../transfers/transferSupport';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { resolveValue } from '../values/resolveValue';
import { entityChain, familyAttributeIds, subtree } from '../values/valueService';
import { ownerLevel, type VariantDefinitionDb } from '../variants/db/variantsDatabase';
import { groupsByAttribute } from '../workspace/recordAccess';

/** A value to write, with what is shown there now. */
export type PlannedWrite = BulkRecord['values'][number] & { before: unknown };

export type PlannedSkip = {
  attributeId: string | null;
  locale: string;
  channel: string;
  reason: BulkSkipReason;
};

/** What the action does to one record, a selected one or one below it. */
export type RecordPlan = {
  entityId: string;
  writes: PlannedWrite[];
  skips: PlannedSkip[];
};

export const SKIP_MESSAGES: Record<BulkSkipReason, string> = {
  owned_upstream: 'The attribute is owned by another source',
  not_in_family: 'The attribute is not part of the family of the record',
  other_level:
    'The attribute is edited at another level; select the record there, or set it on every variant',
  overridden: 'The variant sets its own value, which is kept',
  axis: 'The attribute is an axis of the variants',
  forbidden: 'You do not have access to change this value',
  has_value: 'There is already a value',
  unchanged: 'Nothing changes',
  changed_since: 'The value has been changed since, so it is kept',
  missing: 'The record is gone or out of your reach'
};

type Shown = { value: unknown; source: string };

/**
 * Plans an action record by record. Reads the model once, so make a planner for each
 * transaction. The plan is what the preview shows and what the job writes.
 */
export const createPlanner = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  action: BulkAction
) => {
  const attributeIds =
    action.type === 'find_replace' ? action.attribute_ids : [action.attribute_id];
  const attributes: AttributeDb[] = [];
  for (const id of attributeIds) {
    const attribute = await db.attributes.getAttribute(workspace, id);
    if (attribute !== null) attributes.push(attribute);
  }
  const policies = await policiesByAttribute(db, workspace);
  const groups = await groupsByAttribute(db, workspace);
  const locales = action.type === 'fill_empty' ? await db.locales.listLocales(workspace) : [];
  const definitions = new Map<string, VariantDefinitionDb | null>();

  const definitionOf = async (entity: EntityDb) => {
    const id = entity.variant_definition_id;
    if (!id) return null;
    if (!definitions.has(id)) {
      definitions.set(id, await db.variants.getDefinition(workspace, id));
    }
    return definitions.get(id) ?? null;
  };

  const sourcesOf = (attribute: AttributeDb) => policies.get(attribute.id)?.sources ?? [UI_SOURCE];

  /** What the record shows at exactly this address, without fallback locales. */
  const shownAt = (
    chain: string[],
    candidates: ValueCandidateDb[],
    attribute: AttributeDb,
    locale: string,
    channel: string
  ): Shown | null => {
    const result = resolveValue({
      chain,
      candidates: candidates.filter(
        candidate =>
          candidate.attribute_id === attribute.id &&
          candidate.locale === locale &&
          candidate.channel === channel
      ),
      locale,
      channel,
      fallbacks: [],
      sources: sourcesOf(attribute)
    });
    return result && { value: result.value, source: result.from.source };
  };

  const load = async (entityId: string) => {
    const entity = await db.entities.getEntity(workspace, entityId);
    if (entity === null) return null;
    const rights = await recordRights(db, access, workspace, entityId, 'data.edit');
    const chain = await entityChain(db, workspace, entityId);
    return {
      entity,
      rights,
      chain,
      depth: chain.length - 1,
      definition: await definitionOf(entity),
      family: await familyAttributeIds(db, workspace, entityId),
      candidates: await db.values.listCandidates(workspace, chain)
    };
  };
  type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;

  const planValue = async (
    node: Loaded,
    action: Extract<BulkAction, { type: 'set' | 'fill_empty' }>,
    isRoot: boolean,
    plan: RecordPlan
  ) => {
    const attribute = attributes[0];
    if (!attribute) return;
    const locale = toStoredScope(action.locale);
    const channel = toStoredScope(action.channel);
    const { definition, depth } = node;
    const skip = (reason: BulkSkipReason) =>
      plan.skips.push({
        attributeId: attribute.id,
        locale: action.locale,
        channel: action.channel,
        reason
      });

    // Outside a variant tree, every record may hold every attribute
    const owner = definition ? ownerLevel(definition.levels, attribute.id) : depth;
    const isAxis = definition?.levels.some(level => level.axes.includes(attribute.id)) ?? false;
    const everyVariant = action.type === 'set' && action.include_overrides;
    if (depth < owner) return;
    if (depth > owner) {
      if (isAxis || !attribute.overridable) {
        if (isRoot) skip(isAxis ? 'axis' : 'other_level');
        return;
      }
      if (!everyVariant) {
        const overrides = node.candidates.some(
          candidate =>
            candidate.entity_id === node.entity.id &&
            candidate.attribute_id === attribute.id &&
            candidate.locale === locale &&
            candidate.channel === channel &&
            candidate.state === 'active'
        );
        if (overrides) skip('overridden');
        else if (isRoot) skip('other_level');
        return;
      }
    } else if (isAxis) {
      return skip('axis');
    }

    if (!node.family.has(attribute.id)) return skip('not_in_family');
    if (!isUiEditable(sourcesOf(attribute))) return skip('owned_upstream');
    const attributeGroups = groups.get(attribute.id) ?? [];
    if (!node.rights.value(locale, attributeGroups)) return skip('forbidden');

    let before: unknown = null;
    if (action.type === 'fill_empty') {
      const view = await recordRights(db, access, workspace, node.entity.id, 'data.view');
      const shown = resolveValue({
        chain: node.chain,
        candidates: node.candidates.filter(
          candidate =>
            candidate.attribute_id === attribute.id && view.value(candidate.locale, attributeGroups)
        ),
        locale,
        channel,
        locales,
        sources: sourcesOf(attribute)
      });
      if (shown !== null) return skip('has_value');
    } else {
      before = shownAt(node.chain, node.candidates, attribute, locale, channel)?.value ?? null;
    }

    plan.writes.push({
      attribute_id: attribute.id,
      locale: action.locale,
      channel: action.channel,
      value: action.value,
      before
    });
  };

  const planReplace = (
    node: Loaded,
    action: Extract<BulkAction, { type: 'find_replace' }>,
    plan: RecordPlan
  ) => {
    const locales = action.locales?.map(toStoredScope);
    const channels = action.channels?.map(toStoredScope);
    const own = node.candidates.filter(
      candidate => candidate.entity_id === node.entity.id && candidate.state === 'active'
    );
    for (const attribute of attributes) {
      const addresses = new Map(
        own
          .filter(
            candidate =>
              candidate.attribute_id === attribute.id &&
              // A value without a locale or channel is not narrowed by them
              (candidate.locale === '' || (locales?.includes(candidate.locale) ?? true)) &&
              (candidate.channel === '' || (channels?.includes(candidate.channel) ?? true))
          )
          .map(candidate => [`${candidate.locale}|${candidate.channel}`, candidate])
      );
      for (const { locale, channel } of addresses.values()) {
        const shown = shownAt(node.chain, node.candidates, attribute, locale, channel);
        if (typeof shown?.value !== 'string') continue;
        const replace = attribute.type === 'rich_text' ? findReplaceRichText : findReplace;
        const result = replace(shown.value, action.find, action.replace, {
          matchCase: action.match_case,
          wholeValue: action.whole_value
        });
        if (result === null) continue;
        const at = { locale: locale || '*', channel: channel || '*' };
        const skip = (reason: BulkSkipReason) =>
          plan.skips.push({ attributeId: attribute.id, ...at, reason });
        if (!node.family.has(attribute.id)) skip('not_in_family');
        else if (!isUiEditable(sourcesOf(attribute))) skip('owned_upstream');
        else if (node.definition?.levels.some(level => level.axes.includes(attribute.id))) {
          skip('axis');
        } else if (!node.rights.value(locale, groups.get(attribute.id) ?? [])) skip('forbidden');
        else {
          plan.writes.push({
            attribute_id: attribute.id,
            ...at,
            // As in the grid, emptying a hand set value removes it
            value: result === '' && shown.source === UI_SOURCE ? null : result,
            before: shown.value
          });
        }
      }
    }
  };

  return {
    /** The plans of a selected record and of everything below it, parents first. */
    async plan(selectedId: string): Promise<RecordPlan[]> {
      const gone: RecordPlan = {
        entityId: selectedId,
        writes: [],
        skips: [{ attributeId: null, locale: '*', channel: '*', reason: 'missing' }]
      };
      if ((await db.entities.getEntity(workspace, selectedId)) === null) return [gone];
      const view = await recordRights(db, access, workspace, selectedId, 'data.view');
      if (!view.record) return [gone];

      const plans: RecordPlan[] = [];
      for (const entityId of await subtree(db, workspace, selectedId)) {
        const node = await load(entityId);
        if (node === null) continue;
        const plan: RecordPlan = { entityId, writes: [], skips: [] };
        if (action.type === 'find_replace') planReplace(node, action, plan);
        else await planValue(node, action, entityId === selectedId, plan);
        plans.push(plan);
      }
      // "Edited at another level" only stands when nothing below the selected record is edited
      const reached = plans.some(
        plan => plan.writes.length > 0 || plan.skips.some(skip => skip.reason !== 'other_level')
      );
      if (reached) {
        for (const plan of plans) {
          plan.skips = plan.skips.filter(skip => skip.reason !== 'other_level');
        }
      }
      return plans;
    }
  };
};
