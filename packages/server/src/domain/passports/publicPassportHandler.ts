import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { buildPublicPassport, type Passport } from './passportService';

const PATH = /^\/api\/public\/passport\/([^/]+)\/([^/]+)\/([^/]+?)(\/page)?$/;

const notFound = () => new Response('Not found', { status: 404 });

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    character =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? ''
  );

const textOf = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(textOf).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/** A small page with no scripts or styles from elsewhere; every value is escaped. */
export const renderPassportPage = (passport: Passport, title: string) => {
  const rows = Object.entries(passport.data)
    .map(([field, value]) => `<dt>${escapeHtml(field)}</dt><dd>${escapeHtml(textOf(value))}</dd>`)
    .join('');
  const images = (passport.images ?? [])
    .map(path => `<img src="${escapeHtml(path)}" alt="" style="max-width:16rem">`)
    .join('');
  return `<!doctype html>
<html lang="${escapeHtml(passport.locale || 'en')}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem">
<h1>${escapeHtml(title)}</h1>${images}<dl>${rows}</dl>
</body></html>`;
};

/**
 * Serves the digital product passport of a record to anyone with its link, for passport channels
 * that are public: its data as JSON at `/api/public/passport/{workspace}/{channel}/{record}` and a
 * page at the same address followed by `/page`. It is mounted before authentication. The record's
 * identifier is a random UUID, so the link cannot be guessed. `?locale=` picks one of the channel's
 * locales.
 */
export const createPublicPassportHandler = (db: DatabaseAdapter) =>
  defineHandler(async event => {
    const method = event.req.method;
    if (method !== 'GET' && method !== 'HEAD') return;
    const match = PATH.exec(event.url.pathname);
    if (match === null) return;
    let workspace: string, channel: string, record: string;
    try {
      workspace = decodeURIComponent(match[1] ?? '');
      channel = decodeURIComponent(match[2] ?? '');
      record = decodeURIComponent(match[3] ?? '');
    } catch {
      return notFound();
    }
    const passport = await buildPublicPassport(
      db,
      workspace,
      channel,
      record,
      event.url.searchParams.get('locale') ?? undefined
    );
    if (passport === null) return notFound();

    const headers = {
      // Short enough that turning the passport off takes effect
      'cache-control': 'public, max-age=300',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    };
    if (match[4] === undefined) {
      return new Response(method === 'HEAD' ? null : JSON.stringify(passport), {
        headers: { ...headers, 'content-type': 'application/json; charset=utf-8' }
      });
    }
    const label = (await db.locales.getChannel(workspace, channel))?.label ?? channel;
    return new Response(method === 'HEAD' ? null : renderPassportPage(passport, label), {
      headers: { ...headers, 'content-type': 'text/html; charset=utf-8' }
    });
  });
