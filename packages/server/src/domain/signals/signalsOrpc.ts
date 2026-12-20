import {
  signalsContract,
  type Signal,
  type SignalSeries
} from '@hyllahq/api-types/signalsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { viewableLocales, visibleTo } from '../workspace/recordAccess';
import type { ChannelSignalDb } from './db/signalsDatabase';
import { evaluateSignalAlerts } from './signalAlerts';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(signalsContract).$context<Context>().use(enforceAccess);

const toApiSignal = (signal: ChannelSignalDb): Signal => ({
  entity_id: signal.entity_id,
  channel: signal.channel_code,
  locale: signal.locale,
  date: signal.date,
  kind: signal.kind,
  value: signalValue(signal),
  received_at: signal.received_at.toISOString()
});

const signalValue = (signal: ChannelSignalDb) =>
  (signal.value_number ?? signal.value_text) as Signal['value'];

const daysBefore = (days: number, now: Date) =>
  new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** One series per record, channel, locale and kind; the rows come ordered by those and date. */
export const toSeries = (rows: readonly ChannelSignalDb[]): SignalSeries[] => {
  const groups = new Map<string, ChannelSignalDb[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.entity_id, row.channel_code, row.locale, row.kind]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map(group => {
    const points = group.map(row => ({ date: row.date, value: signalValue(row) }));
    const first = group[0]!;
    return {
      entity_id: first.entity_id,
      channel: first.channel_code,
      locale: first.locale,
      kind: first.kind,
      latest: points.at(-1)!,
      previous: points.at(-2) ?? null,
      series: points
    };
  });
};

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
        await evaluateSignalAlerts(tx, input.workspace, input.channel, rows, now);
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
    }),

    summary: base.signals.summary.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const entity = found(
        await db.entities.getEntity(input.workspace, input.id),
        'Entity not found'
      );
      const access = context.event.context.access!;
      const visible = await visibleTo(
        db,
        access,
        entity.parent_id === null
          ? await db.entities.listEntities(input.workspace, { root_ids: [input.id] })
          : [entity]
      );
      const byLocales = new Map<string, { ids: string[]; locales: string[] | undefined }>();
      for (const record of visible) {
        const reach = await viewableLocales(db, access, input.workspace, record.id);
        const key = JSON.stringify(reach);
        const group = byLocales.get(key) ?? {
          ids: [],
          locales: reach === 'all' ? undefined : reach
        };
        group.ids.push(record.id);
        byLocales.set(key, group);
      }
      const rows = (
        await Promise.all(
          [...byLocales.values()].map(({ ids, locales }) =>
            db.signals.summarizeSignals(input.workspace, ids, {
              locales,
              from: daysBefore(input.days, new Date())
            })
          )
        )
      ).flat();
      // The record itself first, then its variants
      const own = (series: SignalSeries) => (series.entity_id === input.id ? 0 : 1);
      return { items: toSeries(rows).sort((a, b) => own(a) - own(b)) };
    })
  }
});

export const createSignalsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
