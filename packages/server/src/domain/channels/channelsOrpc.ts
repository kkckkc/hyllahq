import { renditionsWithFiles } from '../assets/retiredRenditions';
import { criteriaProblems, requireCriteria } from '../filters/typedCriteria';
import { isDeferred } from '../../utils/deferredRefresh';
import { previewChannelCriteria, reconcileChannel } from './channelCriteria';
import { requireNoCycle } from '../filters/criteriaGraph';
import { markReadinessStale } from '../readiness/markStale';
import { rebuildAllProjections } from '../values/valueService';
import { refreshAllCompleteness } from '../completeness/completenessService';
import {
  type Channel,
  channelsContract,
  CONTENT_KINDS,
  type ContentGeneration,
  type SettingSource
} from '@hyllahq/api-types/channelsContract';
import { implement, ORPCError } from '@orpc/server';
import { followRenamedFields } from './channelTargets';
import type { DatabaseAdapter } from '../../db/database';
import { modelLabeller } from '../locales/modelLabels';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import type {
  ChannelAttributeMapping,
  ChannelDb,
  ChannelTreeLink
} from '../locales/db/localesDatabase';
import type { FileStorage } from '../../storage/fileStorage';
import { recordChannelChange } from '../assets/assetLinkHistory';
import { removeRenditionFiles } from '../assets/assetRenditionStore';
import { openChangeSet } from '../history/historyService';
import { channelTrees } from '../categories/taxonomy/exportTaxonomy';
import { loadFieldNames, withSentNames } from './fieldNames';
import { withLinkValues, withoutLinks } from '../deliveries/linkValues';
import { exportChannel } from './channelExport';
import { previewChannelField } from './channelFieldPreview';
import { resumeChannel } from './channelPause';
import { requireMappings, requireTemplates, requireUniqueFields } from './channelFieldRules';
import { exportStructuredData } from './structuredDataExport';
import { orVariantError } from '../variants/variantTree';

type Context = {
  db: DatabaseAdapter;
  storage: FileStorage;
  event: AuthenticatedEvent;
  publicAppUrl?: string | undefined;
};

const base = implement(channelsContract).$context<Context>().use(enforceAccess);

const toChannel = ({
  workspace_id,
  created_at: _created,
  paused,
  ...channel
}: ChannelDb): Channel => ({
  ...channel,
  paused: paused
    ? {
        at: paused.at.toISOString(),
        by: paused.by === null ? null : { id: paused.by, name: paused.by_name ?? paused.by }
      }
    : null,
  criteria: channel.criteria ?? null,
  content_generation: channel.content_generation ?? null,
  requires_category: channel.requires_category ?? false,
  locales_from: channel.locales_from ?? 'channel',
  currencies_from: channel.currencies_from ?? 'channel',
  workspace: workspace_id
});

/** An unknown locale is the caller's mistake. */
const orUnknownLocale = async <T>(promise: Promise<T>): Promise<T> => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'foreign') {
      throw new ORPCError('BAD_REQUEST', {
        message: 'A locale of the channel was not found'
      });
    }
    throw error;
  }
};

