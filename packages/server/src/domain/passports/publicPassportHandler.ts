import type { PassportItem } from '@hyllahq/api-types/passportContract';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../../db/database';
import { translatorFor } from '../../i18n/translator';
import { itemLinks } from './itemLinks';
import { buildPublicPassport, type Passport, type PassportField } from './passportService';

const PATH = /^\/api\/public\/passport\/([^/]+)\/([^/]+)\/([^/]+?)(?:\/items\/([^/]+?))?(\/page)?$/;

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

/** A small page with no scripts or styles from elsewhere; every value is escaped. */
export const renderPassportPage = (
  passport: Passport,
  title: string,
  fields: ReadonlyMap<string, PassportField>,
  item: PassportItem | null = null
) => {
  // The page is in the language of the passport as far as there is one
  const { t } = translatorFor({ ui_language: passport.locale.split('-')[0] ?? null });
  const identity: [string, string | null][] =
    item === null
      ? []
      : [
          [t('passport.serial'), item.serial],
          [t('passport.batch'), item.batch],
          [t('passport.identifier'), item.link]
        ];
  const itemRows = identity
    .flatMap(([label, value]) =>
      value === null
        ? []
        : [
            `<dt>${escapeHtml(label)}</dt><dd style="overflow-wrap:anywhere">${escapeHtml(value)}</dd>`
          ]
    )
    .join('');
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
<h1>${escapeHtml(title)}</h1>${images}<dl>${itemRows}${rows}</dl>
</body></html>`;
};

/**
 * Serves the digital product passport of a record to anyone with its link, for passport channels
 * that are public: its data as JSON at `/api/public/passport/{workspace}/{channel}/{record}` and a
 * page at the same address followed by `/page`. It is mounted before authentication. The record's
 * identifier is a random UUID, so the link cannot be guessed. `?locale=` picks one of the channel's
 * locales. A serial item has its passport below the record, at `/items/{item}`.
 */
export const createPublicPassportHandler = (
  db: DatabaseAdapter,
  publicAppUrl: string | undefined
) =>
  defineHandler(async event => {
    const method = event.req.method;
    if (method !== 'GET' && method !== 'HEAD') return;
    const match = PATH.exec(event.url.pathname);
    if (match === null) return;
    let workspace: string, channel: string, record: string, itemId: string | undefined;
    try {
      workspace = decodeURIComponent(match[1] ?? '');
      channel = decodeURIComponent(match[2] ?? '');
      record = decodeURIComponent(match[3] ?? '');
      itemId = match[4] === undefined ? undefined : decodeURIComponent(match[4]);
    } catch {
      return notFound();
    }
    const found = await buildPublicPassport(
      db,
      workspace,
      channel,
      record,
      event.url.searchParams.get('locale') ?? undefined,
      itemId
    );
    if (found === null) return notFound();
    const { passport, fields, settings } = found;
    const item =
      found.item === null
        ? null
        : (
            await itemLinks(db, publicAppUrl ?? event.url.origin, workspace, settings, record, [
              found.item
            ])
          )[0]!;

    const headers = {
      // Short enough that turning the passport off takes effect
      'cache-control': 'public, max-age=300',
      'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    };
    if (match[5] === undefined) {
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
    return new Response(
      method === 'HEAD' ? null : renderPassportPage(passport, label, fields, item),
      {
        headers: { ...headers, 'content-type': 'text/html; charset=utf-8' }
      }
    );
  });
