import { type Channel, channelsContract } from '@hyllahq/api-types/channelsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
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

/** An unknown locale is the caller's mistake. */
const orUnknownLocale = async <T>(promise: Promise<T>): Promise<T> => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'foreign') {
      throw new ORPCError('BAD_REQUEST', { message: 'A locale of the channel was not found' });
    }
    throw error;
  }
};

const channels = base.channels;

const router = base.router({
  channels: {
    list: channels.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.locales.listChannels(input.workspace)).map(toChannel);
    }),

    create: channels.create.use(requireAdmin).handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const channel: ChannelDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        locale_codes: [...new Set(input.locale_codes)].sort(),
        syndication_level: input.syndication_level,
        created_at: new Date()
      };
      await orConflict(
        orUnknownLocale(context.db.core.transaction(tx => tx.locales.createChannel(channel))),
        'Channel'
      );
      return toChannel(channel);
    }),

    update: channels.update.use(requireAdmin).handler(async ({ input, context }) => {
      const existing = found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      const updated: ChannelDb = {
        ...existing,
        label: input.label ?? existing.label,
        locale_codes: input.locale_codes
          ? [...new Set(input.locale_codes)].sort()
          : existing.locale_codes,
        syndication_level:
          input.syndication_level === undefined
            ? existing.syndication_level
            : input.syndication_level
      };
      await orUnknownLocale(
        context.db.core.transaction(tx =>
          tx.locales.updateChannel(input.workspace, input.channel, updated)
        )
      );
      return toChannel(updated);
    }),

    delete: channels.delete.use(requireAdmin).handler(async ({ input, context }) => {
      found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      if (await context.db.locales.isChannelInUse(input.workspace, input.channel)) {
        throw new ORPCError('CONFLICT', {
          message: 'The channel is still used by a category tree, a requirement or a value'
        });
      }
      await context.db.core.transaction(tx =>
        tx.locales.deleteChannel(input.workspace, input.channel)
      );
      return { ok: true };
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
