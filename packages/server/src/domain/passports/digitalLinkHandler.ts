import { expandTarget, parseDigitalLinkPath } from '@hyllahq/api-types/gs1DigitalLink';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { resolveDigitalLink } from './digitalLinkService';
import { euPassportPath, passportPagePath } from './itemLinks';
import { wantsPage } from './wantsPage';

const PATH = /^\/api\/public\/dl\/([^/]+)\/([^/]+)(\/01\/.*)$/;

const notFound = () => new Response('Not found', { status: 404 });

/**
 * Resolves a GS1 Digital Link of a public passport channel,
 * `/api/public/dl/{workspace}/{channel}/01/{gtin}[/10/{batch}][/21/{serial}]`, by redirecting to the
 * channel's target (its template, expanded) or to the passport page of the record or serial item. It is mounted
 * before authentication. On a channel that registers in the EU registry, the link of a serial item leads
 * to its passport in the format of the Commission unless the reader asks for HTML. Nothing says whether a GTIN is known other than the redirect itself.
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

    const { record, item, passport } = found;
    // The registry follows the link too, and can read neither the page nor what a target may be
    const negotiated =
      item !== undefined && (await db.passportRegistry.getRegistry(workspace, channel)) !== null;
    const target =
      negotiated && !wantsPage(event.req)
        ? euPassportPath(workspace, channel, record, item)
        : passport.target_template === null
          ? passportPagePath(workspace, channel, record, item)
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
      headers: {
        location: target,
        'cache-control': 'public, max-age=300',
        ...(negotiated ? { vary: 'accept' } : {})
      }
    });
  });
