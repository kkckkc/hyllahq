import { passportContract, type PassportSettings } from '@hyllahq/api-types/passportContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';
import { requireRecordRight } from '../workspace/recordAccess';
import type { ChannelPassportDb } from './db/passportDatabase';
import { itemLinks } from './itemLinks';
import { listItems } from './itemPassportService';
import { publishedRecord } from './passportService';
import { cannotRegister, type RegistryConfig } from './registry/registryService';
import { newGrant, toPassportGrant } from './passportGrants';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent; config: RegistryConfig };

const base = implement(passportContract).$context<Context>().use(enforceAccess);

const toSettings = (channel: string, passport: ChannelPassportDb | null): PassportSettings => ({
  channel,
  enabled: passport !== null,
  public: passport?.public ?? false,
  digital_link: {
    gtin_attribute: passport?.gtin_attribute ?? null,
    batch_attribute: passport?.batch_attribute ?? null,
    serial_attribute: passport?.serial_attribute ?? null,
    target_template: passport?.target_template ?? null
  },
  serial_items: passport?.serial_items ?? false
});

const settingsOf = async (db: DatabaseAdapter, workspace: string, channel: string) =>
  toSettings(channel, await db.passports.getPassport(workspace, channel));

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
    list: base.passport.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const passports = await context.db.passports.listPassports(input.workspace);
      return passports.map(passport => toSettings(passport.channel_code, passport));
    }),

    items: base.passport.items.handler(async ({ input, context }) => {
      const { db, event, config } = context;
      const { workspace, record, after, limit } = input;
      const channel = found(
        await db.locales.getChannel(workspace, input.channel),
        'Channel not found'
      );
      const passport = await db.passports.getPassport(workspace, input.channel);
      if (!passport?.serial_items) {
        throw new ORPCError('NOT_FOUND', { message: 'The channel has no passports of items' });
      }
      await requireRecordRight(db, event.context.access!, workspace, record, 'data.view', true);
      found(await publishedRecord(db, channel, record), 'The channel does not publish the record');
      const { items, next } = await listItems(db, workspace, record, { after, limit });
      const links = await itemLinks(
        db,
        config.publicAppUrl ?? event.url.origin,
        workspace,
        passport,
        record,
        items
      );
      const registry = await db.passportRegistry.getRegistry(workspace, input.channel);
      const registrations = new Map(
        registry === null
          ? []
          : (
              await db.passportRegistry.listItemRegistrations(
                workspace,
                registry.environment,
                links.map(({ id }) => id)
              )
            ).map(registration => [registration.item_id, registration])
      );
      return {
        items: links.map(link => {
          const registration = registrations.get(link.id);
          if (registration === undefined) return { ...link, registration: null };
          const { status, registration_id, identifier, problems } = registration;
          return { ...link, registration: { status, registration_id, identifier, problems } };
        }),
        next,
        registry: registry && {
          environment: registry.environment,
          ready: cannotRegister(passport, registry, config) === null
        }
      };
    }),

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
      if (input.serial_items && input.digital_link.serial_attribute !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'With passports of serial items the serial is theirs, not that of an attribute'
        });
      }
      // A passport that is off is not public
      const after: PassportSettings = {
        channel,
        enabled: input.enabled,
        public: input.enabled && input.public,
        digital_link: input.digital_link,
        serial_items: input.enabled && input.serial_items
      };
      await context.db.core.transaction(async tx => {
        if (after.enabled) {
          await tx.passports.setPassport(workspace, {
            channel_code: channel,
            public: after.public,
            ...after.digital_link,
            serial_items: after.serial_items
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
  },
  passportAccess: {
    list: base.passportAccess.list.handler(async ({ input, context }) => {
      const { workspace, channel } = input;
      found(await context.db.locales.getChannel(workspace, channel), 'Channel not found');
      return (await context.db.passports.listGrants(workspace, channel)).map(toPassportGrant);
    }),

    create: base.passportAccess.create.handler(async ({ input, context }) => {
      const { workspace, channel, name, audience } = input;
      const existing = found(
        await context.db.locales.getChannel(workspace, channel),
        'Channel not found'
      );
      const expiresAt = new Date(input.expires_at);
      if (expiresAt <= new Date()) {
        throw new ORPCError('BAD_REQUEST', { message: 'Expiry must be in the future' });
      }
      const records = [...new Set(input.records)];
      for (const record of records) {
        if ((await context.db.entities.getEntity(workspace, record)) === null) {
          throw new ORPCError('BAD_REQUEST', { message: `Record ${record} was not found` });
        }
      }
      const { grant, code } = newGrant({
        workspace_id: workspace,
        channel_code: channel,
        name,
        audience,
        record_ids: records,
        expires_at: expiresAt,
        created_by: context.event.context.user.id
      });
      const created = toPassportGrant(grant);
      await context.db.core.transaction(async tx => {
        await tx.passports.createGrant(grant);
        await recordAudit(tx, auditContextOf(context.event, workspace), [
          {
            kind: 'channel',
            targetId: existing.code,
            label: existing.label,
            action: 'update',
            old: { passport_access: null },
            new: { passport_access: created }
          }
        ]);
      });
      return { ...created, code };
    }),

    revoke: base.passportAccess.revoke.handler(async ({ input, context }) => {
      const { workspace, channel, id } = input;
      const existing = found(
        await context.db.locales.getChannel(workspace, channel),
        'Channel not found'
      );
      await context.db.core.transaction(async tx => {
        const revoked = toPassportGrant(
          found(
            await tx.passports.revokeGrant(workspace, channel, id, new Date()),
            'Access code not found'
          )
        );
        await recordAudit(tx, auditContextOf(context.event, workspace), [
          {
            kind: 'channel',
            targetId: existing.code,
            label: existing.label,
            action: 'update',
            old: { passport_access: { ...revoked, revoked_at: null } },
            new: { passport_access: revoked }
          }
        ]);
      });
      return { ok: true };
    })
  }
});

export const createPassportHandler = (db: DatabaseAdapter, config: RegistryConfig) =>
  createOrpcHandler(router, event => ({
    db,
    config,
    event: event as AuthenticatedEvent
  }));
