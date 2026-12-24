import type { RegistrySettings } from '@hyllahq/api-types/passportRegistry';
import { passportRegistryContract } from '@hyllahq/api-types/passportRegistryContract';
import { scopeOf } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../../middleware/auth';
import { enforceAccess } from '../../../utils/access';
import { createOrpcHandler } from '../../../utils/orpcHandler';
import { found } from '../../../utils/orpcHelpers';
import { encryptSecret, type EncryptionSecret } from '../../ai/aiEncryption';
import { recordAudit } from '../../audit/auditService';
import { enqueueJob } from '../../jobs/enqueueJob';
import type { LotDb } from '../../lots/db/lotsDatabase';
import type { ChannelDb } from '../../locales/db/localesDatabase';
import { requireRecordRight } from '../../workspace/recordAccess';
import type { PassportRegistrationDb, PassportRegistryDb } from '../db/passportRegistryDatabase';
import { publishedRecord } from '../passportService';
import { registryQueueJob, registrySubmitJob, resumeRegistrations } from './registrationJobs';
import { RegistryError } from './registryClient';
import { newRegistryKey } from './registryKeys';
import { cannotRegister, clientOf, queueItems, type RegistryConfig } from './registryService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent; config: RegistryConfig };

const base = implement(passportRegistryContract).$context<Context>().use(enforceAccess);

const keyOf = (id: string | null, pem: string | null, createdAt: Date | null) =>
  id === null || pem === null || createdAt === null
    ? null
    : { id, public_key: pem, created_at: createdAt.toISOString() };

const toSettings = async (
  db: DatabaseAdapter,
  registry: PassportRegistryDb
): Promise<RegistrySettings> => ({
  channel: registry.channel_code,
  environment: registry.environment,
  registrant: registry.registrant,
  client_id: registry.client_id,
  key: keyOf(registry.key_id, registry.key_public, registry.key_created_at),
  next_key: keyOf(registry.next_key_id, registry.next_key_public, registry.next_key_created_at),
  auto: registry.auto_since !== null,
  connected_at: registry.connected_at?.toISOString() ?? null,
  connection_error: registry.connection_error,
  counts: await db.passportRegistry.countRegistrations(
    registry.workspace_id,
    registry.channel_code,
    registry.environment
  )
});

/** What the audit log keeps of the settings: keys by their id only. */
const auditState = (registry: PassportRegistryDb | null) =>
  registry && {
    environment: registry.environment,
    registrant: registry.registrant,
    client_id: registry.client_id,
    key: registry.key_id,
    next_key: registry.next_key_id,
    auto: registry.auto_since !== null
  };

const requireEncryption = (config: RegistryConfig): EncryptionSecret => {
  if (config.ai.encryption === undefined) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The installation has no AI_ENCRYPTION_KEY to keep the key for the EU registry with'
    });
  }
  return config.ai.encryption;
};

const withNewKey = (
  registry: PassportRegistryDb,
  encryption: EncryptionSecret
): PassportRegistryDb => {
  const key = newRegistryKey();
  return {
    ...registry,
    next_key_id: key.id,
    next_key_public: key.publicPem,
    next_key_secret: encryptSecret(key.privatePem, encryption),
    next_key_created_at: new Date()
  };
};

/** The key in use has to be tested again; one that waits to replace it is tested instead. */
const withoutConnection = (registry: PassportRegistryDb): PassportRegistryDb => ({
  ...registry,
  ...(registry.next_key_id === null
    ? {
        next_key_id: registry.key_id,
        next_key_public: registry.key_public,
        next_key_secret: registry.key_secret,
        next_key_created_at: registry.key_created_at
      }
    : {}),
  key_id: null,
  key_public: null,
  key_secret: null,
  key_created_at: null,
  connected_at: null,
  connection_error: null
});

/** The next key in place of the one in use, when there is a next one. */
const withNextKey = (registry: PassportRegistryDb): PassportRegistryDb =>
  registry.next_key_id === null
    ? registry
    : {
        ...registry,
        key_id: registry.next_key_id,
        key_public: registry.next_key_public,
        key_secret: registry.next_key_secret,
        key_created_at: registry.next_key_created_at,
        next_key_id: null,
        next_key_public: null,
        next_key_secret: null,
        next_key_created_at: null
      };

