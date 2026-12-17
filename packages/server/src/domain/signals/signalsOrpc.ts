import { signalsContract, type Signal } from '@hyllahq/api-types/signalsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { viewableLocales } from '../workspace/recordAccess';
import type { ChannelSignalDb } from './db/signalsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(signalsContract).$context<Context>().use(enforceAccess);

const toApiSignal = (signal: ChannelSignalDb): Signal => ({
  entity_id: signal.entity_id,
  channel: signal.channel_code,
  locale: signal.locale,
  date: signal.date,
  kind: signal.kind,
  value: (signal.value_number ?? signal.value_text) as Signal['value'],
  received_at: signal.received_at.toISOString()
});

const router = base.router({
  signals: {
    report: base.signals.report.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(await db.locales.getChannel(input.workspace, input.channel), 'Channel not found');

      const locales = new Set((await db.locales.listLocales(input.workspace)).map(l => l.code));
      for (const [index, signal] of input.signals.entries()) {
        if (signal.locale !== '' && !locales.has(signal.locale)) {
          throw new ORPCError('BAD_REQUEST', {
            message: `Signal ${index + 1}: locale ${signal.locale} was not found`
          });
        }
      }

      return db.core.transaction(async tx => {
        const now = new Date();
        const rows: ChannelSignalDb[] = [];
        const unmatched = [];
        // A feed names the same record many times, once per kind and day
        const matches = new Map<string, string | null>();
        for (const [index, signal] of input.signals.entries()) {
          const { entity_id, identifier } = signal;
          const key = JSON.stringify([entity_id, identifier?.system, identifier?.id]);
          let match = matches.get(key);
          if (match === undefined) {
            const id =
              identifier === undefined
                ? entity_id!
                : await tx.externalIdentifiers.findEntityId(
                    input.workspace,
                    identifier.system,
                    identifier.id
                  );
            match =
              id !== null && (await tx.entities.getEntity(input.workspace, id)) !== null
                ? id
                : null;
            matches.set(key, match);
          }
          if (match === null) {
            unmatched.push({ index, entity_id, identifier });
            continue;
          }
          const text = typeof signal.value === 'string';
          rows.push({
            workspace_id: input.workspace,
            entity_id: match,
            channel_code: input.channel,
            locale: signal.locale,
            kind: signal.kind,
            date: signal.date,
            value_number: text ? null : (signal.value as number),
            value_text: text ? (signal.value as string) : null,
            received_at: now
          });
        }
        await tx.signals.upsertSignals(rows);
        return { stored: rows.length, unmatched };
      });
    }),

    list: base.signals.list.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(await db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const reach = await viewableLocales(
        db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const { items, total } = await db.signals.listSignals(
        input.workspace,
        input.id,
        {
          channelCode: input.channel,
          locale: input.locale,
          locales: reach === 'all' ? undefined : reach,
          kind: input.kind,
          from: input.from,
          to: input.to
        },
        { limit: input.limit, offset: input.offset }
      );
      return { items: items.map(toApiSignal), total };
    })
  }
});

export const createSignalsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
