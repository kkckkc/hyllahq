import { type Channel, channelsContract } from '@hyllahq/api-types/channelsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { flattenToLevel } from '../variants/flattenExport';
import { orVariantError } from '../variants/variantTree';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(channelsContract).$context<Context>();

const requireAdmin = base.middleware(({ context, next }) => {
  if (!context.event.context.user.is_admin) {
    throw new ORPCError('FORBIDDEN', { message: 'Administrator access required' });
  }
  return next();
});

const toChannel = ({ workspace_id, created_at: _created, ...channel }: ChannelDb): Channel => ({
  ...channel,
  workspace: workspace_id
});

const channels = base.channels;

const router = base.router({
  channels: {
    list: channels.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.locales.listChannels(input.workspace)).map(toChannel);
    }),

    update: channels.update.use(requireAdmin).handler(async ({ input, context }) => {
      found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      await context.db.locales.setChannelSyndicationLevel(
        input.workspace,
        input.channel,
        input.syndication_level
      );
      return toChannel(
        found(
          await context.db.locales.getChannel(input.workspace, input.channel),
          'Channel not found'
        )
      );
    }),

    export: channels.export.handler(async ({ input, context }) => {
      const channel = found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return orVariantError(
        flattenToLevel(context.db, channel, input.locale === '*' ? '' : input.locale)
      );
    })
  }
});

export const createChannelsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