const save = async (
  { db, event }: Context,
  channel: ChannelDb,
  before: PassportRegistryDb | null,
  after: PassportRegistryDb
) => {
  await db.passportRegistry.saveRegistry(after);
  await recordAudit(db, auditContextOf(event, channel.workspace_id), [
    {
      kind: 'channel',
      targetId: channel.code,
      label: channel.label,
      action: 'update',
      old: { passport_registry: auditState(before) },
      new: { passport_registry: auditState(after) }
    }
  ]);
};

const channelOf = async (db: DatabaseAdapter, workspace: string, channel: string) =>
  found(await db.locales.getChannel(workspace, channel), 'Channel not found');

const registryOf = async (db: DatabaseAdapter, workspace: string, channel: string) =>
  found(
    await db.passportRegistry.getRegistry(workspace, channel),
    'The channel has no settings for the EU registry'
  );

const toRegistration = (registration: PassportRegistrationDb) => ({
  id: registration.id,
  record: registration.record_id,
  item: registration.item_id,
  serial: registration.serial,
  environment: registration.environment,
  status: registration.status,
  identifier: registration.identifier,
  registration_id: registration.registration_id,
  problems: registration.problems,
  registered_at: registration.registered_at?.toISOString() ?? null,
  updated_at: registration.updated_at.toISOString()
});

