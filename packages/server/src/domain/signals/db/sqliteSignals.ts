import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChannelSignalDb, SignalFilter, SignalsDatabase } from './signalsDatabase';

const mapSignal = (row: Record<string, unknown>): ChannelSignalDb => ({
  ...(row as unknown as ChannelSignalDb),
  received_at: new Date(row['received_at'] as string)
});

const conditions = (workspaceId: string, entityId: string, filter: SignalFilter) => {
  const where = ['workspace_id = ?', 'entity_id = ?'];
  const params: unknown[] = [workspaceId, entityId];
  const add = (condition: string, ...values: unknown[]) => {
    where.push(condition);
    params.push(...values);
  };
  if (filter.channelCode !== undefined) add('channel_code = ?', filter.channelCode);
  if (filter.locale !== undefined) add('locale = ?', filter.locale);
  if (filter.locales !== undefined) {
    const locales = ['', ...filter.locales];
    add(`locale IN (${locales.map(() => '?').join(', ')})`, ...locales);
  }
  if (filter.kind !== undefined) add('kind = ?', filter.kind);
  if (filter.from !== undefined) add('date >= ?', filter.from);
  if (filter.to !== undefined) add('date <= ?', filter.to);
  return { where: where.join(' AND '), params };
};

export class SqliteSignalsDatabase extends SqliteDatabaseBase implements SignalsDatabase {
  async upsertSignals(signals: ChannelSignalDb[]) {
    for (const signal of signals) {
      this.run(
        `INSERT INTO channel_signal (workspace_id, entity_id, channel_code, locale, kind, date,
           value_number, value_text, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, entity_id, channel_code, locale, kind, date) DO UPDATE SET
           value_number = excluded.value_number, value_text = excluded.value_text,
           received_at = excluded.received_at`,
        [
          signal.workspace_id,
          signal.entity_id,
          signal.channel_code,
          signal.locale,
          signal.kind,
          signal.date,
          signal.value_number,
          signal.value_text,
          signal.received_at.toISOString()
        ]
      );
    }
  }

  async listSignals(
    workspaceId: string,
    entityId: string,
    filter: SignalFilter,
    page: { limit: number; offset: number }
  ) {
    const { where, params } = conditions(workspaceId, entityId, filter);
    const items = this.all(
      `SELECT * FROM channel_signal WHERE ${where}
       ORDER BY date DESC, channel_code, locale, kind LIMIT ? OFFSET ?`,
      [...params, page.limit, page.offset],
      mapSignal
    );
    const count = this.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM channel_signal WHERE ${where}`,
      params
    );
    return { items, total: count!.total };
  }

  async summarizeSignals(
    workspaceId: string,
    entityIds: readonly string[],
    filter: Pick<SignalFilter, 'locales' | 'from'>
  ) {
    if (entityIds.length === 0) return [];
    const where = ['workspace_id = ?', `entity_id IN (SELECT value FROM json_each(?))`];
    const params: unknown[] = [workspaceId, JSON.stringify(entityIds)];
    if (filter.locales !== undefined) {
      const locales = ['', ...filter.locales];
      where.push(`locale IN (SELECT value FROM json_each(?))`);
      params.push(JSON.stringify(locales));
    }
    if (filter.from !== undefined) {
      where.push('date >= ?');
      params.push(filter.from);
    }
    return this.all(
      `SELECT * FROM channel_signal WHERE ${where.join(' AND ')}
       ORDER BY entity_id, channel_code, locale, kind, date`,
      params,
      mapSignal
    );
  }

  async moveSignals(workspaceId: string, fromEntityId: string, toEntityId: string) {
    // OR IGNORE leaves the clashing ones, which go with their record
    this.run(
      'UPDATE OR IGNORE channel_signal SET entity_id = ? WHERE workspace_id = ? AND entity_id = ?',
      [toEntityId, workspaceId, fromEntityId]
    );
  }

  async deleteSignalsBefore(date: string) {
    return this.run('DELETE FROM channel_signal WHERE date < ?', [date]).changes;
  }
}
