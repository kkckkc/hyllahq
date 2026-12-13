import { randomUUID } from 'node:crypto';
import { type Access, localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import {
  type QualityCriterion,
  type QualityCriterionInput,
  qualityContract
} from '@hyllahq/api-types/qualityContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { readTitles } from '../variants/variantTree';
import {
  isViewable,
  valueReachesOf,
  viewableLocales,
  viewableValues
} from '../workspace/recordAccess';
import type { QualityCriterionDb, QualityFilter } from './db/qualityDatabase';
import { markQualityStale } from './markStale';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent; spellChecker: string };

const base = implement(qualityContract).$context<Context>().use(enforceAccess);

const toApi = (criterion: QualityCriterionDb) =>
  ({
    id: criterion.id,
    entity_type_id: criterion.entity_type_id,
    kind: criterion.kind,
    channel: criterion.channel === '' ? null : criterion.channel,
    weight: criterion.weight,
    config: criterion.config
  }) as QualityCriterion;

const invalid = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** What a criterion refers to must exist, or it would never be judged. */
const checkCriterion = async (
  db: DatabaseAdapter,
  workspace: string,
  criterion: QualityCriterionInput
) => {
  if (criterion.channel !== null) {
    const channels = await db.locales.listChannels(workspace);
    if (!channels.some(c => c.code === criterion.channel)) {
      throw invalid(`Channel '${criterion.channel}' not found`);
    }
  }
  const attributeIds =
    criterion.kind === 'text_length'
      ? [criterion.config.attribute_id]
      : criterion.kind === 'spelling'
        ? criterion.config.attribute_ids
        : [];
  for (const id of attributeIds) {
    if (!(await db.attributes.getAttribute(workspace, id))) throw invalid('Attribute not found');
  }
  if (criterion.kind === 'image_count' && criterion.config.role_code !== undefined) {
    const roles = await db.assetLinks.listRoles(workspace);
    if (!roles.some(role => role.code === criterion.config.role_code)) {
      throw invalid(`Asset role '${criterion.config.role_code}' not found`);
    }
  }
};

/** The title of each record, or of its nearest ancestor with one, as variants often have none. */
const inheritedTitles = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  ids: string[]
) => {
  const result = new Map<string, string>();
  // Which record each one still without a title is looking at
  let looking = new Map(ids.map(id => [id, id]));
  while (looking.size > 0) {
    const at = [...new Set(looking.values())];
    const titles = await readTitles(
      db,
      workspace,
      at,
      await valueReachesOf(db, access, workspace, at)
    );
    const next = new Map<string, string>();
    for (const [id, current] of looking) {
      const title = titles.get(current);
      if (title !== null && title !== undefined) result.set(id, title);
      else {
        const parent = (await db.entities.getEntity(workspace, current))?.parent_id;
        if (parent) next.set(id, parent);
      }
    }
    looking = next;
  }
  return result;
};

/** Those who view only some catalogs see only the records in them. */
const filterFor = (context: Context, entityTypeId: string | undefined): QualityFilter => {
  const reach = scopeOf(context.event.context.access!, 'data.view');
  return {
    ...(entityTypeId === undefined ? {} : { entity_type_id: entityTypeId }),
    ...(reach === 'all' ? {} : { in_catalogs: reach })
  };
};

