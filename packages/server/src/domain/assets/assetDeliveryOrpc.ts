import { assetDeliveryContract } from '@hyllahq/api-types/assetDeliveryContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';
import {
  refreshAllCompleteness,
  refreshCompletenessBelow
} from '../completeness/completenessService';
import { openChangeSet } from '../history/historyService';
import { isViewable, viewableLocales } from '../workspace/recordAccess';
import { channelsOf, recordChannelChange } from './assetLinkHistory';
import { enqueueRenditions } from './assetRenditionStore';
import { loadChannelDelivery, toRule } from './channelAssetService';
import type { ChannelAssetConfigDb } from './db/assetDeliveryDatabase';
import { renditionSpec } from './resolveChannelAssets';
import { toAssets } from './assetService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(assetDeliveryContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const toConfig = (config: ChannelAssetConfigDb) => ({
  channel: config.channel_code,
  renditions: config.renditions,
  video: config.video,
  document: config.document,
  rules: config.rules.map(toRule),
  public_images: config.public_images
});

const router = base.router({
  channelAssets: {
    get: base.channelAssets.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return toConfig(
        await context.db.assetDelivery.getChannelConfig(input.workspace, input.channel)
      );
    }),

    put: base.channelAssets.put.handler(async ({ input, context }) => {
      const { workspace, channel } = input;
      const existing = found(
        await context.db.locales.getChannel(workspace, channel),
        'Channel not found'
      );
      const codes = input.renditions.map(rendition => rendition.code);
      if (new Set(codes).size !== codes.length) throw badRequest('Rendition codes must be unique');
      const ruleIds = input.rules.map(rule => rule.id);
      if (new Set(ruleIds).size !== ruleIds.length) throw badRequest('Rule ids must be unique');
      const roles = new Set((await context.db.assetLinks.listRoles(workspace)).map(r => r.code));
      for (const rule of input.rules) {
        if (rule.role !== null && !roles.has(rule.role)) {
          throw badRequest(`Asset role '${rule.role}' not found`);
        }
        if ((rule.type === 'min_count' || rule.type === 'max_count') && rule.count === null) {
          throw badRequest('A rule on a number of assets needs a count');
        }
      }
      const before = await context.db.assetDelivery.getChannelConfig(workspace, channel);
      const config: ChannelAssetConfigDb = {
        channel_code: channel,
        video: input.video,
        document: input.document,
        public_images: input.public_images,
        renditions: input.renditions,
        rules: input.rules.map(rule => ({
          id: rule.id,
          type: rule.type,
          role_code: rule.role,
          count: rule.type === 'min_count' || rule.type === 'max_count' ? rule.count : null
        }))
      };
      const specs = (renditions: ChannelAssetConfigDb['renditions']) =>
        renditions.map(rendition => `${rendition.code}${renditionSpec(rendition)}`).join('|');
      const renditionsChanged = specs(before.renditions) !== specs(config.renditions);
      await context.db.core.transaction(async tx => {
        await tx.assetDelivery.replaceChannelConfig(workspace, config);
        await recordAudit(tx, auditContextOf(context.event, workspace), [
          {
            kind: 'channel',
            targetId: existing.code,
            label: existing.label,
            action: 'update',
            old: { assets: toConfig(before) },
            new: { assets: toConfig(config) }
          }
        ]);
        // Images are made again, or their renditions removed, in the background
        if (renditionsChanged) {
          for (const id of await tx.assetDelivery.listImageAssetIds(workspace)) {
            await enqueueRenditions(tx, workspace, id);
          }
        }
        await refreshAllCompleteness(tx, workspace);
      });
      return toConfig(config);
    })
  },

  assetPreview: {
    get: base.assetPreview.get.handler(async ({ input, context }) => {
      const { workspace, id, channel, locale } = input;
      await requireWorkspace(context.db, workspace);
      found(await context.db.entities.getEntity(workspace, id), 'Entity not found');
      found(await context.db.locales.getChannel(workspace, channel), 'Channel not found');
      found(await context.db.locales.getLocale(workspace, locale), 'Locale not found');
      const locales = await viewableLocales(
        context.db,
        context.event.context.access!,
        workspace,
        id
      );
      if (!isViewable(locales, locale)) {
        throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
      }
      const delivery = await loadChannelDelivery(
        context.db,
        workspace,
        id,
        channel,
        locale,
        locales
      );
      const assets = new Map(
        (
          await toAssets(
            context.db,
            workspace,
            delivery.entries.map(entry => entry.asset)
          )
        ).map(asset => [asset.id, asset])
      );
      return {
        items: delivery.entries.map(entry => ({
          link_id: entry.link.id,
          entity_id: entry.link.entity_id,
          asset: assets.get(entry.asset.id)!,
          role: entry.link.role_code,
          depth: entry.depth,
          delivered: entry.delivered,
          reason: entry.reason,
          as: entry.as,
          renditions: entry.renditions,
          alt: entry.alt,
          alt_locale: entry.alt_locale,
          version_locale: entry.version_locale,
          caption_locale: entry.caption_locale
        })),
        rules: delivery.rules
      };
    })
  },

  assetLinkChannels: {
    set: base.assetLinkChannels.set.handler(async ({ input, context }) => {
      const { workspace, id, link: linkId } = input;
      await requireWorkspace(context.db, workspace);
      found(await context.db.entities.getEntity(workspace, id), 'Entity not found');
      const known = new Set(
        (await context.db.locales.listChannels(workspace)).map(channel => channel.code)
      );
      const channels = [...new Set(input.channels)];
      for (const code of channels) {
        if (!known.has(code)) throw badRequest(`Channel '${code}' not found`);
      }
      const actor = context.event.context.user.id;
      await context.db.core.transaction(async tx => {
        // Take the workspace write lock before reading the channels the history starts from
        const changeSet = await openChangeSet(tx, { workspaceId: workspace, actor });
        const link = await tx.assetLinks.getLink(workspace, linkId);
        if (link === null || link.entity_id !== id) {
          throw new ORPCError('NOT_FOUND', { message: 'Asset link not found' });
        }
        const before = await channelsOf(tx, link);
        await tx.assetDelivery.setLinkChannels(workspace, linkId, channels);
        await recordChannelChange(
          tx,
          { workspaceId: workspace, actor, changeSet },
          link,
          before,
          channels
        );
        // What a channel is delivered counts towards its rules, for the record and below it
        await refreshCompletenessBelow(tx, workspace, [id]);
      });
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as assetDeliveryRouter };

export const createAssetDeliveryHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
