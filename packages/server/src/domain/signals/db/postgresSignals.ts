import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChannelSignalDb, SignalFilter, SignalsDatabase } from './signalsDatabase';

export class PostgresSignalsDatabase extends PostgresDatabaseBase implements SignalsDatabase {
  async upsertSignals(signals: ChannelSignalDb[]) {
    for (const signal of signals) {
      await this.sql`
        INSERT INTO channel_signal (workspace_id, entity_id, channel_code, locale, kind, date,
          value_number, value_text, received_at)
        VALUES (${signal.workspace_id}, ${signal.entity_id}, ${signal.channel_code},
          ${signal.locale}, ${signal.kind}, ${signal.date}, ${signal.value_number},
          ${signal.value_text}, ${signal.received_at})
        ON CONFLICT (workspace_id, entity_id, channel_code, locale, kind, date) DO UPDATE SET
          value_number = excluded.value_number, value_text = excluded.value_text,
          received_at = excluded.received_at
      `.catch(normalizePostgresError);
    }
  }

  private conditions(workspaceId: string, entityId: string, filter: SignalFilter) {
    const { channelCode, locale, locales, kind, from, to } = filter;
    const none = this.sql``;
    return this.sql`
      workspace_id = ${workspaceId} AND entity_id = ${entityId}
      ${channelCode === undefined ? none : this.sql`AND channel_code = ${channelCode}`}
      ${locale === undefined ? none : this.sql`AND locale = ${locale}`}
      ${locales === undefined ? none : this.sql`AND locale = ANY (${['', ...locales]}::text[])`}
      ${kind === undefined ? none : this.sql`AND kind = ${kind}`}
      ${from === undefined ? none : this.sql`AND date >= ${from}`}
      ${to === undefined ? none : this.sql`AND date <= ${to}`}
    `;
  }

  async listSignals(
    workspaceId: string,
    entityId: string,
    filter: SignalFilter,
    page: { limit: number; offset: number }
  ) {
    const where = this.conditions(workspaceId, entityId, filter);
    const items = [
      ...(await this.sql<ChannelSignalDb[]>`
        SELECT * FROM channel_signal WHERE ${where}
        ORDER BY date DESC, channel_code, locale, kind LIMIT ${page.limit} OFFSET ${page.offset}
      `.catch(normalizePostgresError))
    ];
    const [count] = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM channel_signal WHERE ${where}
    `.catch(normalizePostgresError);
    return { items, total: count!.total };
  }

  async summarizeSignals(
    workspaceId: string,
    entityIds: readonly string[],
    filter: Pick<SignalFilter, 'locales' | 'from'>
  ) {
    if (entityIds.length === 0) return [];
    const none = this.sql``;
    const { locales, from } = filter;
    return [
      ...(await this.sql<ChannelSignalDb[]>`
        SELECT * FROM channel_signal
        WHERE workspace_id = ${workspaceId} AND entity_id = ANY (${[...entityIds]}::text[])
          ${locales === undefined ? none : this.sql`AND locale = ANY (${['', ...locales]}::text[])`}
          ${from === undefined ? none : this.sql`AND date >= ${from}`}
        ORDER BY entity_id, channel_code, locale, kind, date
      `.catch(normalizePostgresError))
    ];
  }

  async moveSignals(workspaceId: string, fromEntityId: string, toEntityId: string) {
    // The clashing ones stay, and go with their record
    await this.sql`
      UPDATE channel_signal AS moved SET entity_id = ${toEntityId}
      WHERE moved.workspace_id = ${workspaceId} AND moved.entity_id = ${fromEntityId}
        AND NOT EXISTS (
          SELECT 1 FROM channel_signal kept
          WHERE kept.workspace_id = moved.workspace_id AND kept.entity_id = ${toEntityId}
            AND kept.channel_code = moved.channel_code AND kept.locale = moved.locale
            AND kept.kind = moved.kind AND kept.date = moved.date
        )
    `.catch(normalizePostgresError);
  }

  async deleteSignalsBefore(date: string) {
    const result = await this.sql`
      DELETE FROM channel_signal WHERE date < ${date}
    `.catch(normalizePostgresError);
    return result.count;
  }
}