const router = base.router({
  passportRegistry: {
    get: base.passportRegistry.get.handler(async ({ input, context: { db } }) => {
      await channelOf(db, input.workspace, input.channel);
      const registry = await db.passportRegistry.getRegistry(input.workspace, input.channel);
      return registry && toSettings(db, registry);
    }),

    put: base.passportRegistry.put.handler(async ({ input, context }) => {
      const { workspace, environment, registrant, client_id } = input;
      const channel = await channelOf(context.db, workspace, input.channel);
      const encryption = requireEncryption(context.config);
      const saved = await context.db.core.transaction(async tx => {
        const before = await tx.passportRegistry.getRegistry(workspace, channel.code);
        const now = new Date();
        const moved =
          before !== null && (before.environment !== environment || before.client_id !== client_id);
        if (moved) {
          const counts = await tx.passportRegistry.countRegistrations(
            workspace,
            channel.code,
            before.environment
          );
          if (counts.queued + counts.submitted > 0) {
            throw new ORPCError('CONFLICT', {
              message:
                'Registrations are under way; change the environment or client id when they are done'
            });
          }
        }
        const current =
          before === null
            ? withNewKey(
                {
                  workspace_id: workspace,
                  channel_code: channel.code,
                  environment,
                  registrant,
                  client_id,
                  key_id: null,
                  key_public: null,
                  key_secret: null,
                  key_created_at: null,
                  next_key_id: null,
                  next_key_public: null,
                  next_key_secret: null,
                  next_key_created_at: null,
                  auto_since: null,
                  connected_at: null,
                  connection_error: null,
                  updated_at: now
                },
                encryption
              )
            : moved
              ? withoutConnection(before)
              : before;
        const since = before?.environment === environment ? before.auto_since : null;
        const after: PassportRegistryDb = {
          ...current,
          environment,
          registrant,
          client_id,
          auto_since: input.auto ? (since ?? now) : null,
          // Only the registrant is in the passports, which say when they last changed
          updated_at: before?.registrant === registrant ? before.updated_at : now
        };
        await save({ ...context, db: tx }, channel, before, after);
        return after;
      });
      return toSettings(context.db, saved);
    }),

    createKey: base.passportRegistry.createKey.handler(async ({ input, context }) => {
      const channel = await channelOf(context.db, input.workspace, input.channel);
      const encryption = requireEncryption(context.config);
      const saved = await context.db.core.transaction(async tx => {
        const before = await registryOf(tx, input.workspace, channel.code);
        const after = withNewKey(before, encryption);
        await save({ ...context, db: tx }, channel, before, after);
        return after;
      });
      return toSettings(context.db, saved);
    }),

    test: base.passportRegistry.test.handler(async ({ input, context }) => {
      const { db, config } = context;
      const channel = await channelOf(db, input.workspace, input.channel);
      const tested = await registryOf(db, input.workspace, channel.code);
      if (tested.client_id === null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'Enter the client id of the service account first'
        });
      }
      const next = tested.next_key_id !== null;
      try {
        await clientOf(tested, config, { next }).check();
      } catch (error) {
        if (error instanceof RegistryError) return { ok: false, message: error.message };
        throw error;
      }
      return db.core.transaction(async tx => {
        const before = await registryOf(tx, input.workspace, channel.code);
        if (
          before.environment !== tested.environment ||
          before.client_id !== tested.client_id ||
          before.key_id !== tested.key_id ||
          before.next_key_id !== tested.next_key_id
        ) {
          return { ok: false, message: 'The settings were changed during the test; test again' };
        }
        const after = { ...withNextKey(before), connected_at: new Date(), connection_error: null };
        if (next) await save({ ...context, db: tx }, channel, before, after);
        else await tx.passportRegistry.saveRegistry(after);
        await resumeRegistrations(tx, after);
        return { ok: true, message: null };
      });
    })
  },

  passportRegistrations: {
    list: base.passportRegistrations.list.handler(async ({ input, context: { db, event } }) => {
      const { workspace, record, status, after, limit } = input;
      await channelOf(db, workspace, input.channel);
      const registry = await registryOf(db, workspace, input.channel);
      const rows = await db.passportRegistry.listRegistrations(
        workspace,
        input.channel,
        registry.environment,
        { record_id: record, status, after, limit: limit + 1 }
      );
      const page = rows.slice(0, limit);
      const reach = scopeOf(event.context.access!, 'data.view');
      const seen =
        reach === 'all'
          ? null
          : new Set(
              (
                await db.catalogs.listEffectiveForEntities(workspace, [
                  ...new Set(page.map(row => row.record_id))
                ])
              )
                .filter(row => reach.includes(row.catalog_code))
                .map(row => row.entity_id)
            );
      return {
        registrations: page
          .filter(row => seen === null || seen.has(row.record_id))
          .map(toRegistration),
        next: rows.length > limit ? page.at(-1)!.id : null
      };
    }),

    register: base.passportRegistrations.register.handler(async ({ input, context }) => {
      const { db, event, config } = context;
      const { workspace, record, items } = input;
      const channel = await channelOf(db, workspace, input.channel);
      const passport = await db.passports.getPassport(workspace, channel.code);
      const registry = await db.passportRegistry.getRegistry(workspace, channel.code);
      const refusal = cannotRegister(passport, registry, config);
      if (refusal !== null || passport === null || registry === null) {
        throw new ORPCError('BAD_REQUEST', { message: refusal ?? 'The channel has no passports' });
      }
      const lots: LotDb[] = [];
      if (record !== undefined) {
        await requireRecordRight(db, event.context.access!, workspace, record, 'data.view', true);
        found(
          await publishedRecord(db, channel, record),
          'The channel does not publish the record'
        );
        for (const id of new Set(items)) {
          const lot = await db.lots.getLot(workspace, id);
          if (lot?.entity_id !== record || lot.kind !== 'serial' || lot.status !== 'active') {
            throw new ORPCError('BAD_REQUEST', {
              message: `${id} is not an active serial item of the record`
            });
          }
          lots.push(lot);
        }
      }
      return db.core.transaction(async tx => {
        const target = { workspace_id: workspace, channel_code: channel.code };
        let queued: number | null = null;
        if (items === undefined) {
          await enqueueJob(
            tx,
            registryQueueJob,
            { ...target, ...(record === undefined ? {} : { record_id: record }) },
            { workspaceId: workspace, createdBy: event.context.user.id }
          );
        } else {
          queued = await queueItems(tx, registry, passport, config.publicAppUrl!, record!, lots);
          if (queued > 0) await enqueueJob(tx, registrySubmitJob, target);
        }
        await recordAudit(tx, auditContextOf(event, workspace), [
          {
            kind: 'channel',
            targetId: channel.code,
            label: channel.label,
            action: 'update',
            old: { passport_registration: null },
            new: {
              passport_registration: {
                environment: registry.environment,
                record: record ?? null,
                items: items ?? null
              }
            }
          }
        ]);
        return { queued };
      });
    })
  }
});

export const createPassportRegistryHandler = (db: DatabaseAdapter, config: RegistryConfig) =>
  createOrpcHandler(router, event => ({ db, config, event: event as AuthenticatedEvent }));
