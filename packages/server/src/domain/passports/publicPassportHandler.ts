import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { type Translator, translatorFor } from '../../i18n/translator';
import { buildEuPassport } from './euPassportService';
import { euPassportPath, itemLinks, type PassportItemLink } from './itemLinks';
import { wantsPage } from './wantsPage';
import { readerOf } from './passportGrants';
import { buildPassport, type Passport, type PassportField } from './passportService';

const PATH =
  /^\/api\/public\/passport\/([^/]+)\/([^/]+)\/([^/]+?)(?:\/items\/([^/]+?)(\/eu)?)?(\/page)?$/;

/** More than the form with an access code ever takes. */
const MAX_FORM_BYTES = 1024;

const notFound = () => new Response('Not found', { status: 404 });

/** Never kept by a cache: the answer to an access code. */
const PRIVATE = { 'cache-control': 'private, no-store' };

const bearerOf = (request: Request) =>
  /^Bearer\s+(.*)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim();

/** The access code in the form of the page; null when the body is too large. */
const postedCode = async (request: Request) => {
  let text = '';
  let size = 0;
  if (request.body !== null) {
    const decoder = new TextDecoder();
    // Leaving the loop early cancels the stream
    for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_FORM_BYTES) return null;
      text += decoder.decode(chunk, { stream: true });
    }
  }
  return new URLSearchParams(text).get('code')?.trim() ?? '';
};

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

type Option = { code: string; label: string };
type Column = { code: string; label: string; unit?: string; options?: Option[] };

const optionLabel = (options: readonly Option[] | undefined, value: unknown) =>
  options?.find(option => option.code === value)?.label ?? textOf(value);

