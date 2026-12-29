import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { aiSource, effectivePolicy, mayWrite } from '@hyllahq/api-types/attributeOwnership';
import type { ContentGeneration, ContentKind } from '@hyllahq/api-types/channelsContract';
import { type Access, authorize } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { channelScope } from '../channels/channelScope';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { familyAttributes } from '../records/bulkRead';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { resolveValue } from '../values/resolveValue';
import { ownerLevel } from '../variants/db/variantsDatabase';
import { groupsByAttribute } from '../workspace/recordAccess';

/** How many records are looked at together. */
export const CONTENT_PLAN_CHUNK = 500;

/**
 * - `empty`: can be generated
 * - `has_value`: there is a value, which is kept
 * - `awaiting_review`: empty, but an AI suggestion for it is open
 * - `unavailable`: the record does not take the value, or the user may not change it
 */
export type ContentState = 'empty' | 'has_value' | 'awaiting_review' | 'unavailable';

export type RecordContentPlan = {
  entityId: string;
  states: Partial<Record<ContentKind, ContentState>>;
  /** What the record shows through a fallback where a kind is empty */
  shown: Partial<Record<ContentKind, unknown>>;
};

export type ContentPlanOptions = {
  channel: ChannelDb;
  locale: string;
  kinds: readonly ContentKind[];
  generation: ContentGeneration;
  /** Whether a value shown through a fallback or from a parent counts as a value */
  keepFallbacks: boolean;
};

/** The attribute a channel's content of the kind is written to; undefined when it cannot be. */
export const contentAttribute = (
  attributes: readonly AttributeDb[],
  generation: ContentGeneration,
  kind: ContentKind
) => {
  const code = generation[kind]?.attribute;
  const attribute = attributes.find(candidate => candidate.code === code);
  const types = kind === 'bullets' ? ['rich_text'] : ['text', 'rich_text'];
  return attribute?.scopable && attribute.localizable && types.includes(attribute.type)
    ? attribute
    : undefined;
};

/**
 * Decides which content of a channel and locale is to be filled, for many records at a time. Reads
 * the model once, so make a planner for each run. The counts, samples and the job all use it.
 */
