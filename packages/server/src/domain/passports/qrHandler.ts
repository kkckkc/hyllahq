import type { AccessMeta } from '@hyllahq/api-types/accessMeta';
import {
  MAX_QR_ITEMS,
  MAX_QR_RECORDS,
  passportFilesContract
} from '@hyllahq/api-types/passportContract';
import { ORPCError } from '@orpc/server';
import { strToU8, zipSync } from 'fflate';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { checkCaller } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { contentDisposition } from '../assets/assetFileNames';
import { requireRecordRight } from '../workspace/recordAccess';
import { channelEntities, entitiesAtLevel } from '../variants/flattenExport';
import { itemLinks } from './itemLinks';
import { findItem, listItems } from './itemPassportService';
import { publishedRecord } from './passportService';
import { digitalLinkBase, qrFileName, qrOfRecord, qrSvg } from './qrService';

const logger = createLogger('passports');

const SINGLE = /^\/api\/workspaces\/([^/]+)\/channels\/([^/]+)\/passport\/qr\/([^/]+)\/?$/;
const ITEMS =
  /^\/api\/workspaces\/([^/]+)\/channels\/([^/]+)\/passport\/qr\/([^/]+)\/items(?:\/([^/]+))?\/?$/;
const ALL = /^\/api\/workspaces\/([^/]+)\/channels\/([^/]+)\/passport\/qr\/?$/;

// Downloads are files, not pages: never run them as such in the app's origin
const FILE_HEADERS = {
  'content-security-policy': "default-src 'none'; sandbox",
  'cache-control': 'private, no-cache'
};

const errorResponse = (error: ORPCError<string, unknown>) =>
  Response.json(error.toJSON(), { status: error.status });

const csvCell = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** Adds a file under its name, numbered when another file has it. Returns the name it got. */
const addFile = (files: Record<string, Uint8Array>, fileName: string, svg: string) => {
  let name = fileName;
  for (let copy = 2; name in files; copy += 1) name = fileName.replace(/\.svg$/, `-${copy}.svg`);
  files[name] = strToU8(svg);
  return name;
};

const svgResponse = (svg: string, fileName: string) =>
  new Response(svg, {
    headers: {
      ...FILE_HEADERS,
      'content-type': 'image/svg+xml; charset=utf-8',
      'content-disposition': contentDisposition('attachment', fileName)
    }
  });

const zipResponse = (
  files: Record<string, Uint8Array>,
  fileName: string,
  headers: Record<string, string> = {}
) =>
  new Response(zipSync(files) as BodyInit, {
    headers: {
      ...FILE_HEADERS,
      ...headers,
      'content-type': 'application/zip',
      'content-disposition': contentDisposition('attachment', fileName)
    }
  });

/**
 * Serves the QR codes of the GS1 Digital Links of a passport channel: one record's as an SVG, or
 * those of many as a ZIP of SVG files named after the GTIN, batch and serial, with the records
 * that could not have one listed in `skipped.csv`. Those of the serial items of a record are served
 * the same way, a page at a time, with their links in `links.csv`. Answered here, not by oRPC,
 * because the bodies are files; the access rules are those of `passportFilesContract`.
 */
