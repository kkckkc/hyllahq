import { markReadinessStale } from '../readiness/markStale';
import { type Access, authorize } from '@hyllahq/api-types/permissions';
import { taxonomiesContract } from '@hyllahq/api-types/taxonomiesContract';
import { implement, ORPCError } from '@orpc/server';
import type { AiConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { type AuditContext, recordAudit } from '../audit/auditService';
import { channelEntities, entitiesAtLevel } from '../variants/flattenExport';
import { reachedSearch } from '../entities/searchReach';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { type AiModel, askModel, resolveModelSettings } from '../ai/aiModel';
import { openChangeSet, recordChanges } from '../history/historyService';
import { enqueueJob } from '../jobs/enqueueJob';
import { storeFile } from '../transfers/transferSupport';
import { readTable } from '../transfers/uploadedTable';
import { categoryChange } from './categoryHistory';
import { categoryRef, loadCategoryRefs } from './categoryRefs';
import type { CategoryDb, TaxonomyChangeListDb, TaxonomyUpdateDb } from './db/categoriesDatabase';
import { channelTrees, exportTaxonomy } from './taxonomy/exportTaxonomy';
import { combineReplacements, rankReplacementsWithAi } from './taxonomy/aiReplacements';
import { matchChangeList, readChangeList } from './taxonomy/changeList';
import { importProblem } from './taxonomy/importTaxonomy';
import { loadNavigationMappings, loadResolver, loadSources } from './taxonomy/loadResolver';
import { TaxonomyFileError } from './taxonomy/parsedTaxonomy';
import { readTaxonomy } from './taxonomy/readTaxonomy';
import { mappedAbove, resolveCategory } from './taxonomy/resolveCategory';
import { replacementCandidates } from './taxonomy/suggestReplacements';
import { createTaxonomyImportJob } from './taxonomy/taxonomyImportJob';
import { asIndexed, changesOf, keptKey, openDecisions } from './taxonomy/taxonomyUpdates';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(taxonomiesContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The category a mapping starts from, which is in a tree edited here. */
const requireSource = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const category = found(await db.categories.getCategory(workspace, id), 'Category not found');
  if ((await db.categories.getTree(workspace, category.tree_code))?.source) {
    throw badRequest('Only your own categories are mapped');
  }
  return category;
};

/** A category of an imported taxonomy that something new can point to. */
const requireTarget = async (
  db: DatabaseAdapter,
  workspace: string,
  treeCode: string,
  id: string
) => {
  const category = found(await db.categories.getCategory(workspace, id), 'Category not found');
  if (category.tree_code !== treeCode) throw badRequest('The category is in another tree');
  if (category.retired_at !== null) {
    throw new ORPCError('CONFLICT', {
      message: `The category ${category.label} is no longer in its taxonomy`
    });
  }
  return category;
};

const requireUpdate = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.categories.getUpdate(workspace, id), 'Update not found');
};

const summarize = (update: TaxonomyUpdateDb, open: number) => ({
  id: update.id,
  tree_code: update.tree_code,
  from_version: update.from_version,
  to_version: update.to_version,
  created_at: update.created_at.toISOString(),
  changes: changesOf(update).length,
  open
});

const describeUpdate = async (db: DatabaseAdapter, update: TaxonomyUpdateDb) => {
  const { items, open } = await openDecisions(db, update.workspace_id, update);
  const list = update.change_list;
  return {
    ...summarize(update, open),
    change_list: list && {
      file_name: list.file_name,
      uploaded_at: list.uploaded_at,
      problems: list.problems
    },
    items
  };
};

const readUpload = async (file: File, maxFileBytes: number) => {
  if (file.size > maxFileBytes) {
    throw badRequest(`The file is larger than ${Math.floor(maxFileBytes / 1048576)} MB`);
  }
  return new Uint8Array(await file.arrayBuffer());
};

