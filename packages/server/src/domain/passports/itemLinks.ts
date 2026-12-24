import type { PassportItem } from '@hyllahq/api-types/passportContract';
import { buildDigitalLink } from '@hyllahq/api-types/gs1DigitalLink';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelPassportDb } from './db/passportDatabase';
import { ownGtin } from './digitalLinkService';
import type { PassportItemLot } from './itemPassportService';
import { digitalLinkBase } from './qrService';

/** The characters and length GS1 allows for a serial number (AI 21). */
const GS1_SERIAL = /^[!"%-?A-Z_a-z]{1,20}$/;
/** A path segment that a browser would resolve away */
const DOTS = /^\.{1,2}$/;

export type PassportItemLink = Omit<PassportItem, 'registration'>;

/** The path of the passport page of a record, or of one of its serial items. */
export const passportPagePath = (
  workspace: string,
  channel: string,
  record: string,
  item?: string
) =>
  `/api/public/passport/${[workspace, channel, record].map(encodeURIComponent).join('/')}${
    item === undefined ? '' : `/items/${encodeURIComponent(item)}`
  }/page`;

/** The path of the passport of a serial item in the format of the Commission. */
export const euPassportPath = (workspace: string, channel: string, record: string, item: string) =>
  passportPagePath(workspace, channel, record, item).replace(/\/page$/, '/eu');

/**
 * Serial items of one record with their links. A link ends up printed on the item, so it is a
 * Digital Link only when that is sure to lead back to the item, and else its passport page.
 */
export const itemLinks = async (
  db: DatabaseAdapter,
  publicUrl: string,
  workspace: string,
  passport: ChannelPassportDb,
  record: string,
  items: readonly PassportItemLot[]
): Promise<PassportItemLink[]> => {
  const gtin = await ownGtin(db, workspace, passport, record);
  const base = digitalLinkBase(publicUrl, workspace, passport.channel_code);
  return items.map(({ lot, batch }) => {
    const page = `${publicUrl.replace(/\/+$/, '')}${passportPagePath(workspace, passport.channel_code, record, lot.id)}`;
    const digitalLink =
      gtin === null || !GS1_SERIAL.test(lot.code) || DOTS.test(lot.code)
        ? null
        : buildDigitalLink(base, { gtin, serial: lot.code });
    return {
      id: lot.id,
      serial: lot.code,
      batch: batch?.code ?? null,
      link: digitalLink ?? page,
      page
    };
  });
};