export const createPassportQrHandler = (db: DatabaseAdapter, publicAppUrl: string | undefined) =>
  defineHandler(async event => {
    if (event.req.method !== 'GET') return;
    const { pathname } = event.url;
    const single = SINGLE.exec(pathname);
    const ofItems = ITEMS.exec(pathname);
    const match = single ?? ofItems ?? ALL.exec(pathname);
    if (match === null) return;
    const authenticated = event as AuthenticatedEvent;
    const procedure =
      single !== null
        ? 'download'
        : ofItems === null
          ? 'downloadAll'
          : ofItems[4] === undefined
            ? 'downloadItems'
            : 'downloadItem';

    try {
      const rule = ((passportFilesContract.passportQr[procedure]['~orpc'].meta ?? {}) as AccessMeta)
        .access;
      checkCaller(authenticated, rule, `passportQr.${procedure}`);
      const workspace = decodeURIComponent(match[1] ?? '');
      const channelCode = decodeURIComponent(match[2] ?? '');
      const { access } = authenticated.context;
      if (access === undefined) throw new ORPCError('FORBIDDEN', { message: 'No access' });

      const channel = await db.locales.getChannel(workspace, channelCode);
      const passport =
        channel === null ? null : await db.passports.getPassport(workspace, channelCode);
      if (channel === null || passport === null) {
        throw new ORPCError('NOT_FOUND', { message: 'The channel has no passport' });
      }
      const publicUrl = publicAppUrl ?? event.url.origin;
      const base = digitalLinkBase(publicUrl, workspace, channelCode);
      const level = channel.syndication_level ?? 0;

      const requirePublished = async (record: string) => {
        await requireRecordRight(db, access, workspace, record, 'data.view', true);
        if ((await publishedRecord(db, channel, record)) === null) {
          throw new ORPCError('NOT_FOUND', { message: 'Record not found' });
        }
      };

      if (ofItems !== null) {
        const record = decodeURIComponent(ofItems[3] ?? '');
        if (!passport.serial_items) {
          throw new ORPCError('NOT_FOUND', { message: 'The channel has no passports of items' });
        }
        await requirePublished(record);
        if (ofItems[4] !== undefined) {
          const item = await findItem(db, workspace, record, decodeURIComponent(ofItems[4]));
          if (item === null) throw new ORPCError('NOT_FOUND', { message: 'Item not found' });
          const [linked] = await itemLinks(db, publicUrl, workspace, passport, record, [item]);
          return svgResponse(qrSvg(linked!.link), qrFileName(linked!.serial));
        }

        const limit = Number(event.url.searchParams.get('limit') ?? MAX_QR_ITEMS);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_QR_ITEMS) {
          throw new ORPCError('BAD_REQUEST', {
            message: `The limit is a whole number from 1 to ${MAX_QR_ITEMS}`
          });
        }
        const after = event.url.searchParams.get('after') ?? undefined;
        const { items, next } = await listItems(db, workspace, record, { after, limit });
        const files: Record<string, Uint8Array> = {};
        const rows: string[] = [];
        for (const { serial, link } of await itemLinks(
          db,
          publicUrl,
          workspace,
          passport,
          record,
          items
        )) {
          const file = addFile(files, qrFileName(serial), qrSvg(link));
          rows.push([serial, link, file].map(csvCell).join(','));
        }
        files['links.csv'] = strToU8(`${['serial,link,file', ...rows].join('\n')}\n`);
        const following = `${pathname}?limit=${limit}&after=${encodeURIComponent(next ?? '')}`;
        return zipResponse(
          files,
          `${channelCode}-item-qr-codes.zip`,
          next === null ? {} : { link: `<${following}>; rel="next"` }
        );
      }

      if (single !== null) {
        const record = decodeURIComponent(single[3] ?? '');
        await requirePublished(record);
        const qr = await qrOfRecord(db, workspace, passport, base, record);
        if ('skipped' in qr) throw new ORPCError('NOT_FOUND', { message: qr.skipped });
        return svgResponse(qr.svg, qr.fileName);
      }

      const named = event.url.searchParams.get('records');
      const wanted = named === null ? null : new Set(named.split(',').filter(id => id !== ''));
      const records = entitiesAtLevel(await channelEntities(db, channel, access), level)
        .map(({ entity }) => entity.id)
        .filter(id => wanted === null || wanted.has(id));
      if (records.length > MAX_QR_RECORDS) {
        throw new ORPCError('BAD_REQUEST', {
          message: `At most ${MAX_QR_RECORDS} QR codes can be downloaded at once; name fewer records`
        });
      }
      const files: Record<string, Uint8Array> = {};
      const skipped: string[] = [];
      for (const record of records) {
        const qr = await qrOfRecord(db, workspace, passport, base, record);
        if ('skipped' in qr) {
          skipped.push(`${csvCell(record)},${csvCell(qr.skipped)}`);
          continue;
        }
        // Two records with the same GTIN, batch and serial get one file each
        addFile(files, qr.fileName, qr.svg);
      }
      files['skipped.csv'] = strToU8(`${['record,reason', ...skipped].join('\n')}\n`);
      return zipResponse(files, `${channelCode}-qr-codes.zip`);
    } catch (error) {
      if (error instanceof ORPCError) return errorResponse(error);
      logger.error(`QR code request failed: ${pathname}`, error);
      return errorResponse(new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal error' }));
    }
  });