const requireContentTargets = async (
  db: DatabaseAdapter,
  workspace: string,
  generation: ContentGeneration | null
) => {
  if (!generation) return;
  const attributes = await db.attributes.listAttributes(workspace, true);
  const used = new Set<string>();
  for (const kind of CONTENT_KINDS) {
    const target = generation[kind];
    if (!target) continue;
    const attribute = attributes.find(candidate => candidate.code === target.attribute);
    if (
      !attribute?.scopable ||
      !attribute.localizable ||
      (kind === 'bullets'
        ? attribute.type !== 'rich_text'
        : !['text', 'rich_text'].includes(attribute.type))
    ) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Invalid content attribute '${target.attribute}' for ${kind}`
      });
    }
    if (used.has(target.attribute))
      throw new ORPCError('BAD_REQUEST', { message: 'A content attribute can only be used once' });
    used.add(target.attribute);
  }
};

type MappingInput = Omit<ChannelAttributeMapping, 'passport_access'> & {
  passport_access?: ChannelAttributeMapping['passport_access'] | undefined;
};

/** A caller that does not know of passport access must not make a restricted attribute public. */
const withPassportAccess = (
  mappings: readonly MappingInput[],
  existing: readonly ChannelAttributeMapping[] = []
): ChannelAttributeMapping[] =>
  mappings.map(mapping => ({
    ...mapping,
    passport_access:
      mapping.passport_access ??
      existing.find(({ attribute_id }) => attribute_id === mapping.attribute_id)?.passport_access ??
      'public'
  }));

const uniqueCodes = (codes: readonly string[]) => [...new Set(codes)].sort();

type Codes = { codes: string[]; from: SettingSource };

/**
 * The locales or currencies of a channel: its own when a list is given, those of its catalog for
 * null, and what it had when left out. One that leaves its catalog for none keeps what it followed.
 */
const resolveCodes = (
  given: readonly string[] | null | undefined,
  existing: Codes,
  ofCatalog: readonly string[] | null
): Codes => {
  if (given) return { codes: uniqueCodes(given), from: 'channel' };
  if (given === null && ofCatalog === null) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Only a channel in a catalog can follow its locales and currencies'
    });
  }
  const follows = given === null || existing.from === 'catalog';
  return follows && ofCatalog !== null
    ? { codes: [...ofCatalog], from: 'catalog' }
    : { codes: existing.codes, from: 'channel' };
};

/** Keep the catalog available until the channel assignment commits. */
const requireCatalog = async (tx: DatabaseAdapter, workspace: string, code: string | null) => {
  if (code === null) return null;
  const catalog = await tx.catalogs.getCatalogForAssignment(workspace, code);
  if (catalog === null) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The catalog of the channel was not found'
    });
  }
  return catalog;
};

/**
 * A channel uses trees of its own catalog and of the workspace. A tree of another catalog is the
 * caller's mistake.
 */
const requireTrees = async (
  db: DatabaseAdapter,
  workspace: string,
  catalogCode: string | null,
  links: ChannelTreeLink[]
) => {
  for (const { tree_code } of links) {
    const tree = await db.categories.getTree(workspace, tree_code);
    if (tree === null) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Category tree ${tree_code} was not found`
      });
    }
    if (tree.catalog_code !== null && tree.catalog_code !== catalogCode) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Category tree ${tree_code} belongs to another catalog than the channel`
      });
    }
  }
};

/**
 * Takes a channel about to be deleted off the asset links limited to it, writing that to the history
 * of their records. A link limited to nothing else would go to every channel instead, so it keeps
 * the channel from being deleted. Run in the transaction that deletes the channel.
 */
const releaseAssetLinks = async (
  tx: DatabaseAdapter,
  workspace: string,
  actor: string,
  channel: string
) => {
  // Take the workspace write lock before reading the links to check and change
  const changeSet = await openChangeSet(tx, {
    workspaceId: workspace,
    actor,
    message: `Deleted channel ${channel}`
  });
  const links = [];
  for (const { link_id, channels } of await tx.assetDelivery.listLinksOfChannel(
    workspace,
    channel
  )) {
    const link = await tx.assetLinks.getLink(workspace, link_id);
    if (link !== null) links.push({ link, channels });
  }

  const only = links.filter(({ channels }) => channels.length === 1);
  if (only.length > 0) {
    const names = new Set<string>();
    for (const assetId of new Set(only.map(({ link }) => link.asset_id))) {
      if (names.size === 5) break;
      const asset = await tx.assets.getAsset(workspace, assetId);
      if (asset !== null) names.add(asset.name);
    }
    const counted = only.length === 1 ? '1 asset link is' : `${only.length} asset links are`;
    throw new ORPCError('CONFLICT', {
      message: `${counted} limited to only this channel (${[...names].join(', ')}). Change the channels of the links or unlink them first`
    });
  }

  for (const { link, channels } of links) {
    await recordChannelChange(
      tx,
      { workspaceId: workspace, actor, changeSet },
      link,
      channels,
      channels.filter(code => code !== channel)
    );
  }
};

/** A channel can only require a category that it has a tree for. */
const requireCategorySource = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: Pick<ChannelDb, 'category_trees' | 'requires_category'>
) => {
  if (!channel.requires_category) return;
  const trees = channelTrees(channel, await db.categories.listTrees(workspace));
  if (trees.classification === null && trees.navigation.length === 0) {
    throw new ORPCError('BAD_REQUEST', {
      message:
        'A channel that requires a category needs an imported taxonomy to classify by, or a navigation tree'
    });
  }
};

/** A channel as it is logged; pausing it is logged by itself. */
const channelState = ({ paused: _paused, ...channel }: ChannelDb) => snapshot(channel);

/** Pauses or resumes a channel, and logs it unless it was so already. */
const changePause = (
  { db, event }: Context,
  { workspace, channel: code }: { workspace: string; channel: string },
  change: (tx: DatabaseAdapter, user: string) => Promise<boolean>,
  paused: boolean
) =>
  db.core.transaction(async tx => {
    await requireWorkspace(tx, workspace);
    const changed = await change(tx, event.context.user.id);
    const channel = found(await tx.locales.getChannel(workspace, code), 'Channel not found');
    if (changed) {
      await recordAudit(tx, auditContextOf(event, workspace), [
        {
          kind: 'channel',
          targetId: channel.code,
          label: channel.label,
          action: 'update',
          old: { paused: !paused },
          new: { paused }
        }
      ]);
    }
    return toChannel(channel);
  });

const uniqueLinks = (links: ChannelTreeLink[]) => [
  ...new Map(links.map(link => [`${link.tree_code}|${link.role}`, link])).values()
];

const channels = base.channels;

const router = base.router({
  channels: {
    list: channels.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.locales.listChannels(input.workspace)).map(toChannel);
    }),

    create: channels.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const categoryTrees = uniqueLinks(input.category_trees);
      const settings: ChannelDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        catalog_code: input.catalog_code,
        criteria: input.criteria,
        category_trees: categoryTrees,
        requires_category: input.requires_category,
        locale_codes: [],
        syndication_level: input.syndication_level,
        currency_codes: [],
        attribute_mappings: withPassportAccess(input.attribute_mappings),
        templates: input.templates,
        content_generation: input.content_generation,
        created_at: new Date()
      };
      const created = await orConflict(
        orUnknownLocale(
          context.db.core.transaction(async tx => {
            const catalog = await requireCatalog(tx, input.workspace, settings.catalog_code);
            if (input.criteria) await requireCriteria(tx, input.workspace, input.criteria);
            const none: Codes = { codes: [], from: catalog ? 'catalog' : 'channel' };
            const locales = resolveCodes(input.locale_codes, none, catalog?.locale_codes ?? null);
            const currencies = resolveCodes(
              input.currency_codes,
              none,
              catalog?.currency_codes ?? null
            );
            const channel: ChannelDb = {
              ...settings,
              locale_codes: locales.codes,
              locales_from: locales.from,
              currency_codes: currencies.codes,
              currencies_from: currencies.from
            };
            await requireTrees(tx, input.workspace, channel.catalog_code, categoryTrees);
            await requireCategorySource(tx, input.workspace, channel);
            await requireMappings(tx, input.workspace, channel.attribute_mappings);
            await requireTemplates(tx, input.workspace, channel.templates);
            requireUniqueFields(channel.attribute_mappings, channel.templates);
            await requireContentTargets(tx, input.workspace, input.content_generation);
            await tx.locales.createChannel(channel);
            await requireNoCycle(tx, input.workspace);
            if (channel.criteria && !isDeferred('smart_categories')) {
              await reconcileChannel(tx, input.workspace, channel);
            }
            await markReadinessStale(tx, input.workspace);
            await recordAudit(tx, auditContextOf(context.event, input.workspace), [
              {
                kind: 'channel',
                targetId: channel.code,
                label: channel.label,
                action: 'create',
                new: channelState(channel)
              }
            ]);
            return channel;
          })
        ),
        'Channel'
      );
      return toChannel(created);
    }),

    update: channels.update.handler(({ input, context }) =>
      orUnknownLocale(
        context.db.core.transaction(async tx => {
          const existing = found(
            await tx.locales.getChannel(input.workspace, input.channel),
            'Channel not found'
          );
          const catalogCode =
            input.catalog_code === undefined ? existing.catalog_code : input.catalog_code;
          const catalog = await requireCatalog(tx, input.workspace, catalogCode);
          if (input.criteria) await requireCriteria(tx, input.workspace, input.criteria);
          const locales = resolveCodes(
            input.locale_codes,
            { codes: existing.locale_codes, from: existing.locales_from ?? 'channel' },
            catalog?.locale_codes ?? null
          );
          const currencies = resolveCodes(
            input.currency_codes,
            { codes: existing.currency_codes, from: existing.currencies_from ?? 'channel' },
            catalog?.currency_codes ?? null
          );
          const categoryTrees = input.category_trees
            ? uniqueLinks(input.category_trees)
            : existing.category_trees;
          // A move can make an existing category tree incompatible with the channel.
          if (input.catalog_code !== undefined || input.category_trees) {
            await requireTrees(tx, input.workspace, catalogCode, categoryTrees);
          }
          const mappings =
            input.attribute_mappings &&
            withPassportAccess(input.attribute_mappings, existing.attribute_mappings);
          if (mappings) {
            await requireMappings(tx, input.workspace, mappings);
          }
          if (input.templates) await requireTemplates(tx, input.workspace, input.templates);
          if (mappings || input.templates) {
            requireUniqueFields(
              mappings ?? existing.attribute_mappings,
              input.templates ?? existing.templates
            );
          }
          const updated: ChannelDb = {
            ...existing,
            label: input.label ?? existing.label,
            catalog_code: catalogCode,
            criteria: input.criteria === undefined ? (existing.criteria ?? null) : input.criteria,
            category_trees: categoryTrees,
            requires_category: input.requires_category ?? existing.requires_category ?? false,
            locale_codes: locales.codes,
            locales_from: locales.from,
            syndication_level:
              input.syndication_level === undefined
                ? existing.syndication_level
                : input.syndication_level,
            currency_codes: currencies.codes,
            currencies_from: currencies.from,
            attribute_mappings: mappings ?? existing.attribute_mappings,
            templates: input.templates ?? existing.templates,
            content_generation:
              input.content_generation === undefined
                ? (existing.content_generation ?? null)
                : input.content_generation
          };
          if (input.content_generation !== undefined)
            await requireContentTargets(tx, input.workspace, input.content_generation);
          await requireCategorySource(tx, input.workspace, updated);
          await tx.locales.updateChannel(input.workspace, input.channel, updated);
          await followRenamedFields(
            tx,
            auditContextOf(context.event, input.workspace),
            existing,
            updated
          );
          if (updated.catalog_code !== existing.catalog_code || input.criteria) {
            await requireNoCycle(tx, input.workspace);
          }
          // Changed conditions apply at once, unless what they look at is still to be rebuilt
          if (input.criteria === null || (input.criteria && !isDeferred('smart_categories'))) {
            await reconcileChannel(tx, input.workspace, updated);
          }
          // Its level, category requirement, trees and mappings all decide what is ready
          await markReadinessStale(tx, input.workspace);
          await recordAudit(tx, auditContextOf(context.event, input.workspace), [
            {
              kind: 'channel',
              targetId: updated.code,
              label: updated.label,
              action: 'update',
              old: channelState(existing),
              new: channelState(updated)
            }
          ]);
          if (updated.catalog_code !== existing.catalog_code) {
            // The channel shows the content of its catalog. Also rescores completeness
            await rebuildAllProjections(tx, input.workspace);
            await refreshAllCompleteness(tx, input.workspace);
          } else if (updated.locale_codes.join() !== existing.locale_codes.join()) {
            // The locales a channel serves decide what its records are scored on
            await refreshAllCompleteness(tx, input.workspace);
          }
          return toChannel(updated);
        })
      )
    ),

    delete: channels.delete.handler(async ({ input, context }) => {
      const existing = found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      if (await context.db.locales.isChannelInUse(input.workspace, input.channel)) {
        throw new ORPCError('CONFLICT', {
          message: 'The channel is still used by a requirement or a value'
        });
      }
      // Renditions are not tied to the channel in the database, so that their files can be found
      const renditions = await renditionsWithFiles(context.db, input.workspace, {
        channel: input.channel
      });
      await context.db.core.transaction(async tx => {
        await releaseAssetLinks(tx, input.workspace, context.event.context.user.id, input.channel);
        for (const rendition of renditions) {
          await tx.assetDelivery.deleteRetiredRendition(input.workspace, rendition.file_key);
          await tx.assetDelivery.deleteRendition(
            input.workspace,
            rendition.asset_id,
            rendition.channel_code,
            rendition.rendition_code
          );
        }
        await tx.locales.deleteChannel(input.workspace, input.channel);
        await recordAudit(tx, auditContextOf(context.event, input.workspace), [
          {
            kind: 'channel',
            targetId: existing.code,
            label: existing.label,
            action: 'delete',
            old: channelState(existing)
          }
        ]);
      });
      await removeRenditionFiles(context.storage, input.workspace, renditions);
      return { ok: true };
    }),

    previewCriteria: channels.previewCriteria.handler(async ({ input, context }) => {
      const { workspace, catalog_code, criteria } = input;
      const { db } = context;
      await requireWorkspace(db, workspace);
      if (catalog_code !== null) {
        found(await db.catalogs.getCatalog(workspace, catalog_code), 'Catalog not found');
      }
      await requireCriteria(db, workspace, criteria, false);
      const access = context.event.context.access!;
      return previewChannelCriteria(
        db,
        access,
        workspace,
        catalog_code,
        criteria,
        await modelLabeller(db, workspace, context.event)
      );
    }),

    previewField: channels.previewField.handler(async ({ input, context }) => {
      const { workspace, locale, replaces, mapping, template } = input;
      const channel = found(
        await context.db.locales.getChannel(workspace, input.channel),
        'Channel not found'
      );
      return previewChannelField(
        context.db,
        channel,
        { locale: locale === '*' ? '' : locale, replaces, mapping, template },
        context.event.context.access!,
        context.publicAppUrl
      );
    }),

    problems: channels.problems.handler(async ({ input, context }) => {
      const { criteria } = found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return criteriaProblems(context.db, input.workspace, criteria);
    }),

    pause: channels.pause.handler(({ input, context }) =>
      changePause(
        context,
        input,
        (tx, by) =>
          tx.locales.setChannelPause(input.workspace, input.channel, { at: new Date(), by }),
        true
      )
    ),

    resume: channels.resume.handler(({ input, context }) =>
      changePause(
        context,
        input,
        (tx, user) => resumeChannel(tx, input.workspace, input.channel, user),
        false
      )
    ),

    export: channels.export.handler(async ({ input, context }) => {
      const channel = found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      const locale = input.locale === '*' ? '' : input.locale;
      const exported = await exportChannel(
        context.db,
        channel,
        locale,
        context.event.context.access!,
        undefined,
        { links: true }
      );
      return withSentNames(
        exported
          .filter(entity => !entity.missing_category && !entity.failed_checks)
          .map(entity => withoutLinks(withLinkValues(entity, 'json', context.publicAppUrl))),
        await loadFieldNames(context.db, channel)
      );
    }),

    structuredData: channels.structuredData.handler(async ({ input, context }) => {
      const channel = found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return orVariantError(
        exportStructuredData(
          context.db,
          channel,
          input.id,
          input.locale === '*' ? '' : input.locale,
          context.event.context.access!,
          context.publicAppUrl
        )
      );
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as channelsRouter };

export const createChannelsHandler = (
  db: DatabaseAdapter,
  storage: FileStorage,
  publicAppUrl?: string
) =>
  createOrpcHandler(router, event => ({
    db,
    storage,
    publicAppUrl,
    event: event as AuthenticatedEvent
  }));
