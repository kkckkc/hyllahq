import type { AccessMeta } from '@hyllahq/api-types/accessMeta';
import { MAX_QR_RECORDS, passportFilesContract } from '@hyllahq/api-types/passportContract';
import { ORPCError } from '@orpc/server';
import { strToU8, zipSync } from 'fflate';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { checkCaller } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { contentDisposition } from '../assets/assetFileNames';
import { entityChain } from '../values/valueService';
import { requireRecordRight } from '../workspace/recordAccess';
import { channelEntities, entitiesAtLevel } from '../variants/flattenExport';
import { digitalLinkBase, qrOfRecord } from './qrService';

const logger = createLogger('passports');

const SINGLE = /^\/api\/workspaces\/([^/]+)\/channels\/([^/]+)\/passport\/qr\/([^/]+)\/?$/;
const ALL = /^\/api\/workspaces\/([^/]+)\/channels\/([^/]+)\/passport\/qr\/?$/;

// Downloads are files, not pages: never run them as such in the app's origin
const FILE_HEADERS = {
  'content-security-policy': "default-src 'none'; sandbox",
  'cache-control': 'private, no-cache'
};

const errorResponse = (error: ORPCError<string, unknown>) =>
  Response.json(error.toJSON(), { status: error.status });

const csvCell = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/**
 * Serves the QR codes of the GS1 Digital Links of a passport channel: one record's as an SVG, or
 * those of many as a ZIP of SVG files named after the GTIN, batch and serial, with the records
 * that could not have one listed in `skipped.csv`. Answered here, not by oRPC, because the bodies
 * are files; the access rules are those of `passportFilesContract`.
 */
export const createPassportQrHandler = (db: DatabaseAdapter, publicAppUrl: string | undefined) =>
  defineHandler(async event => {
    if (event.req.method !== 'GET') return;
    const { pathname } = event.url;
    const single = SINGLE.exec(pathname);
    const all = single === null ? ALL.exec(pathname) : null;
    const match = single ?? all;
    if (match === null) return;
    const authenticated = event as AuthenticatedEvent;
    const procedure = single === null ? 'downloadAll' : 'download';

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
      const base = digitalLinkBase(publicAppUrl ?? event.url.origin, workspace, channelCode);
      const level = channel.syndication_level ?? 0;

      if (single !== null) {
        const record = decodeURIComponent(single[3] ?? '');
        await requireRecordRight(db, access, workspace, record, 'data.view', true);
        const root = (await entityChain(db, workspace, record).catch(() => null))?.at(-1);
        const published =
          root === undefined
            ? undefined
            : entitiesAtLevel(await channelEntities(db, channel, undefined, [root]), level).find(
                ({ entity }) => entity.id === record
              );
        if (published === undefined)
          throw new ORPCError('NOT_FOUND', { message: 'Record not found' });
        const qr = await qrOfRecord(db, workspace, passport, base, record);
        if ('skipped' in qr) throw new ORPCError('NOT_FOUND', { message: qr.skipped });
        return new Response(qr.svg, {
          headers: {
            ...FILE_HEADERS,
            'content-type': 'image/svg+xml; charset=utf-8',
            'content-disposition': contentDisposition('attachment', qr.fileName)
          }
        });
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
        let name = qr.fileName;
        for (let copy = 2; name in files; copy += 1)
          name = qr.fileName.replace(/\.svg$/, `-${copy}.svg`);
        files[name] = strToU8(qr.svg);
      }
      files['skipped.csv'] = strToU8(`${['record,reason', ...skipped].join('\n')}\n`);
      return new Response(zipSync(files) as BodyInit, {
        headers: {
          ...FILE_HEADERS,
          'content-type': 'application/zip',
          'content-disposition': contentDisposition('attachment', `${channelCode}-qr-codes.zip`)
        }
      });
    } catch (error) {
      if (error instanceof ORPCError) return errorResponse(error);
      logger.error(`QR code request failed: ${pathname}`, error);
      return errorResponse(new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal error' }));
    }
  });