const saveChangeList = async (
  tx: DatabaseAdapter,
  context: AuditContext,
  update: TaxonomyUpdateDb,
  changeList: TaxonomyChangeListDb | null
) => {
  await tx.categories.setUpdateChangeList(update.workspace_id, update.id, changeList);
  const tree = (await tx.categories.getTree(update.workspace_id, update.tree_code))!;
  await recordAudit(tx, context, [
    {
      kind: 'category_tree',
      targetId: tree.code,
      label: tree.label,
      action: 'update',
      old: { change_list: update.change_list?.file_name ?? null },
      new: { change_list: changeList?.file_name ?? null, to_version: update.to_version }
    }
  ]);
  return describeUpdate(tx, { ...update, change_list: changeList });
};

export const listChannelCategories = async (db: DatabaseAdapter, workspace: string, id: string) => {
  let entity = found(await db.entities.getEntity(workspace, id), 'Entity not found');
  const chain = [entity.id];
  while (entity.parent_id !== null && !chain.includes(entity.parent_id)) {
    entity = (await db.entities.getEntity(workspace, entity.parent_id))!;
    chain.push(entity.id);
  }
  const trees = await db.categories.listTrees(workspace);
  if (!trees.some(tree => tree.source !== null)) return [];
  const sources = await loadSources(db, workspace, chain);
  const ref = (categoryId: string) => categoryRef(db, workspace, categoryId);
  const result = [];
  for (const tree of trees.filter(item => item.source !== null)) {
    const data = await loadResolver(db, workspace, tree, sources, chain);
    const resolved = resolveCategory(data, chain);
    if (!resolved) continue;
    result.push({
      tree_code: tree.code,
      category: await ref(resolved.categoryId),
      origin: resolved.origin,
      from: resolved.fromId === null ? null : await ref(resolved.fromId)
    });
  }
  return result;
};

/** The products in the category or below it that the caller can see. */
const productsIn = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  category: CategoryDb
) => {
  const ids = [];
  for (const type of await db.entities.listEntityTypes(workspace)) {
    const filter = await reachedSearch(db, access, workspace, {
      entity_type_id: type.id,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'category', op: 'any_of', values: [category.id] }]
      }
    });
    ids.push(...(await db.entities.searchEntityIds(workspace, filter)));
  }
  return ids;
};

/** How many of the products the channel is sent a record of that lacks the category it requires. */
const countHeldBack = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  access: Access,
  products: readonly string[],
  sources: Awaited<ReturnType<typeof loadSources>>
) => {
  if (products.length === 0) return 0;
  const entities = await channelEntities(db, channel, access, products);
  const categoriesOf = exportTaxonomy(db, channel, {
    sources,
    parents: new Map(entities.map(entity => [entity.id, entity.parent_id]))
  });
  const held = new Set<string>();
  for (const { entity, rootId } of entitiesAtLevel(entities, channel.syndication_level ?? 0)) {
    if (!held.has(rootId) && (await categoriesOf(entity.id)).missing_category) held.add(rootId);
  }
  return held.size;
};

/** Where each channel places the products of the category, and how many it holds back. */
const listChannelMappings = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  category: CategoryDb
) => {
  const channels = await db.locales.listChannels(workspace);
  const requiring = channels.some(channel => channel.requires_category);
  // Without a channel that counts, no placements are needed
  const sources = await loadSources(db, workspace, requiring ? undefined : []);
  const products = requiring ? await productsIn(db, access, workspace, category) : [];
  const mappings = await db.categories.listMappings(workspace);
  const places = await loadNavigationMappings(db, workspace);
  const ref = (id: string) => categoryRef(db, workspace, id);
  // Records are placed in the other trees directly; only the master taxonomy is mapped into them
  const fromMaster = sources.categories.get(category.id)?.master ?? false;
  /** The targets of the nearest category at or above this one that is mapped. */
  const targetsIn = async (byCategory: ReadonlyMap<string, readonly string[]>) => {
    const from = mappedAbove(
      { categories: sources.categories, mappings: byCategory },
      sources.categories.get(category.id)!
    )?.from.id;
    return {
      targets: from === undefined ? [] : await Promise.all(byCategory.get(from)!.map(ref)),
      from: from === undefined || from === category.id ? null : await ref(from)
    };
  };

  const rows = [];
  for (const channel of channels.toSorted((a, b) => a.label.localeCompare(b.label))) {
    const { classification, navigation } = channelTrees(channel, sources.trees);
    const classified =
      classification &&
      (await targetsIn(
        new Map(
          mappings
            .filter(mapping => mapping.target_tree_code === classification.code)
            .map(mapping => [mapping.category_id, [mapping.target_category_id]])
        )
      ));
    const navigated = [];
    for (const tree of navigation) {
      const own = tree.code === category.tree_code;
      navigated.push({
        tree_code: tree.code,
        tree_label: tree.label,
        mappable: fromMaster && !own && tree.kind === 'channel',
        ...(own ? { targets: [], from: null } : await targetsIn(places.get(tree.code) ?? new Map()))
      });
    }
    rows.push({
      channel: channel.code,
      label: channel.label,
      requires_category: channel.requires_category ?? false,
      held_back: channel.requires_category
        ? await countHeldBack(db, channel, access, products, sources)
        : 0,
      classification: classified && {
        tree_code: classification!.code,
        tree_label: classification!.label,
        target: classified.targets[0] ?? null,
        from: classified.from
      },
      navigation: navigated
    });
  }
  return rows;
};

