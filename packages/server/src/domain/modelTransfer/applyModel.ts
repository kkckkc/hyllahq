import { markReadinessStale } from '../readiness/markStale';
import type {
  ModelDocument,
  ModelImportReport,
  ModelCatalogCriterion,
  ModelItem,
  ModelSection
} from '@hyllahq/api-types/modelTransferContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { deferRefreshes, type Refresh } from '../../utils/deferredRefresh';
import { reconcileAll } from '../categories/smartCategories';
import { familyHiddenAttributeIdsOf, hiddenAttributeIdsOf } from '../entities/attributeSets';
import { refreshAllCompleteness } from '../completeness/completenessService';
import { markQualityStale } from '../quality/markStale';
import { rebuildAllProjections } from '../values/valueService';
import {
  canonicalize,
  diffModel,
  duplicates,
  itemKeys,
  keyed,
  type ModelProblem,
  type PlannedChange,
  reconcile
} from './diffModel';
import {
  catalogFilterFromCodes,
  filterFromCodes,
  filterOfOldItem,
  recordFilterFromCodes,
  ruleActionsOfItem
} from './filterCodes';
import { leaveOutRecordCriteria, missingReferences } from './modelCriteria';
import type { AssetRequirementKey } from '../requirements/db/requirementsDatabase';
import { criterionItems, exportModel } from './exportModel';
import { createModelApi, type ModelApi } from './modelApi';

type ValueLoss = ModelImportReport['value_losses'][number];

// Databases and incoming documents can list object keys in different orders.
const sortKeys = (_key: string, value: unknown) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)))
    : value;

/** What one step works with: the adapter of its savepoint and the API on top of it. */
type Scope = {
  db: DatabaseAdapter;
  api: ModelApi;
  lose: (count: number) => void;
};

type Step = {
  section: ModelSection;
  key: string;
  run: (scope: Scope) => Promise<unknown>;
};

class Problem extends Error {}

const missing = (what: string, code: string) => new Problem(`${what} '${code}' was not found`);

/** Why a step failed, in words for the report; anything unexpected is not caught. */
const messageOf = (error: unknown) => {
  if (error instanceof Problem) return error.message;
  if (error instanceof ORPCError) {
    const { issues } = (error.data ?? {}) as { issues?: { message: string }[] };
    return issues ? issues.map(issue => issue.message).join('; ') : error.message;
  }
  if (error instanceof DatabaseError) {
    return error.code === 'unique'
      ? 'It clashes with something that already has this code'
      : 'Something else still refers to it, or it refers to something that is missing';
  }
  throw error;
};

/** Looks up by code what the API names by id. */
const createLookup = (db: DatabaseAdapter, workspace: string) => {
  const attribute = async (code: string) =>
    (await db.attributes.listAttributes(workspace, true)).find(a => a.code === code);
  const group = async (code: string) =>
    (await db.attributes.listGroups(workspace)).find(g => g.code === code);
  const entityType = async (code: string) =>
    (await db.entities.getEntityTypeByCode(workspace, code)) ?? undefined;
  const family = async (type: string, code: string) => {
    const owner = await entityType(type);
    return (
      owner && (await db.entities.listFamilies(workspace, owner.id)).find(f => f.code === code)
    );
  };
  const required = async <T>(found: Promise<T | undefined | null>, what: string, code: string) => {
    const value = await found;
    if (value === undefined || value === null) throw missing(what, code);
    return value;
  };
  return {
    attribute,
    group,
    entityType,
    family,
    attributeId: async (code: string) => (await required(attribute(code), 'Attribute', code)).id,
    attributeIds: async (codes: readonly string[]) => {
      const byCode = new Map(
        (await db.attributes.listAttributes(workspace, true)).map(a => [a.code, a.id])
      );
      return codes.map(code => {
        const id = byCode.get(code);
        if (id === undefined) throw missing('Attribute', code);
        return id;
      });
    },
    groupIds: async (codes: readonly string[]) => {
      const byCode = new Map((await db.attributes.listGroups(workspace)).map(g => [g.code, g.id]));
      return codes.map(code => {
        const id = byCode.get(code);
        if (id === undefined) throw missing('Attribute group', code);
        return id;
      });
    },
    typeId: async (code: string) => (await required(entityType(code), 'Entity type', code)).id,
    familyId: async (type: string, code: string) =>
      (await required(family(type, code), 'Family', `${type}/${code}`)).id
  };
};

const scopeInput = async (
  db: DatabaseAdapter,
  workspace: string,
  scope: ModelItem<'attributes'>['scope']
) => {
  const lookup = createLookup(db, workspace);
  if (scope.kind === 'entity_type') {
    return { kind: scope.kind, id: await lookup.typeId(scope.code) };
  }
  if (scope.kind === 'family') {
    return { kind: scope.kind, id: await lookup.familyId(scope.entity_type, scope.code) };
  }
  return scope.kind === 'plugin' ? { kind: scope.kind, id: scope.code } : { kind: scope.kind };
};

/** Whether the translations of a name are those of the document, which may leave them out. */
const sameLabels = (
  mine: { labels: Readonly<Record<string, string>> },
  item: { labels?: Readonly<Record<string, string>> | undefined }
) => item.labels === undefined || isDeepStrictEqual(mine.labels, item.labels);

const SCOPE_WIDTH = { family: 0, entity_type: 1, global: 2, plugin: 3 } as const;

/** Depth of a category under its root, as the document has it, so that parents come first. */
const depthOf = (categories: Map<string, ModelItem<'categories'>>, key: string) => {
  const seen = new Set<string>();
  let item = categories.get(key);
  while (item?.parent && !seen.has(item.parent)) {
    seen.add(item.parent);
    item = categories.get(`${item.tree}/${item.parent}`);
  }
  return seen.size;
};

type PlanInput = {
  workspace: string;
  current: ModelDocument;
  target: ModelDocument;
  changes: PlannedChange[];
  remove: boolean;
  /** Ids of what has no code, by key, as they were before the import */
  criterionIds: Map<string, string>;
  wordIds: Map<string, string>;
};