const tableHtml = (columns: readonly Column[], rows: readonly Record<string, unknown>[]) => {
  const head = columns
    .map(({ label, unit }) => `<th>${escapeHtml(unit ? `${label} (${unit})` : label)}</th>`)
    .join('');
  const body = rows
    .map(row => {
      const cells = columns.map(
        ({ code, options }) => `<td>${escapeHtml(optionLabel(options, row[code]))}</td>`
      );
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');
  return `<table style="text-align:left;border-spacing:0 .25rem"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
};

/** A value as people read it, escaped. */
const valueHtml = (value: unknown, field: PassportField | undefined) => {
  if (field?.type === 'measurement') {
    const { amount, unit } = value as { amount: number; unit: string };
    return escapeHtml(`${amount} ${unit === 'C' || unit === 'F' ? `°${unit}` : unit}`);
  }
  if (field?.type === 'table') {
    const { columns } = field.config as { columns: Column[] };
    return tableHtml(columns, value as Record<string, unknown>[]);
  }
  if ((field?.type === 'select' || field?.type === 'multi_select') && !field.replaced) {
    const { options } = field.config as { options: Option[] };
    const chosen = Array.isArray(value) ? value : [value];
    return escapeHtml(chosen.map(code => optionLabel(options, code)).join(', '));
  }
  return escapeHtml(textOf(value));
};

/** Asks for an access code. It is posted, so that it is in no address, log or history. */
const codeFormHtml = ({ t }: Translator, refused: boolean) => {
  const problem = refused
    ? `<p id="problem" role="alert">${escapeHtml(t('passport.codeRefused'))}</p>`
    : '';
  return `<form method="post"><p><label for="code">${escapeHtml(t('passport.codeLabel'))}</label></p>${problem}<input id="code" name="code" type="password" autocomplete="current-password" required${refused ? ' aria-invalid="true" aria-describedby="problem"' : ''}> <button>${escapeHtml(t('passport.codeOpen'))}</button></form>`;
};

/** What tells a serial item apart from the others of its record. */
const itemRowsHtml = ({ t }: Translator, { serial, batch, link }: PassportItemLink) =>
  (
    [
      [t('passport.serial'), serial],
      [t('passport.batch'), batch],
      [t('passport.identifier'), link]
    ] as const
  )
    .flatMap(([label, value]) =>
      value === null
        ? []
        : [
            `<dt>${escapeHtml(label)}</dt><dd style="overflow-wrap:anywhere">${escapeHtml(value)}</dd>`
          ]
    )
    .join('');

/** A small page with no scripts or styles from elsewhere; every value is escaped. */
export const renderPassportPage = (
  passport: Passport,
  title: string,
  fields: ReadonlyMap<string, PassportField>,
  { itemRows = '', footer = '' }: { itemRows?: string; footer?: string } = {}
) => {
  const rows = Object.entries(passport.data)
    .map(([name, value]) => {
      const field = fields.get(name);
      return `<dt>${escapeHtml(field?.label ?? name)}</dt><dd>${valueHtml(value, field)}</dd>`;
    })
    .join('');
  const images = (passport.images ?? [])
    .map(path => `<img src="${escapeHtml(path)}" alt="" style="max-width:16rem">`)
    .join('');
  return `<!doctype html>
<html lang="${escapeHtml(passport.locale || 'en')}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem">
<h1>${escapeHtml(title)}</h1>${images}<dl>${itemRows}${rows}</dl>${footer}
</body></html>`;
};

/**
 * Serves the digital product passport of a record to anyone with its link, for passport channels
 * that are public: its data as JSON at `/api/public/passport/{workspace}/{channel}/{record}` and a
 * page at the same address followed by `/page`. It is mounted before authentication. The record's
 * identifier is a random UUID, so the link cannot be guessed. `?locale=` picks one of the channel's
 * locales. A serial item has its passport below the record, at `/items/{item}`.
 *
 * On a channel that registers in the EU registry, `/items/{item}/eu` is the same passport in the
 * format of the Commission, without restricted data. The page of an item leads there unless the
 * reader asks for HTML, as a browser does.
 *
 * An access code, as a bearer token or posted from the page, adds the restricted data its reader is
 * entitled to. A code that does not hold is refused rather than answered with the public data.
 */
export const createPublicPassportHandler = (
  db: DatabaseAdapter,
  publicAppUrl: string | undefined
) =>
  defineHandler(async event => {
    const method = event.req.method;
    const match = PATH.exec(event.url.pathname);
    if (match === null) return;
    const isEu = match[5] !== undefined;
    const isPage = match[6] !== undefined;
    if (isEu && isPage) return notFound();
    const posted = method === 'POST' && isPage;
    if (method !== 'GET' && method !== 'HEAD' && !posted) return;
    let workspace: string, channel: string, record: string, itemId: string | undefined;
    try {
      workspace = decodeURIComponent(match[1] ?? '');
      channel = decodeURIComponent(match[2] ?? '');
      record = decodeURIComponent(match[3] ?? '');
      itemId = match[4] === undefined ? undefined : decodeURIComponent(match[4]);
    } catch {
      return notFound();
    }
    if (isEu) {
      const registry = await db.passportRegistry.getRegistry(workspace, channel);
      const passport =
        registry === null
          ? null
          : await buildEuPassport(db, publicAppUrl ?? event.url.origin, registry, record, itemId!);
      if (passport === null || passport.document === null) return notFound();
      return new Response(method === 'HEAD' ? null : JSON.stringify(passport.document), {
        headers: {
          'cache-control': 'public, max-age=300',
          'content-type': 'application/json; charset=utf-8'
        }
      });
    }
    // The identifier can be the address of the page, where the registry looks for the data
    const negotiated =
      isPage &&
      itemId !== undefined &&
      (await db.passportRegistry.getRegistry(workspace, channel)) !== null;
    if (negotiated && !posted && !wantsPage(event.req)) {
      return new Response(null, {
        status: 302,
        headers: {
          location: euPassportPath(workspace, channel, record, itemId!),
          'cache-control': 'public, max-age=300',
          vary: 'accept, authorization'
        }
      });
    }
    const code = posted ? await postedCode(event.req) : bearerOf(event.req);
    if (code === null) return new Response('Too large', { status: 413 });
    const reader =
      code === undefined ? null : await readerOf(db, code, { workspace, channel, record });
    const refused = code !== undefined && reader === null;
    if (refused && !posted) {
      return new Response('The access code is not valid for this passport', {
        status: 401,
        headers: { ...PRIVATE, 'www-authenticate': 'Bearer', vary: 'authorization' }
      });
    }

    const found = await buildPassport(db, workspace, channel, record, {
      locale: event.url.searchParams.get('locale') ?? undefined,
      levels: reader?.levels ?? [],
      item: itemId
    });
    if (found === null) return notFound();
    const { passport, fields, restricted, settings } = found;
    const item =
      found.item === null
        ? null
        : (
            await itemLinks(db, publicAppUrl ?? event.url.origin, workspace, settings, record, [
              found.item
            ])
          )[0]!;
    if (reader !== null) await db.passports.recordGrantUse(reader.grantId, new Date());

    const headers = {
      // Short enough that turning the passport off takes effect
      'cache-control': 'public, max-age=300',
      'content-security-policy':
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'",
      // The same address answers differently to an access code
      vary: negotiated ? 'accept, authorization' : 'authorization',
      ...(code === undefined ? {} : PRIVATE)
    };
    if (!isPage) {
      const { record: id, ...rest } = passport;
      const body =
        item === null
          ? passport
          : {
              record: id,
              item: { id: item.id, serial: item.serial, batch: item.batch, identifier: item.link },
              ...rest
            };
      return new Response(method === 'HEAD' ? null : JSON.stringify(body), {
        headers: { ...headers, 'content-type': 'application/json; charset=utf-8' }
      });
    }
    const label = (await db.locales.getChannel(workspace, channel))?.label ?? channel;
    const translator = translatorFor({
      ui_language: passport.locale.toLowerCase().startsWith('sv') ? 'sv' : 'en'
    });
    const footer = restricted && reader === null ? codeFormHtml(translator, refused) : '';
    const html =
      method === 'HEAD'
        ? null
        : renderPassportPage(passport, label, fields, {
            footer,
            itemRows: item === null ? '' : itemRowsHtml(translator, item)
          });
    return new Response(html, {
      status: refused ? 403 : 200,
      headers: { ...headers, 'content-type': 'text/html; charset=utf-8' }
    });
  });