export const createTaxonomiesRouter = (
  db: DatabaseAdapter,
  maxFileBytes: number,
  ai?: { config: AiConfig; model: AiModel }
) => {
  const importJob = createTaxonomyImportJob(db);

  return base.router({
    taxonomies: {
      import: base.taxonomies.import.handler(async ({ input, context }) => {
        const { workspace, source, tree, file } = input;
        await requireWorkspace(context.db, workspace);
        const problem = importProblem(await context.db.categories.getTree(workspace, tree), source);
        if (problem !== null) throw new ORPCError('CONFLICT', { message: problem });
        if (!file && source !== 'google') throw badRequest('Upload the taxonomy file');
        let bytes: Uint8Array | undefined;
        if (file) {
          bytes = await readUpload(file, maxFileBytes);
          // Read now so that a wrong file is refused at once; the job reads it again
          try {
            readTaxonomy(source, bytes, input.language);
          } catch (error) {
            if (error instanceof TaxonomyFileError) throw badRequest(error.message);
            throw error;
          }
        }
        const userId = context.event.context.user.id;
        const run = await context.db.core.transaction(async tx => {
          const stored =
            bytes &&
            (await storeFile(
              tx,
              { workspaceId: workspace, runId: null, kind: 'import', name: file!.name },
              source === 'google' ? 'text/plain' : file!.type || 'application/xml',
              bytes,
              userId
            ));
          const queued = await enqueueJob(
            tx,
            importJob,
            {
              source,
              tree,
              label: input.label,
              file_id: stored?.id ?? null,
              language: input.language ?? null,
              retire_old_ids_on: input.retire_old_ids_on ?? null
            },
            { workspaceId: workspace, createdBy: userId }
          );
          if (stored) await tx.jobFiles.attachToRun(stored.id, queued.id);
          return queued;
        });
        return { job_id: run.id };
      }),

      importStatus: base.taxonomies.importStatus.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const run = await context.db.jobs.getRun(input.id);
        if (run?.workspace_id !== input.workspace || run.job_type !== importJob.type) {
          throw new ORPCError('NOT_FOUND', { message: 'Import not found' });
        }
        return { status: run.status, error: run.error };
      })
    },

    categoryMappings: {
      list: base.categoryMappings.list.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const { ref } = await loadCategoryRefs(context.db, input.workspace);
        return (await context.db.categories.listMappings(input.workspace)).map(mapping => ({
          source: ref(mapping.category_id),
          target: ref(mapping.target_category_id),
          updated_at: mapping.updated_at.toISOString()
        }));
      }),

      set: base.categoryMappings.set.handler(async ({ input, context }) => {
        const { workspace, id, tree } = input;
        await requireWorkspace(context.db, workspace);
        const now = new Date();
        await context.db.core.transaction(async tx => {
          const source = await requireSource(tx, workspace, id);
          if (!(await tx.categories.getTree(workspace, tree))?.source) {
            throw badRequest('Categories are mapped to an imported taxonomy');
          }
          const target = await requireTarget(tx, workspace, tree, input.target_id);
          const previous = (await tx.categories.listMappings(workspace)).find(
            m => m.category_id === id && m.target_tree_code === tree
          );
          await tx.categories.setMapping({
            workspace_id: workspace,
            category_id: id,
            target_tree_code: tree,
            target_category_id: target.id,
            updated_at: now,
            updated_by: context.event.context.user.id
          });
          await markReadinessStale(tx, workspace);
          await recordAudit(tx, auditContextOf(context.event, workspace), [
            {
              kind: 'category_mapping',
              targetId: `${id}:${tree}`,
              label: `${source.label} → ${target.label}`,
              action: previous ? 'update' : 'create',
              old: previous && { target_category_id: previous.target_category_id },
              new: { target_category_id: target.id }
            }
          ]);
        });
        return {
          source: await categoryRef(context.db, workspace, id),
          target: await categoryRef(context.db, workspace, input.target_id),
          updated_at: now.toISOString()
        };
      }),

      remove: base.categoryMappings.remove.handler(async ({ input, context }) => {
        const { workspace, id, tree } = input;
        await requireWorkspace(context.db, workspace);
        await context.db.core.transaction(async tx => {
          const source = await requireSource(tx, workspace, id);
          if (!(await tx.categories.removeMapping(workspace, id, tree))) {
            throw new ORPCError('NOT_FOUND', { message: 'The category is not mapped' });
          }
          await markReadinessStale(tx, workspace);
          await recordAudit(tx, auditContextOf(context.event, workspace), [
            {
              kind: 'category_mapping',
              targetId: `${id}:${tree}`,
              label: source.label,
              action: 'delete'
            }
          ]);
        });
        return { ok: true };
      }),

      byChannel: base.categoryMappings.byChannel.handler(async ({ input, context }) => {
        const { workspace, id } = input;
        await requireWorkspace(context.db, workspace);
        const category = await requireSource(context.db, workspace, id);
        return listChannelMappings(context.db, context.event.context.access!, workspace, category);
      }),

      incoming: base.categoryMappings.incoming.handler(async ({ input, context }) => {
        const { workspace, id } = input;
        await requireWorkspace(context.db, workspace);
        found(await context.db.categories.getCategory(workspace, id), 'Category not found');
        const mappings = [
          ...(await context.db.categories.listMappings(workspace)),
          ...(await context.db.categories.listNavigationMappings(workspace))
        ];
        const sources = new Set(
          mappings.filter(mapping => mapping.target_category_id === id).map(m => m.category_id)
        );
        const refs = await Promise.all(
          [...sources].map(source => categoryRef(context.db, workspace, source))
        );
        return refs.toSorted((a, b) => a.path.join('/').localeCompare(b.path.join('/')));
      }),

      setNavigation: base.categoryMappings.setNavigation.handler(async ({ input, context }) => {
        const { workspace, id, tree } = input;
        await requireWorkspace(context.db, workspace);
        const now = new Date();
        const targetIds = [...new Set(input.target_ids)];
        await context.db.core.transaction(async tx => {
          const source = await requireSource(tx, workspace, id);
          const targetTree = found(
            await tx.categories.getTree(workspace, tree),
            'Category tree not found'
          );
          if (targetTree.source !== null || targetTree.kind !== 'channel') {
            throw badRequest('Categories are placed in a channel tree that is edited here');
          }
          if (source.tree_code === tree) throw badRequest('The category is in this tree already');
          const targets = [];
          for (const target of targetIds) {
            targets.push(await requireTarget(tx, workspace, tree, target));
          }
          const previous = (await tx.categories.listNavigationMappings(workspace))
            .filter(m => m.category_id === id && m.target_tree_code === tree)
            .map(m => m.target_category_id);
          if (new Set(previous).symmetricDifference(new Set(targetIds)).size === 0) return;
          await markReadinessStale(tx, workspace);
          await tx.categories.replaceNavigationMappings(
            workspace,
            id,
            tree,
            targetIds.map(target => ({
              workspace_id: workspace,
              category_id: id,
              target_tree_code: tree,
              target_category_id: target,
              updated_at: now,
              updated_by: context.event.context.user.id
            }))
          );
          await recordAudit(tx, auditContextOf(context.event, workspace), [
            {
              kind: 'category_mapping',
              targetId: `${id}:${tree}`,
              label:
                targets.length === 0
                  ? source.label
                  : `${source.label} → ${targets.map(target => target.label).join(', ')}`,
              action: targets.length === 0 ? 'delete' : previous.length === 0 ? 'create' : 'update',
              ...(previous.length > 0 && { old: { target_category_ids: previous } }),
              ...(targets.length > 0 && { new: { target_category_ids: targetIds } })
            }
          ]);
        });
        return {
          targets: await Promise.all(
            targetIds.map(target => categoryRef(context.db, workspace, target))
          )
        };
      })
    },

    channelCategories: {
      list: base.channelCategories.list.handler(async ({ input, context }) => {
        const { workspace, id } = input;
        await requireWorkspace(context.db, workspace);
        return listChannelCategories(context.db, workspace, id);
      })
    },

    taxonomyUpdates: {
      list: base.taxonomyUpdates.list.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const updates = await context.db.categories.listUpdates(input.workspace, input.tree);
        const summaries = [];
        for (const update of updates) {
          const { open } = await openDecisions(
            context.db,
            input.workspace,
            update,
            undefined,
            false
          );
          summaries.push(summarize(update, open));
        }
        return summaries.reverse();
      }),

      get: base.taxonomyUpdates.get.handler(async ({ input, context }) => {
        const update = await requireUpdate(context.db, input.workspace, input.id);
        return describeUpdate(context.db, update);
      }),

      setChangeList: base.taxonomyUpdates.setChangeList.handler(async ({ input, context }) => {
        const { workspace, id, file } = input;
        await requireUpdate(context.db, workspace, id);
        const rows = readChangeList(
          (await readTable(await readUpload(file, maxFileBytes))).records
        );
        return context.db.core.transaction(async tx => {
          const update = await requireUpdate(tx, workspace, id);
          const matched = matchChangeList(
            rows,
            update,
            await tx.categories.listUpdates(workspace, update.tree_code),
            await tx.categories.listCategories(workspace, update.tree_code)
          );
          return saveChangeList(tx, auditContextOf(context.event, workspace), update, {
            file_name: file.name,
            uploaded_at: new Date().toISOString(),
            ...matched
          });
        });
      }),

      removeChangeList: base.taxonomyUpdates.removeChangeList.handler(async ({ input, context }) =>
        context.db.core.transaction(async tx =>
          saveChangeList(
            tx,
            auditContextOf(context.event, input.workspace),
            await requireUpdate(tx, input.workspace, input.id),
            null
          )
        )
      ),

      suggestReplacements: base.taxonomyUpdates.suggestReplacements.handler(
        async ({ input, context }) => {
          const { workspace, id, change_id, category_id } = input;
          const update = await requireUpdate(context.db, workspace, id);
          const { items, tree, inTree, ref } = await openDecisions(context.db, workspace, update, {
            changeId: change_id,
            categoryId: category_id
          });
          const change = items.find(item => item.id === change_id);
          const affected = change?.affected.find(item => item.category.id === category_id);
          const before = change?.before.find(item => item.id === category_id);
          if (!change || !affected || !before) {
            throw new ORPCError('CONFLICT', {
              message: 'The category has no open decision in this change'
            });
          }
          const settings =
            ai && resolveModelSettings(await context.db.ai.getConfig(workspace), ai.config);
          if (!ai || !settings) throw badRequest('The AI model is unavailable');
          const introduced = new Set(
            changesOf(update).flatMap(item => {
              const previous = new Set(item.before.map(category => category.id));
              return item.after
                .filter(category => !previous.has(category.id))
                .map(category => category.id);
            })
          );
          const candidates = replacementCandidates(
            inTree.map(asIndexed),
            inTree.filter(category => category.retired_at === null).map(asIndexed),
            category_id,
            change.after.map(category => category.id),
            introduced,
            before.path
          );
          const ranked = await rankReplacementsWithAi(
            settings,
            ai.model,
            before.path,
            candidates,
            AbortSignal.timeout(ai.config.timeoutMs)
          ).catch(error => {
            throw new ORPCError('BAD_GATEWAY', {
              message: 'The AI could not suggest replacement categories',
              cause: error
            });
          });
          const current = await context.db.categories.getTree(workspace, tree.code);
          if (!current || current.source_hash !== tree.source_hash) {
            throw new ORPCError('CONFLICT', {
              message: 'The taxonomy changed while the model was ranking categories'
            });
          }
          return {
            suggestions: combineReplacements(ranked, candidates, affected.suggestions, ref)
          };
        }
      ),

      apply: base.taxonomyUpdates.apply.handler(async ({ input, context }) => {
        const { workspace, id, decisions } = input;
        // Moving records changes them whichever catalog they are in
        if (!authorize(context.event.context.access!, 'data.edit')) {
          throw new ORPCError('FORBIDDEN', {
            message: 'You need edit access to every record of the workspace'
          });
        }
        const update = await requireUpdate(context.db, workspace, id);
        return context.db.core.transaction(async tx => {
          const changeSet = await openChangeSet(tx, {
            ...auditContextOf(context.event, workspace),
            message: `Taxonomy update ${update.to_version}`
          });
          const audit = { ...auditContextOf(context.event, workspace), changeSet };
          const changed = new Set(changesOf(update).flatMap(c => c.before.map(ref => ref.id)));
          const kept = new Set(update.kept);
          let mappings = 0;
          const records = new Set<string>();
          for (const { category_id, source_id, target_id } of decisions) {
            if (!changed.has(category_id)) throw badRequest('The update did not change it');
            const from = found(
              await tx.categories.getCategory(workspace, category_id),
              'Category not found'
            );
            if (target_id === null) {
              if (from.retired_at !== null) {
                throw badRequest(`The category ${from.label} no longer exists, pick another`);
              }
              kept.add(keptKey(category_id, source_id));
              continue;
            }
            const target = await requireTarget(tx, workspace, update.tree_code, target_id);
            if (target.id === from.id) {
              kept.add(keptKey(category_id, source_id));
              continue;
            }
            if (source_id !== null) {
              const source = await requireSource(tx, workspace, source_id);
              const mapped = (await tx.categories.listMappings(workspace)).some(
                m => m.category_id === source_id && m.target_category_id === category_id
              );
              if (!mapped) {
                throw new ORPCError('CONFLICT', {
                  message: `${source.label} is no longer mapped to ${from.label}`
                });
              }
              await tx.categories.setMapping({
                workspace_id: workspace,
                category_id: source_id,
                target_tree_code: update.tree_code,
                target_category_id: target.id,
                updated_at: new Date(),
                updated_by: context.event.context.user.id
              });
              await recordAudit(tx, audit, [
                {
                  kind: 'category_mapping',
                  targetId: `${source_id}:${update.tree_code}`,
                  label: `${source.label} → ${target.label}`,
                  action: 'migrate',
                  old: { target_category_id: from.id },
                  new: { target_category_id: target.id }
                }
              ]);
              mappings++;
              continue;
            }
            for (const entity of await tx.categories.listEntityIds(workspace, from.id)) {
              await tx.categories.removeFromCategory(workspace, entity, from.id);
              await tx.categories.addToCategory(workspace, entity, target.id, new Date());
              await recordChanges(tx, audit, [
                categoryChange(entity, from, true),
                categoryChange(entity, target, false)
              ]);
              records.add(entity);
            }
          }
          await tx.categories.setUpdateKept(workspace, id, [...kept]);
          if (mappings > 0) await markReadinessStale(tx, workspace);
          return { mappings, records: records.size };
        });
      })
    }
  });
};

export const createTaxonomiesHandler = (
  db: DatabaseAdapter,
  maxFileBytes: number,
  config: AiConfig,
  model: AiModel = askModel
) =>
  createOrpcHandler(createTaxonomiesRouter(db, maxFileBytes, { config, model }), event => ({
    db,
    event: event as AuthenticatedEvent
  }));
