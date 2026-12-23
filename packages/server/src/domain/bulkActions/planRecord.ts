import { isUiEditable, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { BulkAction, BulkSkipReason } from '@hyllahq/api-types/bulkActionsContract';
import { findReplace, findReplaceRichText } from '@hyllahq/api-types/findReplace';
import type { Access } from '@hyllahq/api-types/permissions';
import type { BulkRecord } from '@hyllahq/api-types/recordsContract';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { writeValues } from '../records/bulkWrite';
import { recordRights, toStoredScope } from '../transfers/transferSupport';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { resolveValue } from '../values/resolveValue';
import { effectiveCatalog, sameScope, scopeKey, type ValueScope } from '../values/valueScope';
import { entityChain, familyAttributeIds, subtree } from '../values/valueService';
import { ownerLevel, type VariantDefinitionDb } from '../variants/db/variantsDatabase';
import { groupsByAttribute } from '../workspace/recordAccess';

/** A value to write, with what is shown there now. */
export type PlannedWrite = BulkRecord['values'][number] & { before: unknown };

export type PlannedSkip = {
  attributeId: string | null;
  locale: string;
  catalog: string;
  channel: string;
  reason: BulkSkipReason;
};

/** What the action does to one record, a selected one or one below it. */
export type RecordPlan = {
  entityId: string;
  writes: PlannedWrite[];
  /** What the change policy has the user propose instead of writing */
  proposals: PlannedWrite[];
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
  missing: 'The record is gone or out of your reach',
  must_propose: 'Changes to this value must be proposed for review'
};

/** The planned values that would change the record; refused as a write of them would be. */
export const changing = async (
  db: DatabaseAdapter,
  writer: { workspaceId: string; actor: string },
  entityId: string,
  planned: readonly PlannedWrite[]
): Promise<PlannedWrite[]> => {
  if (planned.length === 0) return [];
  const { changes = [] } = await writeValues(db, writer, entityId, [...planned], true);
  return planned.filter(value =>
    changes.some(change => change.attribute_id === value.attribute_id && sameScope(change, value))
  );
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
    scope: ValueScope
  ): Shown | null => {
    const result = resolveValue({
      chain,
      candidates: candidates.filter(
        candidate => candidate.attribute_id === attribute.id && sameScope(candidate, scope)
      ),
      ...scope,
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
    const scope: ValueScope = {
      locale: toStoredScope(action.locale),
      catalog: toStoredScope(action.catalog),
      channel: toStoredScope(action.channel)
    };
    const { definition, depth } = node;
    const skip = (reason: BulkSkipReason) =>
      plan.skips.push({
        attributeId: attribute.id,
        locale: action.locale,
        catalog: action.catalog,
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
            sameScope(candidate, scope) &&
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
    const proposed = node.rights.proposes(scope, attributeGroups);
    if (!proposed && !node.rights.value(scope, attributeGroups)) return skip('forbidden');

    let before: unknown = null;
    if (action.type === 'fill_empty') {
      const view = await recordRights(db, access, workspace, node.entity.id, 'data.view');
      const shown = resolveValue({
        chain: node.chain,
        candidates: node.candidates.filter(
          candidate =>
            candidate.attribute_id === attribute.id && view.value(candidate, attributeGroups)
        ),
        ...scope,
        catalog: await effectiveCatalog(db, workspace, scope),
        locales,
        sources: sourcesOf(attribute)
      });
      if (shown !== null) return skip('has_value');
    } else {
      before = shownAt(node.chain, node.candidates, attribute, scope)?.value ?? null;
    }

    (proposed ? plan.proposals : plan.writes).push({
      attribute_id: attribute.id,
      locale: action.locale,
      catalog: action.catalog,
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
    // Naming some catalogs or channels leaves out the rest of both
    const [catalogs, channels] = [action.catalogs, action.channels].map(codes =>
      codes?.map(toStoredScope)
    );
    const inScope = ({ catalog, channel }: ValueScope) => {
      if (catalogs === undefined && channels === undefined) return true;
      if (catalog !== '') return catalogs?.includes(catalog) ?? false;
      if (channel !== '') return channels?.includes(channel) ?? false;
      return (catalogs?.includes('') ?? false) || (channels?.includes('') ?? false);
    };
    const own = node.candidates.filter(
      candidate => candidate.entity_id === node.entity.id && candidate.state === 'active'
    );
    for (const attribute of attributes) {
      const addresses = new Map(
        own
          .filter(
            candidate =>
              candidate.attribute_id === attribute.id &&
              (candidate.locale === '' || (locales?.includes(candidate.locale) ?? true)) &&
              ((!attribute.scopable && candidate.catalog === '' && candidate.channel === '') ||
                inScope(candidate))
          )
          .map(candidate => [scopeKey(candidate), candidate])
      );
      for (const { locale, catalog, channel } of addresses.values()) {
        const scope = { locale, catalog, channel };
        const shown = shownAt(node.chain, node.candidates, attribute, scope);
        if (typeof shown?.value !== 'string') continue;
        const replace = attribute.type === 'rich_text' ? findReplaceRichText : findReplace;
        const result = replace(shown.value, action.find, action.replace, {
          matchCase: action.match_case,
          wholeValue: action.whole_value
        });
        if (result === null) continue;
        const at = { locale: locale || '*', catalog: catalog || '*', channel: channel || '*' };
        const skip = (reason: BulkSkipReason) =>
          plan.skips.push({ attributeId: attribute.id, ...at, reason });
        const attributeGroups = groups.get(attribute.id) ?? [];
        const proposed = node.rights.proposes(scope, attributeGroups);
        if (!node.family.has(attribute.id)) skip('not_in_family');
        else if (!isUiEditable(sourcesOf(attribute))) skip('owned_upstream');
        else if (node.definition?.levels.some(level => level.axes.includes(attribute.id))) {
          skip('axis');
        } else if (!proposed && !node.rights.value(scope, attributeGroups)) skip('forbidden');
        else {
          (proposed ? plan.proposals : plan.writes).push({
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
        proposals: [],
        skips: [{ attributeId: null, locale: '*', catalog: '*', channel: '*', reason: 'missing' }]
      };
      if ((await db.entities.getEntity(workspace, selectedId)) === null) return [gone];
      const view = await recordRights(db, access, workspace, selectedId, 'data.view');
      if (!view.record) return [gone];

      const plans: RecordPlan[] = [];
      for (const entityId of await subtree(db, workspace, selectedId)) {
        const node = await load(entityId);
        if (node === null) continue;
        const plan: RecordPlan = { entityId, writes: [], proposals: [], skips: [] };
        if (action.type === 'find_replace') planReplace(node, action, plan);
        else await planValue(node, action, entityId === selectedId, plan);
        plans.push(plan);
      }
      // "Edited at another level" only stands when nothing below the selected record is edited
      const reached = plans.some(
        plan =>
          plan.writes.length > 0 ||
          plan.proposals.length > 0 ||
          plan.skips.some(skip => skip.reason !== 'other_level')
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
