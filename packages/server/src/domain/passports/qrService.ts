import { buildDigitalLink, digitalLinkPath } from '@hyllahq/api-types/gs1DigitalLink';
import qrcode from 'qrcode-generator';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelPassportDb } from './db/passportDatabase';
import { linkPartsOf } from './digitalLinkService';

/** The QR code of a text as a scalable SVG with the quiet zone the standard asks for. */
export const qrSvg = (text: string) => {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  return code.createSvgTag({ cellSize: 8, margin: 4, scalable: true });
};

/** Where the Digital Link of a record is served, which is what its QR code holds. */
export const digitalLinkBase = (publicAppUrl: string, workspace: string, channel: string) =>
  `${publicAppUrl.replace(/\/+$/, '')}/api/public/dl/${encodeURIComponent(workspace)}/${encodeURIComponent(channel)}`;

/** A name for the SVG that every file system accepts. */
export const qrFileName = (name: string) => `${name.replace(/[^\w.-]/g, '_')}.svg`;

export type RecordQr = { link: string; fileName: string; svg: string };

/** The link and QR code of a record, or why it has none. */
export const qrOfRecord = async (
  db: DatabaseAdapter,
  workspace: string,
  passport: ChannelPassportDb,
  base: string,
  record: string
): Promise<RecordQr | { skipped: string }> => {
  const parts = await linkPartsOf(db, workspace, passport, record);
  if (parts === null) return { skipped: 'No valid GTIN' };
  const path = digitalLinkPath(parts);
  const link = buildDigitalLink(base, parts);
  if (path === null || link === null) {
    return { skipped: 'The batch or serial is longer than 20 characters' };
  }
  const name = [parts.gtin, parts.batch, parts.serial].filter(Boolean).join('-');
  return { link, fileName: qrFileName(name), svg: qrSvg(link) };
};
