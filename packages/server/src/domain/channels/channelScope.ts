import type { ChannelReadiness } from '@hyllahq/api-types/readinessContract';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';

/** Why a channel is not sent a record. */
export type LeftOutBy = NonNullable<ChannelReadiness['left_out_by']>;

type ScopedChannel = Pick<ChannelDb, 'workspace_id' | 'code' | 'catalog_code' | 'criteria'>;

/**
 * Tells of these records, given the catalogs each is in, why the channel is not sent it; null when
 * it is. The conditions of a channel only ever narrow its catalog.
 */
export const channelScope = async (
  db: DatabaseAdapter,
  { workspace_id, code, catalog_code, criteria }: ScopedChannel,
  ids: readonly string[]
) => {
  const leftOut = new Set(
    criteria && ids.length > 0 ? await db.channels.leftOut(workspace_id, code, ids) : []
  );
  return (id: string, catalogs: readonly string[]): LeftOutBy | null => {
    if (catalog_code !== null && !catalogs.includes(catalog_code)) return 'catalog';
    return leftOut.has(id) ? 'conditions' : null;
  };
};

/** What a release says of a product that it leaves out for want of a record the channel is sent. */
export const outsideKind = (leftOutBy: LeftOutBy | null) =>
  leftOutBy === null
    ? 'ineligible'
    : leftOutBy === 'catalog'
      ? 'outside_catalog'
      : 'outside_conditions';
