import { expandTarget, parseDigitalLinkPath } from '@hyllahq/api-types/gs1DigitalLink';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { resolveDigitalLink } from './digitalLinkService';

const PATH = /^\/api\/public\/dl\/([^/]+)\/([^/]+)(\/01\/.*)$/;

const notFound = () => new Response('Not found', { status: 404 });

/**
 * Resolves a GS1 Digital Link of a public passport channel,
 * `/api/public/dl/{workspace}/{channel}/01/{gtin}[/10/{batch}][/21/{serial}]`, by redirecting to the
 * channel's target (its template, expanded) or to the passport page of the record. It is mounted
 * before authentication. Nothing says whether a GTIN is known other than the redirect itself.
 */
export const createDigitalLinkHandler = (db: DatabaseAdapter) =>
  defineHandler(async event => {
    const method = event.req.method;
    if (method !== 'GET' && method !== 'HEAD') return;
    const match = PATH.exec(event.url.pathname);
    if (match === null) return;
    let workspace: string, channel: string;
    try {
      workspace = decodeURIComponent(match[1] ?? '');
      channel = decodeURIComponent(match[2] ?? '');
    } catch {
      return notFound();
    }
    const link = parseDigitalLinkPath(match[3] ?? '');
    if (link === null) return notFound();
    const found = await resolveDigitalLink(db, workspace, channel, link);
    if (found === null) return notFound();

    const { record, passport } = found;
    const target =
      passport.target_template === null
        ? `/api/public/passport/${encodeURIComponent(workspace)}/${encodeURIComponent(channel)}/${encodeURIComponent(record)}/page`
        : expandTarget(passport.target_template, {
            gtin: link.gtin,
            batch: link.batch,
            serial: link.serial,
            record,
            workspace,
            channel
          });
    return new Response(null, {
      status: 302,
      headers: { location: target, 'cache-control': 'public, max-age=300' }
    });
  });