/** The writes that make the workspace match, in an order that satisfies the references. */
const planSteps = ({
  workspace,
  current,
  target,
  changes,
  remove,
  criterionIds,
  wordIds
}: PlanInput): Step[] => {
  const steps: Step[] = [];

  const upserts = <S extends ModelSection>(
    section: S,
    run: (scope: Scope, item: ModelItem<S>, key: string) => Promise<unknown>,
    order?: (a: string, b: string) => number
  ) => {
    const items = keyed(target, section);
    const keys = changes
      .filter(change => change.section === section && change.action !== 'remove')
      .map(change => change.key);
    if (order) keys.sort(order);
    for (const key of keys) {
      steps.push({ section, key, run: scope => run(scope, items.get(key)!, key) });
    }
  };

  const removals = <S extends ModelSection>(
    section: S,
    run: (scope: Scope, item: ModelItem<S>, key: string) => Promise<unknown>,
    order?: (a: string, b: string) => number
  ) => {
    if (!remove) return;
    const items = keyed(current, section);
    const keys = changes
      .filter(c => c.section === section && c.action === 'remove' && !c.skip)
      .map(change => change.key);
    if (order) keys.sort(order);
    for (const key of keys) {
      steps.push({ section, key, run: scope => run(scope, items.get(key)!, key) });
    }
  };

  upserts('catalogs', async ({ db, api }, item) => {
    if (await db.catalogs.getCatalog(workspace, item.code)) {
      await api.catalogs.update({ workspace, catalog: item.code, label: item.label });
    } else await api.catalogs.create({ workspace, code: item.code, label: item.label });
  });

  // Fallbacks are set once all locales exist, after those that change have been let go of
  upserts('locales', async ({ db, api }, item) => {
    if (await db.locales.getLocale(workspace, item.code)) return;
    await api.locales.create({
      workspace,
      code: item.code,
      label: item.label,
      fallback_code: null
    });
  });
  // Before the one it replaces can be switched off, and before the names that are in it
  upserts('locales', async ({ api }, item) => {
    if (!item.is_model_language) return;
    await api.locales.update({
      workspace,
      locale: item.code,
      enabled: item.enabled,
      is_model_language: true
    });
  });
  upserts('locales', async ({ db, api }, item) => {
    const mine = await db.locales.getLocale(workspace, item.code);
    await api.locales.update({
      workspace,
      locale: item.code,
      label: item.label,
      enabled: item.enabled,
      review_translations: item.review_translations,
      ...(mine && mine.fallback_code !== item.fallback_code ? { fallback_code: null } : {})
    });
  });
  upserts('locales', async ({ api }, item) => {
    if (item.fallback_code !== null) {
      await api.locales.update({
        workspace,
        locale: item.code,
        fallback_code: item.fallback_code
      });
    }
  });

  // Once its locales exist, and before the channels that follow it
  const mineCatalogs = keyed(current, 'catalogs');
  upserts('catalogs', async ({ api }, item) => {
    const marketOf = (catalog: ModelItem<'catalogs'> | undefined) => ({
      country: catalog?.country ?? null,
      size_system: catalog?.size_system ?? null,
      locale_codes: catalog?.locales ?? [],
      currency_codes: catalog?.currencies ?? []
    });
    const market = marketOf(item);
    if (isDeepStrictEqual(market, marketOf(mineCatalogs.get(item.code)))) return;
    await api.catalogs.update({ workspace, catalog: item.code, ...market });
  });

  // Types and families start without groups, as attributes and groups can be local to them
  upserts('entity_types', async ({ db, api }, item) => {
    const mine = await createLookup(db, workspace).entityType(item.code);
    if (!mine) {
      await api.entityTypes.create({
        workspace,
        code: item.code,
        label: item.label,
        labels: item.labels,
        icon: item.icon,
        can_be_categorized: item.can_be_categorized,
        sort_order: item.sort_order
      });
    } else if (
      mine.label !== item.label ||
      !sameLabels(mine, item) ||
      mine.sort_order !== item.sort_order ||
      (item.icon !== undefined && mine.icon !== item.icon) ||
      (item.can_be_categorized !== undefined && mine.can_be_categorized !== item.can_be_categorized)
    ) {
      await api.entityTypes.update({
        workspace,
        id: mine.id,
        label: item.label,
        labels: item.labels,
        icon: item.icon,
        can_be_categorized: item.can_be_categorized,
        sort_order: item.sort_order
      });
    }
  });
  upserts('families', async ({ db, api }, item) => {
    const lookup = createLookup(db, workspace);
    const entity_type_id = await lookup.typeId(item.entity_type);
    const mine = await lookup.family(item.entity_type, item.code);
    if (!mine) {
      await api.families.create({
        workspace,
        entity_type_id,
        code: item.code,
        label: item.label,
        labels: item.labels,
        sort_order: item.sort_order
      });
    } else if (
      mine.label !== item.label ||
      !sameLabels(mine, item) ||
      mine.sort_order !== item.sort_order
    ) {
      await api.families.update({
        workspace,
        id: mine.id,
        label: item.label,
        labels: item.labels,
        sort_order: item.sort_order
      });
    }
  });

  upserts('attribute_groups', async ({ db, api }, item) => {
    const mine = await createLookup(db, workspace).group(item.code);
    const scope = await scopeInput(db, workspace, item.scope);
    if (!mine) {
      await api.attributeGroups.create({
        workspace,
        code: item.code,
        label: item.label,
        labels: item.labels,
        scope,
        sort_order: item.sort_order,
        sources: item.sources
      });
      return;
    }
    if (
      mine.label !== item.label ||
      !sameLabels(mine, item) ||
      mine.sort_order !== item.sort_order ||
      !isDeepStrictEqual(mine.sources, item.sources)
    ) {
      await api.attributeGroups.update({
        workspace,
        id: mine.id,
        label: item.label,
        labels: item.labels,
        sort_order: item.sort_order,
        sources: item.sources
      });
    }
    if (mine.scope_kind !== scope.kind || mine.scope_id !== ('id' in scope ? scope.id : null)) {
      const widen = SCOPE_WIDTH[scope.kind] > SCOPE_WIDTH[mine.scope_kind];
      await api.attributeGroups[widen ? 'promote' : 'demote']({
        workspace,
        id: mine.id,
        to: scope
      });
    }
  });

  // Cleared before the attributes and identifier types it holds in place change, and set after
  const typesBefore = keyed(current, 'entity_types');
  const primaryChanges = (item: ModelItem<'entity_types'>, key: string) =>
    !isDeepStrictEqual(
      item.primary_identifier ?? null,
      typesBefore.get(key)?.primary_identifier ?? null
    );
  upserts('entity_types', async ({ db, api }, item, key) => {
    if (!typesBefore.get(key)?.primary_identifier || !primaryChanges(item, key)) return;
    const id = await createLookup(db, workspace).typeId(item.code);
    await api.entityTypes.setPrimaryIdentifier({ workspace, id, primary_identifier: null });
  });
  const titleChanges = (item: ModelItem<'entity_types'>, key: string) =>
    (item.title_attribute ?? null) !== (typesBefore.get(key)?.title_attribute ?? null);
  upserts('entity_types', async ({ db, api }, item, key) => {
    if (!typesBefore.get(key)?.title_attribute || !titleChanges(item, key)) return;
    const id = await createLookup(db, workspace).typeId(item.code);
    await api.entityTypes.setTitleAttribute({ workspace, id, title_attribute_id: null });
  });
  // Shown before anything can use them again; see the end for what is hidden
  upserts('entity_types', async ({ db, api }, item, key) => {
    const before = typesBefore.get(key)?.hidden_attributes ?? [];
    const kept = before.filter(code => item.hidden_attributes?.includes(code) ?? true);
    if (item.plugin !== null || kept.length === before.length) return;
    const lookup = createLookup(db, workspace);
    await api.entityTypes.setHiddenAttributes({
      workspace,
      id: await lookup.typeId(item.code),
      hidden_attribute_ids: await lookup.attributeIds(kept)
    });
  });
  const familiesBefore = keyed(current, 'families');
  upserts('families', async ({ db, api }, item, key) => {
    const before = familiesBefore.get(key)?.hidden_attributes ?? [];
    const kept = before.filter(code => item.hidden_attributes?.includes(code) ?? true);
    if (kept.length === before.length) return;
    const lookup = createLookup(db, workspace);
    await api.families.setHiddenAttributes({
      workspace,
      id: await lookup.familyId(item.entity_type, item.code),
      hidden_attribute_ids: await lookup.attributeIds(kept)
    });
  });
  upserts('attributes', async ({ db, api, lose }, item) => {
    const lookup = createLookup(db, workspace);
    const mine = await lookup.attribute(item.code);
    const group_ids = await lookup.groupIds(item.groups);
    const scope = await scopeInput(db, workspace, item.scope);
    const definition = {
      label: item.label,
      labels: item.labels,
      description: item.description,
      localizable: item.localizable,
      scopable: item.scopable,
      key_attribute: item.key_attribute,
      overridable: item.overridable,
      sources: item.sources,
      sort_order: item.sort_order
    };
    if (!mine) {
      const created = await api.attributes.create({
        workspace,
        code: item.code,
        type: item.type,
        config: item.config,
        scope,
        group_ids,
        ...definition
      } as Parameters<ModelApi['attributes']['create']>[0]);
      if (item.archived) {
        await api.attributes.update({ workspace, id: created.id, archived: true });
      }
      return;
    }
    // A plugin's attribute only takes what an admin decides about it, its own groups
    if (mine.scope_kind === 'plugin') {
      await api.attributes.update({ workspace, id: mine.id, group_ids });
      return;
    }
    if (
      mine.type !== item.type ||
      mine.localizable !== item.localizable ||
      mine.scopable !== item.scopable
    ) {
      const report = await api.attributes.applyMigration({
        workspace,
        id: mine.id,
        type: item.type as Parameters<ModelApi['attributes']['applyMigration']>[0]['type'],
        config: item.config,
        localizable: item.localizable,
        scopable: item.scopable,
        discard_incompatible: true
      });
      if (!report.applied) {
        throw new Problem(
          report.problems
            .filter(problem => problem.kind === 'blocked')
            .map(problem => problem.message)
            .join('; ')
        );
      }
      lose(report.problems.length);
    }
    await api.attributes.update({
      workspace,
      id: mine.id,
      ...definition,
      config: item.config,
      group_ids,
      archived: item.archived
    });
    if (mine.scope_kind !== scope.kind || mine.scope_id !== ('id' in scope ? scope.id : null)) {
      const widen = SCOPE_WIDTH[scope.kind] > SCOPE_WIDTH[mine.scope_kind];
      await api.attributes[widen ? 'promote' : 'demote']({ workspace, id: mine.id, to: scope });
    }
  });

  // Before the import sources, which can only create records with identifiers their type takes
  upserts('entity_types', async ({ db, api }, item) => {
    if (item.plugin !== null || item.identifier_types === undefined) return;
    const entity_type_id = await createLookup(db, workspace).typeId(item.code);
    const stored = await db.entities.listIdentifierTypes(workspace, entity_type_id);
    const wanted = new Set(item.identifier_types.map(({ code }) => code));
    for (const type of item.identifier_types) {
      const mine = stored.find(({ code }) => code === type.code);
      if (!mine) await api.identifierTypes.create({ workspace, entity_type_id, ...type });
      else if (mine.label !== type.label || mine.format !== type.format) {
        await api.identifierTypes.update({ workspace, entity_type_id, ...type });
      }
    }
    for (const { code } of stored) {
      if (!wanted.has(code)) {
        await api.identifierTypes.delete({ workspace, entity_type_id, code });
      }
    }
  });
  upserts('entity_types', async ({ db, api }, item, key) => {
    const wanted = item.primary_identifier;
    if (!wanted || !primaryChanges(item, key)) return;
    const lookup = createLookup(db, workspace);
    await api.entityTypes.setPrimaryIdentifier({
      workspace,
      id: await lookup.typeId(item.code),
      primary_identifier:
        wanted.kind === 'attribute'
          ? { kind: 'attribute', attribute_id: await lookup.attributeId(wanted.attribute) }
          : wanted
    });
  });
  upserts('entity_types', async ({ db, api }, item, key) => {
    if (!item.title_attribute || !titleChanges(item, key)) return;
    const lookup = createLookup(db, workspace);
    await api.entityTypes.setTitleAttribute({
      workspace,
      id: await lookup.typeId(item.code),
      title_attribute_id: await lookup.attributeId(item.title_attribute)
    });
  });
  upserts('entity_types', async ({ db, api }, item) => {
    // Plugin types keep the groups the plugin gave them
    if (item.plugin !== null) return;
    const lookup = createLookup(db, workspace);
    await api.entityTypes.update({
      workspace,
      id: await lookup.typeId(item.code),
      base_group_ids: await lookup.groupIds(item.base_groups)
    });
  });
  upserts('families', async ({ db, api }, item) => {
    const lookup = createLookup(db, workspace);
    await api.families.update({
      workspace,
      id: await lookup.familyId(item.entity_type, item.code),
      group_ids: await lookup.groupIds(item.groups)
    });
  });

  upserts('variant_definitions', async ({ db, api, lose }, item) => {
    const lookup = createLookup(db, workspace);
    const family_id = await lookup.familyId(item.entity_type, item.family);
    const levels = await Promise.all(
      item.levels.map(async level => ({
        axes: await lookup.attributeIds(level.axes),
        attributes: await lookup.attributeIds(level.attributes)
      }))
    );
    const mine = (await db.variants.listDefinitions(workspace, family_id)).find(
      definition => definition.code === item.code
    );
    if (!mine) {
      await api.variantDefinitions.create({
        workspace,
        family_id,
        code: item.code,
        label: item.label,
        levels
      });
      return;
    }
    if (!isDeepStrictEqual(mine.levels, levels)) {
      const report = await api.variantDefinitions.applyMigration({
        workspace,
        id: mine.id,
        levels,
        discard_misplaced_values: true
      });
      if (!report.applied) {
        throw new Problem([...new Set(report.problems.map(p => p.message))].join('; '));
      }
      lose(report.problems.length);
    }
    if (mine.label !== item.label) {
      await api.variantDefinitions.update({ workspace, id: mine.id, label: item.label });
    }
  });

  upserts('category_trees', async ({ db, api }, item) => {
    const mine = await db.categories.getTree(workspace, item.code);
    if (!mine) {
      await api.categoryTrees.create({
        workspace,
        code: item.code,
        label: item.label,
        kind: item.kind,
        catalog_code: item.catalog,
        source: item.source
      });
      return;
    }
    if (mine.source !== item.source) {
      throw new Problem('A category tree cannot become, or stop being, an imported taxonomy');
    }
    if (mine.kind !== item.kind) throw new Problem('The kind of a category tree cannot change');
    await api.categoryTrees.update({
      workspace,
      tree: item.code,
      label: item.label,
      catalog_code: item.catalog
    });
  });

  const categories = keyed(target, 'categories');
  const findCategory = async (db: DatabaseAdapter, tree: string, code: string) =>
    (await db.categories.listCategories(workspace, tree)).find(c => c.code === code);
  upserts(
    'categories',
    async ({ db, api }, item) => {
      const parent = item.parent && (await findCategory(db, item.tree, item.parent));
      if (item.parent && !parent) throw missing('Parent category', item.parent);
      const parent_id = parent ? parent.id : null;
      const mine = await findCategory(db, item.tree, item.code);
      if (!mine) {
        await api.categories.create({
          workspace,
          tree: item.tree,
          code: item.code,
          label: item.label,
          parent_id,
          sort_order: item.sort_order
        });
        return;
      }
      if (mine.parent_id !== parent_id) {
        await api.categories.move({ workspace, id: mine.id, parent_id });
      }
      if (mine.label !== item.label || mine.sort_order !== item.sort_order) {
        await api.categories.update({
          workspace,
          id: mine.id,
          label: item.label,
          sort_order: item.sort_order
        });
      }
    },
    (a, b) => depthOf(categories, a) - depthOf(categories, b)
  );

  upserts('channels', async ({ db, api }, item) => {
    const lookup = createLookup(db, workspace);
    const definition = {
      label: item.label,
      catalog_code: item.catalog,
      locale_codes: item.locales,
      category_trees: item.category_trees.map(link => ({ tree_code: link.tree, role: link.role })),
      requires_category: item.requires_category,
      syndication_level: item.syndication_level,
      currency_codes: item.currencies,
      attribute_mappings: await Promise.all(
        item.mappings.map(async ({ attribute, ...mapping }) => ({
          ...mapping,
          attribute_id: await lookup.attributeId(attribute)
        }))
      ),
      templates: item.templates,
      content_generation: item.content_generation
    };
    const mine = keyed(current, 'channels').get(item.code);
    if (!mine) await api.channels.create({ workspace, code: item.code, ...definition });
    else if (!isDeepStrictEqual({ ...mine, assets: undefined }, { ...item, assets: undefined })) {
      await api.channels.update({ workspace, channel: item.code, ...definition });
    }
  });

  const roleDefinition = (item: ModelItem<'asset_roles'>) => ({
    label: item.label,
    kinds: item.kinds,
    single: item.single,
    alt_required: item.alt_required
  });
  // Demotions are cleared first and set last, so that roles can change in any order
  upserts('category_mappings', async ({ db, api }, item) => {
    const source = await findCategory(db, item.tree, item.category);
    if (!source) throw missing('Category', item.category);
    const target = (await db.categories.listCategories(workspace, item.target_tree)).find(
      category => category.external_id === item.target && category.retired_at === null
    );
    // The taxonomy is imported separately, so it may not be here yet
    if (!target) return;
    await api.categoryMappings.set({
      workspace,
      id: source.id,
      tree: item.target_tree,
      target_id: target.id
    });
  });
  upserts('navigation_mappings', async ({ db, api }, item) => {
    const source = await findCategory(db, item.tree, item.category);
    if (!source) throw missing('Category', item.category);
    const byCode = new Map(
      (await db.categories.listCategories(workspace, item.target_tree)).map(c => [c.code, c.id])
    );
    await api.categoryMappings.setNavigation({
      workspace,
      id: source.id,
      tree: item.target_tree,
      target_ids: item.targets.map(code => {
        const id = byCode.get(code);
        if (id === undefined) throw missing('Category', code);
        return id;
      })
    });
  });

  upserts('asset_roles', async ({ db, api }, item) => {
    const mine = await db.assetLinks.getRole(workspace, item.code);
    if (mine && mine.demote_to !== null && mine.demote_to !== item.demote_to) {
      await api.assetRoles.update({ workspace, role: item.code, demote_to: null });
    }
  });
  upserts('asset_roles', async ({ db, api }, item) => {
    if (!(await db.assetLinks.getRole(workspace, item.code))) {
      await api.assetRoles.create({ workspace, code: item.code, ...roleDefinition(item) });
    }
    await api.assetRoles.update({
      workspace,
      role: item.code,
      ...roleDefinition(item),
      sort_order: item.sort_order
    });
  });
  upserts('asset_roles', async ({ api }, item) => {
    if (item.demote_to !== null) {
      await api.assetRoles.update({ workspace, role: item.code, demote_to: item.demote_to });
    }
  });

  // After the asset roles they name. Plugin types keep the receiving workspace's assignments.
  upserts('entity_types', async ({ db, api }, item) => {
    if (item.plugin !== null || item.asset_roles === undefined) return;
    const mine = await createLookup(db, workspace).entityType(item.code);
    if (!mine || isDeepStrictEqual(mine.asset_roles, item.asset_roles)) return;
    await api.entityTypes.update({ workspace, id: mine.id, asset_roles: item.asset_roles });
  });

  // After the asset roles that their rules name
  upserts('channels', async ({ api }, item) => {
    const mine = await api.channelAssets.get({ workspace, channel: item.code });
    const { channel: _channel, ...assets } = mine;
    if (!isDeepStrictEqual(assets, item.assets)) {
      await api.channelAssets.put({ workspace, channel: item.code, ...item.assets });
    }
  });

  const requirementsOf = async (
    db: DatabaseAdapter,
    owner: string,
    wanted: ModelItem<'families'>['requirements']
  ) => {
    const lookup = createLookup(db, workspace);
    const requirements = await Promise.all(
      wanted.map(async r => ({
        channel: r.channel,
        attribute_id: await lookup.attributeId(r.attribute)
      }))
    );
    const key = (r: { channel: string; attribute_id: string }) => `${r.channel}/${r.attribute_id}`;
    const stored = (await db.requirements.listRequirements(workspace)).filter(
      r => r.owner_id === owner
    );
    const same = isDeepStrictEqual(new Set(stored.map(key)), new Set(requirements.map(key)));
    return same ? null : requirements;
  };
  upserts('entity_types', async ({ db, api }, item) => {
    if (item.plugin !== null) return;
    const id = await createLookup(db, workspace).typeId(item.code);
    const requirements = await requirementsOf(db, id, item.requirements);
    if (requirements) await api.requirements.setForEntityType({ workspace, id, requirements });
  });
  upserts('families', async ({ db, api }, item) => {
    const id = await createLookup(db, workspace).familyId(item.entity_type, item.code);
    const requirements = await requirementsOf(db, id, item.requirements);
    if (requirements) await api.requirements.setForFamily({ workspace, id, requirements });
  });

  // After the asset roles that each type accepts; a family's are told apart from its type's
  const assetRequirementsOf = async (
    db: DatabaseAdapter,
    owner: string,
    wanted: ModelItem<'families'>['asset_requirements']
  ) => {
    if (wanted === undefined) return null;
    const key = (r: AssetRequirementKey) =>
      JSON.stringify([r.channel, r.role_code, r.kind, r.min_count, r.blocking]);
    const stored = (await db.requirements.listAssetRequirements(workspace)).filter(
      r => r.owner_id === owner
    );
    return isDeepStrictEqual(new Set(stored.map(key)), new Set(wanted.map(key))) ? null : wanted;
  };
  upserts('entity_types', async ({ db, api }, item) => {
    if (item.plugin !== null) return;
    const id = await createLookup(db, workspace).typeId(item.code);
    const requirements = await assetRequirementsOf(db, id, item.asset_requirements);
    if (requirements)
      await api.requirements.setAssetsForEntityType({ workspace, id, requirements });
  });
  upserts('families', async ({ db, api }, item) => {
    const id = await createLookup(db, workspace).familyId(item.entity_type, item.code);
    const requirements = await assetRequirementsOf(db, id, item.asset_requirements);
    if (requirements) await api.requirements.setAssetsForFamily({ workspace, id, requirements });
  });

  upserts('relation_types', async ({ db, api }, item) => {
    const mine = await db.relations.getType(workspace, item.code);
    const type = {
      label: item.label,
      source_label: item.source_label,
      target_label: item.target_label,
      source_entity_types: item.source_entity_types,
      target_entity_types: item.target_entity_types,
      fields: item.fields,
      unique_endpoint_pair: item.unique_endpoint_pair,
      acyclic: item.acyclic
    };
    if (!mine) await api.relationTypes.create({ workspace, code: item.code, ...type });
    await api.relationTypes.update({
      workspace,
      type: item.code,
      ...type,
      sort_order: item.sort_order
    });
  });

  upserts('quality_criteria', async ({ db, api }, item, key) => {
    const lookup = createLookup(db, workspace);
    const { attribute, attributes, ...config } = item.config as {
      attribute?: string;
      attributes?: string[];
    };
    const criterion = {
      kind: item.kind,
      channel: item.channel,
      weight: item.weight,
      config: {
        ...config,
        ...(attribute === undefined ? {} : { attribute_id: await lookup.attributeId(attribute) }),
        ...(attributes === undefined
          ? {}
          : { attribute_ids: await lookup.attributeIds(attributes) })
      }
    } as Parameters<ModelApi['quality']['createCriterion']>[0]['criterion'];
    const id = criterionIds.get(key);
    if (id !== undefined) await api.quality.updateCriterion({ workspace, id, criterion });
    else {
      const entity_type_id = await lookup.typeId(item.entity_type);
      await api.quality.createCriterion({ workspace, entity_type_id, criterion });
    }
  });

  upserts('ignored_words', async ({ api }, item) => {
    await api.quality.addIgnoredWord({ workspace, locale: item.locale, word: item.word });
  });

  upserts('rules', async ({ db, api }, item) => {
    const lookup = createLookup(db, workspace);
    const { locales, channels, mode, actions } = ruleActionsOfItem(item);
    const copied = async ({ attribute, ...scopes }: { attribute: string }) => ({
      attribute_id: await lookup.attributeId(attribute),
      ...scopes
    });
    const ids = {
      attribute: lookup.attributeId,
      family: (family: string) => lookup.familyId(item.entity_type, family)
    };
    const rule = {
      name: item.name,
      // `enabled` alone also removes the values of a rule it turns off, as it did before
      ...(item.status === undefined ? { enabled: item.enabled } : { status: item.status }),
      record_filter: await filterFromCodes(
        item.record_filter ?? filterOfOldItem(item, undefined),
        ids
      ),
      ...(item.check && {
        check: {
          ...item.check,
          requirement: await filterFromCodes(item.check.requirement, ids)
        }
      }),
      locales,
      channels,
      catalogs: item.catalogs,
      mode,
      output: item.output,
      runs: item.runs,
      actions: await Promise.all(
        actions.map(async ({ attribute, ...action }) => ({
          ...(action.kind === 'copy' || action.kind === 'map'
            ? { ...action, from: await copied(action.from) }
            : action),
          attribute_id: await lookup.attributeId(attribute)
        }))
      )
    };
    const entity_type_id = await lookup.typeId(item.entity_type);
    const mine = (await db.rules.listRules(workspace)).find(other => other.code === item.code);
    const sameSort =
      mine?.status === 'draft' ||
      (mine?.definition.check === undefined) === (item.check === undefined);
    if (mine?.entity_type_id === entity_type_id && sameSort) {
      await api.rules.update({ workspace, id: mine.id, rule });
    } else {
      // The entity type of a rule cannot change, nor whether it checks or writes, so another rule is replaced
      if (mine) await api.rules.delete({ workspace, id: mine.id });
      await api.rules.create({ workspace, code: item.code, entity_type_id, rule });
    }
  });

  upserts('import_sources', async ({ db, api }, item) => {
    const lookup = createLookup(db, workspace);
    const definition = {
      name: item.name,
      match: item.match,
      columns: await Promise.all(
        item.columns.map(async column => {
          if (!('attribute' in column)) return column;
          const { attribute, ...rest } = column;
          return { ...rest, attribute_id: await lookup.attributeId(attribute) };
        })
      ),
      create: item.create && {
        entity_type_id: await lookup.typeId(item.create.entity_type),
        family_id: await lookup.familyId(item.create.entity_type, item.create.family),
        catalog_codes: item.create.catalogs
      }
    };
    const mine = (await db.importSources.listSources(workspace)).find(s => s.code === item.code);
    if (mine) await api.importSources.update({ workspace, id: mine.id, ...definition });
    else await api.importSources.create({ workspace, code: item.code, ...definition });
  });

  const findRole = async (db: DatabaseAdapter, label: string) =>
    (await db.workspaces.listRoles(workspace)).find(r => !r.is_system && r.label === label);
  upserts('roles', async ({ db, api }, item) => {
    const mine = await findRole(db, item.label);
    if (mine) await api.roles.update({ workspace, role: mine.id, ...item });
    else await api.roles.create({ workspace, ...item });
  });

  // Removals, with what refers to something going before it
  removals('roles', async ({ db, api }, item) => {
    const mine = await findRole(db, item.label);
    if (mine) await api.roles.delete({ workspace, role: mine.id });
  });
  removals('import_sources', async ({ db, api }, item) => {
    const mine = (await db.importSources.listSources(workspace)).find(s => s.code === item.code);
    if (mine) await api.importSources.delete({ workspace, id: mine.id });
  });
  removals('rules', async ({ db, api }, item) => {
    const mine = (await db.rules.listRules(workspace)).find(other => other.code === item.code);
    if (mine) await api.rules.delete({ workspace, id: mine.id });
  });
  removals('ignored_words', async ({ api }, _item, key) => {
    await api.quality.removeIgnoredWord({ workspace, id: wordIds.get(key)! });
  });
  removals('quality_criteria', async ({ api }, _item, key) => {
    await api.quality.deleteCriterion({ workspace, id: criterionIds.get(key)! });
  });
  removals('relation_types', async ({ api }, item) => {
    await api.relationTypes.delete({ workspace, type: item.code });
  });
  removals('variant_definitions', async ({ db, api }, item) => {
    const family = await createLookup(db, workspace).family(item.entity_type, item.family);
    if (!family) return;
    const mine = (await db.variants.listDefinitions(workspace, family.id)).find(
      definition => definition.code === item.code
    );
    if (mine) await api.variantDefinitions.delete({ workspace, id: mine.id });
  });
  removals('families', async ({ db, api }, item) => {
    const mine = await createLookup(db, workspace).family(item.entity_type, item.code);
    if (mine) await api.families.delete({ workspace, id: mine.id });
  });
  removals('channels', async ({ api }, item) => {
    await api.channels.delete({ workspace, channel: item.code });
  });
  removals('asset_roles', async ({ api }, item) => {
    await api.assetRoles.delete({ workspace, role: item.code });
  });
  removals('category_mappings', async ({ db, api }, item) => {
    const source = await findCategory(db, item.tree, item.category);
    const mapped = (await db.categories.listMappings(workspace)).some(
      m => m.category_id === source?.id && m.target_tree_code === item.target_tree
    );
    if (source && mapped) {
      await api.categoryMappings.remove({ workspace, id: source.id, tree: item.target_tree });
    }
  });
  removals('navigation_mappings', async ({ db, api }, item) => {
    const source = await findCategory(db, item.tree, item.category);
    if (source) {
      await api.categoryMappings.setNavigation({
        workspace,
        id: source.id,
        tree: item.target_tree,
        target_ids: []
      });
    }
  });
  const mine = keyed(current, 'categories');
  removals(
    'categories',
    async ({ db, api }, item) => {
      const category = await findCategory(db, item.tree, item.code);
      if (category) await api.categories.delete({ workspace, id: category.id });
    },
    (a, b) => depthOf(mine, b) - depthOf(mine, a)
  );
  removals('category_trees', async ({ api }, item) => {
    await api.categoryTrees.delete({ workspace, tree: item.code });
  });
  // Deleting a family deletes the groups that were only its own
  removals('attribute_groups', async ({ db, api }, item) => {
    const group = await createLookup(db, workspace).group(item.code);
    if (group) await api.attributeGroups.delete({ workspace, id: group.id });
  });
  removals('attributes', async ({ db, api }, item) => {
    const attribute = await createLookup(db, workspace).attribute(item.code);
    if (attribute && !attribute.archived) {
      await api.attributes.update({ workspace, id: attribute.id, archived: true });
    }
  });
  // Before the locales, which a catalog can still use
  removals('catalogs', async ({ api }, item) => {
    await api.catalogs.delete({ workspace, catalog: item.code });
  });
  const locales = keyed(current, 'locales');
  const fallbackDepth = (code: string) => {
    const seen = new Set<string>();
    let next = locales.get(code)?.fallback_code;
    while (next && !seen.has(next)) {
      seen.add(next);
      next = locales.get(next)?.fallback_code;
    }
    return seen.size;
  };
  removals(
    'locales',
    async ({ api }, item) => {
      await api.locales.delete({ workspace, locale: item.code });
    },
    (a, b) => fallbackDepth(b) - fallbackDepth(a)
  );

  // Last, once nothing requires or uses them any more, also not a family that is removed
  upserts('entity_types', async ({ db, api }, item) => {
    if (item.plugin !== null || item.hidden_attributes === undefined) return;
    const lookup = createLookup(db, workspace);
    const id = await lookup.typeId(item.code);
    const wanted = await lookup.attributeIds(item.hidden_attributes);
    const stored = await hiddenAttributeIdsOf(db, workspace, id);
    if (isDeepStrictEqual(new Set(wanted), new Set(stored))) return;
    await api.entityTypes.setHiddenAttributes({ workspace, id, hidden_attribute_ids: wanted });
  });
  upserts('families', async ({ db, api }, item) => {
    if (item.hidden_attributes === undefined) return;
    const lookup = createLookup(db, workspace);
    const id = await lookup.familyId(item.entity_type, item.code);
    const wanted = await lookup.attributeIds(item.hidden_attributes);
    const stored = await familyHiddenAttributeIdsOf(db, workspace, id);
    if (isDeepStrictEqual(new Set(wanted), new Set(stored))) return;
    await api.families.setHiddenAttributes({ workspace, id, hidden_attribute_ids: wanted });
  });

  // After everything that criteria can refer to, also what is removed. The records follow once
  // the search index is rebuilt; see refresh
  upserts('categories', async ({ db, api }, item, key) => {
    const criteria = item.criteria ?? null;
    if (isDeepStrictEqual(criteria, mine.get(key)?.criteria ?? null)) return;
    const category = await findCategory(db, item.tree, item.code);
    if (!category) throw missing('Category', key);
    if (criteria === null) {
      await api.categories.update({ workspace, id: category.id, criteria });
      return;
    }
    const absent = await missingReferences(db, workspace, criteria);
    if (absent.length > 0) throw new Problem(absent.join('; '));
    const lookup = createLookup(db, workspace);
    await api.categories.update({
      workspace,
      id: category.id,
      criteria: {
        entity_type_id: await lookup.typeId(criteria.entity_type),
        applies_to: criteria.applies_to,
        record_filter: await recordFilterFromCodes(criteria.record_filter, {
          attribute: lookup.attributeId,
          family: family => lookup.familyId(criteria.entity_type, family)
        })
      }
    });
  });
  /** Conditions of a catalog or channel, with ids in place of codes. */
  const typedCriteria = async (
    db: DatabaseAdapter,
    criteria: readonly ModelCatalogCriterion[] | null
  ) => {
    if (criteria === null) return null;
    const absent = [];
    for (const one of criteria) absent.push(...(await missingReferences(db, workspace, one)));
    if (absent.length > 0) throw new Problem([...new Set(absent)].join('; '));
    const lookup = createLookup(db, workspace);
    return Promise.all(
      criteria.map(async ({ entity_type, record_filter }) => ({
        entity_type_id: await lookup.typeId(entity_type),
        record_filter: await catalogFilterFromCodes(record_filter, {
          attribute: lookup.attributeId,
          family: family => lookup.familyId(entity_type, family),
          category: async ({ tree, code }) => {
            const category = await findCategory(db, tree, code);
            if (!category) throw missing('Category', `${tree}/${code}`);
            return category.id;
          }
        })
      }))
    );
  };
  // After those of categories, as these can ask for categories
  upserts('catalogs', async ({ db, api }, item) => {
    const criteria = item.criteria ?? null;
    if (isDeepStrictEqual(criteria, mineCatalogs.get(item.code)?.criteria ?? null)) return;
    await api.catalogs.update({
      workspace,
      catalog: item.code,
      criteria: await typedCriteria(db, criteria)
    });
  });
  const mineChannels = keyed(current, 'channels');
  upserts('channels', async ({ db, api }, item) => {
    const criteria = item.criteria ?? null;
    if (isDeepStrictEqual(criteria, mineChannels.get(item.code)?.criteria ?? null)) return;
    await api.channels.update({
      workspace,
      channel: item.code,
      criteria: await typedCriteria(db, criteria)
    });
  });

  return steps;
};

