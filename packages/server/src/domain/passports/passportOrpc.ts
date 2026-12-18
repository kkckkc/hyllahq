import { passportContract, type PassportSettings } from '@hyllahq/api-types/passportContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(passportContract).$context<Context>().use(enforceAccess);

const settingsOf = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: string
): Promise<PassportSettings> => {
  const passport = await db.passports.getPassport(workspace, channel);
  return {
    channel,
    enabled: passport !== null,
    public: passport?.public ?? false,
    digital_link: {
      gtin_attribute: passport?.gtin_attribute ?? null,
      batch_attribute: passport?.batch_attribute ?? null,
      serial_attribute: passport?.serial_attribute ?? null,
      target_template: passport?.target_template ?? null
    }
  };
};

/** The attributes of a Digital Link hold text and are not scoped or localized. */
const requireLinkAttributes = async (
  db: DatabaseAdapter,
  workspace: string,
  link: PassportSettings['digital_link']
) => {
  const codes = [link.gtin_attribute, link.batch_attribute, link.serial_attribute];
  if (
    link.gtin_attribute === null &&
    (link.batch_attribute !== null || link.serial_attribute !== null)
  ) {
    throw new ORPCError('BAD_REQUEST', { message: 'A batch or serial needs a GTIN attribute' });
  }
  const attributes = await db.attributes.listAttributes(workspace, true);
  for (const code of codes) {
    if (code === null) continue;
    const attribute = attributes.find(candidate => candidate.code === code);
    if (attribute?.type !== 'text' || attribute.scopable || attribute.localizable) {
      throw new ORPCError('BAD_REQUEST', {
        message: `'${code}' is not a text attribute without scopes or locales`
      });
    }
  }
};

const router = base.router({
  passport: {
    get: base.passport.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return settingsOf(context.db, input.workspace, input.channel);
    }),

    put: base.passport.put.handler(async ({ input, context }) => {
      const { workspace, channel } = input;
      const existing = found(
        await context.db.locales.getChannel(workspace, channel),
        'Channel not found'
      );
      const before = await settingsOf(context.db, workspace, channel);
      await requireLinkAttributes(context.db, workspace, input.digital_link);
      // A passport that is off is not public
      const after: PassportSettings = {
        channel,
        enabled: input.enabled,
        public: input.enabled && input.public,
        digital_link: input.digital_link
      };
      await context.db.core.transaction(async tx => {
        if (after.enabled) {
          await tx.passports.setPassport(workspace, {
            channel_code: channel,
            public: after.public,
            ...after.digital_link
          });
        } else {
          await tx.passports.removePassport(workspace, channel);
        }
        await recordAudit(tx, auditContextOf(context.event, workspace), [
          {
            kind: 'channel',
            targetId: existing.code,
            label: existing.label,
            action: 'update',
            old: { passport: before },
            new: { passport: after }
          }
        ]);
      });
      return after;
    })
  }
});

export const createPassportHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