const router = base.router({
  quality: {
    listCriteria: base.quality.listCriteria.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.quality.listCriteria(input.workspace, input.entity_type_id)).map(
        toApi
      );
    }),

    createCriterion: base.quality.createCriterion.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const type = await db.entities.getEntityType(input.workspace, input.entity_type_id);
      found(type, 'Entity type not found');
      await checkCriterion(db, input.workspace, input.criterion);
      const criterion: QualityCriterionDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        entity_type_id: input.entity_type_id,
        kind: input.criterion.kind,
        channel: input.criterion.channel ?? '',
        weight: input.criterion.weight,
        config: input.criterion.config,
        created_at: new Date()
      };
      await db.core.transaction(async tx => {
        await tx.quality.createCriterion(criterion);
        await markQualityStale(tx, input.workspace, { entityTypeId: input.entity_type_id });
      });
      return toApi(criterion);
    }),

    updateCriterion: base.quality.updateCriterion.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const current = found(
        await db.quality.getCriterion(input.workspace, input.id),
        'Criterion not found'
      );
      await checkCriterion(db, input.workspace, input.criterion);
      const criterion: QualityCriterionDb = {
        ...current,
        kind: input.criterion.kind,
        channel: input.criterion.channel ?? '',
        weight: input.criterion.weight,
        config: input.criterion.config
      };
      await db.core.transaction(async tx => {
        await tx.quality.updateCriterion(criterion);
        await markQualityStale(tx, input.workspace, { entityTypeId: current.entity_type_id });
      });
      return toApi(criterion);
    }),

    deleteCriterion: base.quality.deleteCriterion.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const current = found(
        await db.quality.getCriterion(input.workspace, input.id),
        'Criterion not found'
      );
      const type = current.entity_type_id;
      await db.core.transaction(async tx => {
        await tx.quality.deleteCriterion(input.workspace, input.id);
        if ((await tx.quality.listCriteria(input.workspace, type)).length === 0) {
          await tx.quality.deleteScoresOfType(input.workspace, type);
        } else await markQualityStale(tx, input.workspace, { entityTypeId: type });
      });
      return { success: true as const };
    }),

    get: base.quality.get.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(await db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const access = context.event.context.access!;
      const locales = await viewableLocales(db, access, input.workspace, input.id);
      const readable = await viewableValues(db, access, input.workspace, input.id);
      const pending = await db.quality.isStale(input.workspace, input.id);
      const rows = await db.quality.listScores(input.workspace, input.id);
      return {
        spell_checker: context.spellChecker,
        pending,
        cells: rows
          .filter(row => isViewable(locales, row.locale))
          .map(row => ({
            ...row,
            criteria: row.criteria.map(result => ({
              ...result,
              attribute_ids: result.attribute_ids.filter(id => readable(id, row.locale))
            })),
            spelling: row.spelling.filter(entry => readable(entry.attribute_id, row.locale))
          }))
      };
    }),

    overview: base.quality.overview.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const locales = localesAnywhere(context.event.context.access!, 'data.view');
      const rows = await context.db.quality.overview(
        input.workspace,
        filterFor(context, input.entity_type_id)
      );
      return {
        cells: rows
          .filter(row => isViewable(locales, row.locale))
          .map(({ total, ...row }) => ({ ...row, score: Math.floor(total / row.entities) }))
      };
    }),

    lowest: base.quality.lowest.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const access = context.event.context.access!;
      if (!isViewable(localesAnywhere(access, 'data.view'), input.locale)) return { items: [] };
      const rows = await db.quality.lowest(input.workspace, {
        ...filterFor(context, input.entity_type_id),
        channel: input.channel,
        locale: input.locale,
        limit: input.limit
      });
      const titles = await inheritedTitles(
        db,
        access,
        input.workspace,
        rows.map(row => row.entity_id)
      );
      return { items: rows.map(row => ({ ...row, title: titles.get(row.entity_id) ?? null })) };
    }),

    listIgnoredWords: base.quality.listIgnoredWords.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return context.db.quality.listIgnoredWords(input.workspace);
    }),

    addIgnoredWord: base.quality.addIgnoredWord.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      if (input.locale !== '' && !(await db.locales.getLocale(input.workspace, input.locale))) {
        throw invalid(`Locale '${input.locale}' not found`);
      }
      const word = {
        id: randomUUID(),
        workspace_id: input.workspace,
        locale: input.locale,
        word: input.word,
        created_at: new Date()
      };
      try {
        await db.core.transaction(async tx => {
          await tx.quality.addIgnoredWord(word);
          await markQualityStale(tx, input.workspace);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw new ORPCError('CONFLICT', { message: 'The word is already ignored' });
        }
        throw error;
      }
      return word;
    }),

    removeIgnoredWord: base.quality.removeIgnoredWord.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await context.db.core.transaction(async tx => {
        if (!(await tx.quality.deleteIgnoredWord(input.workspace, input.id))) {
          throw new ORPCError('NOT_FOUND', { message: 'Word not found' });
        }
        await markQualityStale(tx, input.workspace);
      });
      return { success: true as const };
    }),

    recheck: base.quality.recheck.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await markQualityStale(context.db, input.workspace);
      return { success: true as const };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as qualityRouter };

export const createQualityHandler = (db: DatabaseAdapter, spellChecker: string) =>
  createOrpcHandler(router, event => ({
    db,
    spellChecker,
    event: event as AuthenticatedEvent
  }));