export const createContentPlanner = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  { channel, locale, kinds, generation, keepFallbacks }: ContentPlanOptions
) => {
  const [attributes, policies, groups, locales, definitions, allowedOf] = await Promise.all([
    db.attributes.listAttributes(workspace, false),
    policiesByAttribute(db, workspace),
    groupsByAttribute(db, workspace),
    db.locales.listLocales(workspace),
    db.variants.listDefinitions(workspace),
    familyAttributes(db, workspace)
  ]);
  const definitionById = new Map(definitions.map(definition => [definition.id, definition]));
  const targets = kinds.map(kind => ({
    kind,
    attribute: contentAttribute(attributes, generation, kind)
  }));
  const scope = { locale, catalog: '', channel: channel.code };
  const valueCatalog = channel.catalog_code ?? '';
  const sourcesOf = (id: string) => (policies.get(id) ?? effectivePolicy(null, [])).sources;

  /** Whether the attribute is edited at the entity's level of its variant tree. */
  const isAtLevel = (entity: EntityDb, depth: number, attribute: AttributeDb) => {
    const definition = definitionById.get(entity.variant_definition_id ?? '');
    if (!definition) return true;
    const owner = ownerLevel(definition.levels, attribute.id);
    const isAxis = definition.levels.some(level => level.axes.includes(attribute.id));
    return !isAxis && (owner === depth || (attribute.overridable && depth > owner));
  };

  const planChunk = async (ids: readonly string[]): Promise<RecordContentPlan[]> => {
    const entities = new Map<string, EntityDb>();
    let missing = [...new Set(ids)];
    while (missing.length > 0) {
      const found = await db.entities.getEntities(workspace, missing);
      for (const entity of found) entities.set(entity.id, entity);
      missing = [...new Set(found.flatMap(({ parent_id }) => parent_id ?? []))].filter(
        id => !entities.has(id)
      );
    }
    const chainOf = (id: string) => {
      const chain: string[] = [];
      let next: string | null | undefined = id;
      while (next && !chain.includes(next)) {
        chain.push(next);
        next = entities.get(next)?.parent_id;
      }
      return chain;
    };

    const wanted = new Set(targets.flatMap(({ attribute }) => attribute?.id ?? []));
    const candidates = new Map<string, ValueCandidateDb[]>();
    for (const candidate of await db.values.listCandidates(workspace, [...entities.keys()])) {
      if (!wanted.has(candidate.attribute_id)) continue;
      const held = candidates.get(candidate.entity_id) ?? [];
      held.push(candidate);
      candidates.set(candidate.entity_id, held);
    }
    const memberships = Map.groupBy(
      await db.catalogs.listEffectiveForEntities(workspace, ids),
      row => row.entity_id
    );
    const leftOutBy = await channelScope(db, channel, ids);
    const open = new Map<string, Set<string>>();
    for (const id of wanted) {
      open.set(
        id,
        new Set(
          await db.ai.listOpenProposalEntityIds(workspace, { attribute_id: id, ...scope }, ids)
        )
      );
    }

    const plan = (
      entity: EntityDb,
      attribute: AttributeDb
    ): { state: ContentState; shown?: unknown } => {
      const catalogs = (memberships.get(entity.id) ?? []).map(row => row.catalog_code);
      const attributeGroups = groups.get(attribute.id) ?? [];
      const readable = (at: string) =>
        authorize(access, 'data.view') ||
        authorize(access, 'data.view', { catalogs, locale: at, attributeGroups });
      const editable =
        authorize(access, 'data.edit') ||
        authorize(access, 'data.edit', { catalogs, locale, attributeGroups, valueCatalog });
      const chain = chainOf(entity.id);
      if (
        !editable ||
        !readable(locale) ||
        leftOutBy(entity.id, catalogs) !== null ||
        !allowedOf(entity).has(attribute.id) ||
        !mayWrite(sourcesOf(attribute.id), aiSource(BUILT_IN_AI_PROVIDER)) ||
        !isAtLevel(entity, chain.length - 1, attribute)
      ) {
        return { state: 'unavailable' };
      }
      const shown = resolveValue({
        chain,
        candidates: chain
          .flatMap(id => candidates.get(id) ?? [])
          .filter(
            candidate => candidate.attribute_id === attribute.id && readable(candidate.locale)
          ),
        locale,
        catalog: valueCatalog,
        channel: channel.code,
        locales,
        sources: sourcesOf(attribute.id)
      });
      const isOwn = shown?.from.locale === locale && shown.from.channel === channel.code;
      if (shown && (keepFallbacks || isOwn)) return { state: 'has_value' };
      return {
        state: open.get(attribute.id)?.has(entity.id) ? 'awaiting_review' : 'empty',
        shown: shown?.value
      };
    };

    return ids.map(entityId => {
      const entity = entities.get(entityId);
      const result: RecordContentPlan = { entityId, states: {}, shown: {} };
      for (const { kind, attribute } of targets) {
        const { state, shown } =
          entity && attribute ? plan(entity, attribute) : { state: 'unavailable' as const };
        result.states[kind] = state;
        if (shown !== undefined) result.shown[kind] = shown;
      }
      return result;
    });
  };

  return {
    /** The plan of each record, in the order given. */
    async plan(ids: readonly string[]): Promise<RecordContentPlan[]> {
      const plans: RecordContentPlan[] = [];
      for (let index = 0; index < ids.length; index += CONTENT_PLAN_CHUNK) {
        plans.push(...(await planChunk(ids.slice(index, index + CONTENT_PLAN_CHUNK))));
      }
      return plans;
    }
  };
};

/** The kinds of the plan that are to be filled. */
export const emptyKinds = ({ states }: RecordContentPlan, kinds: readonly ContentKind[]) =>
  kinds.filter(kind => states[kind] === 'empty');