/** Ends the transaction of a preview, or of an import that may not be applied, with its report. */
class Rollback extends Error {
  constructor(readonly report: ModelImportReport) {
    super('Rolled back');
  }
}

export type ImportOptions = {
  db: DatabaseAdapter;
  event: AuthenticatedEvent;
  storage: FileStorage;
  workspace: string;
  document: ModelDocument;
  remove: boolean;
  /** Left out to preview, which changes nothing */
  apply?: { discardValues: boolean; planHash: string } | undefined;
  /** Writes what goes with the import but is not in a document, in its transaction. */
  afterApply?: (tx: DatabaseAdapter) => Promise<void>;
};

/**
 * Imports a document in one transaction. A preview runs the same writes and rolls them back, so
 * that it reports what an import would run into; each write has a savepoint, so that one that
 * fails is reported and the others are still tried.
 */
export const importModel = async ({
  db,
  event,
  storage,
  workspace,
  document,
  remove,
  apply,
  afterApply
}: ImportOptions): Promise<ModelImportReport & { applied: boolean }> => {
  // Files are deleted only once the import is kept
  const filesToDelete: Parameters<FileStorage['delete']>[] = [];
  const deferredStorage = {
    delete: async (...file: Parameters<FileStorage['delete']>) => {
      filesToDelete.push(file);
    }
  } as FileStorage;

  const run = async (tx: DatabaseAdapter) => {
    const notes: string[] = [];
    const roles = authorize(event.context.access!, 'members.manage');
    const incoming = canonicalize(document);
    if (!roles && incoming.roles !== undefined) {
      delete incoming.roles;
      notes.push('Roles are left out, as importing them needs the right to manage members');
    }

    const current = await exportModel(tx, workspace, { roles });
    notes.push(...(await leaveOutRecordCriteria(tx, workspace, current, incoming)));
    const reconciled = reconcile(current, incoming, remove);
    const target = reconciled.document;
    const changes = diffModel(current, target, reconciled.notes);

    const typeCodes = new Map(
      (await tx.entities.listEntityTypes(workspace)).map(type => [type.id, type.code])
    );
    const attributeCodes = new Map(
      (await tx.attributes.listAttributes(workspace, true)).map(a => [a.id, a.code])
    );
    const criteria = await criterionItems(tx, workspace, {
      typeCode: id => typeCodes.get(id) ?? id,
      attributeCode: id => attributeCodes.get(id) ?? id
    });
    const criterionKeys = [
      ...keyed({ ...current, quality_criteria: criteria.map(c => c.item) }, 'quality_criteria')
    ].map(([key]) => key);
    const criterionIds = new Map(criterionKeys.map((key, index) => [key, criteria[index]!.id]));
    const wordIds = new Map(
      (await tx.quality.listIgnoredWords(workspace)).map(word => [
        itemKeys.ignored_words(word),
        word.id
      ])
    );

    const problems: ModelProblem[] = [...duplicates(incoming), ...reconciled.problems];
    const losses: ValueLoss[] = [];
    const failed = new Set<string>();
    const steps =
      problems.length > 0
        ? []
        : planSteps({ workspace, current, target, changes, remove, criterionIds, wordIds });

    const { wanted } = await deferRefreshes(async () => {
      for (const { section, key, run: write } of steps) {
        const item = `${section}/${key}`;
        // What a failed write leaves undone would only fail again
        if (failed.has(item)) continue;
        try {
          await tx.core.savepoint(async sp => {
            await write({
              db: sp,
              api: createModelApi(sp, event, deferredStorage),
              lose: count => {
                if (count > 0) {
                  losses.push({
                    section,
                    key,
                    count,
                    message: `${count} stored ${count === 1 ? 'value' : 'values'} cannot be kept`
                  });
                }
              }
            });
          });
        } catch (error) {
          failed.add(item);
          problems.push({ section, key, message: messageOf(error) });
        }
      }
    });

    const report: ModelImportReport = {
      changes: changes.map(({ skip: _skip, before: _before, after: _after, ...change }) => change),
      problems,
      value_losses: losses,
      notes,
      plan_hash: createHash('sha256')
        .update(JSON.stringify([remove, changes, losses], sortKeys))
        .digest('hex')
    };
    const allowed =
      apply !== undefined &&
      apply.planHash === report.plan_hash &&
      problems.length === 0 &&
      (losses.length === 0 || apply.discardValues);
    if (!allowed) throw new Rollback(report);
    await afterApply?.(tx);
    await refresh(tx, workspace, wanted, auditContextOf(event, workspace).actor);
    return report;
  };

  try {
    const report = await db.core.transaction(run);
    for (const file of filesToDelete) await storage.delete(...file);
    return { ...report, applied: true };
  } catch (error) {
    if (error instanceof Rollback) return { ...error.report, applied: false };
    throw error;
  }
};

/** The rebuilds that were held back while the changes were made. */
const refresh = async (
  db: DatabaseAdapter,
  workspace: string,
  wanted: Set<Refresh>,
  actor: string | null
) => {
  if (wanted.has('projections')) {
    await rebuildAllProjections(db, workspace);
    await markQualityStale(db, workspace);
  } else if (wanted.has('completeness')) await refreshAllCompleteness(db, workspace);
  if (wanted.has('smart_categories')) {
    // Already in the transaction of the import
    await reconcileAll(db, workspace, actor, work => work(db));
  }
  // Also what asks for no rebuild, such as a category that a channel now requires
  await markReadinessStale(db, workspace);
};
