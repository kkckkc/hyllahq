import type { DeliveryFormat } from '@hyllahq/api-types/deliveriesContract';
import type { LinkPart } from '@hyllahq/api-types/deliveryColumns';
import type { SentLink, SentLinks } from '../channels/exportLinks';

/** Whether the files of a format hold more of a link than its id; the others have set names. */
export const sendsLinks = (format: DeliveryFormat): format is 'json' | 'csv' =>
  format === 'json' || format === 'csv';

/** Whether links are written for a program or, in a cell of a CSV file, to be read. */
export type LinkForm = 'json' | 'csv';

const SEPARATOR = ' | ';

const escaped = (text: string) => text.replace(/[\\|]/g, '\\$&');

/** Several texts in one cell; one that is missing is empty. */
export const joinLinks = (texts: readonly (string | undefined)[]) =>
  texts.map(text => escaped(text ?? '')).join(SEPARATOR);

const isShown = (link: SentLink) => link.hidden === undefined;

/** The one text of a link that says most. */
const cellOf = ({ id, name, identifier, url }: SentLink) => url ?? name ?? identifier ?? id;

const partOf = (link: SentLink, part: LinkPart) => link[part];

/**
 * What a file holds of the links of a field: all of it, or the one part. Several are a list in JSON
 * and one text in CSV; there one without the part is empty, so that columns of the same links keep
 * to the same order. Undefined when there is nothing to send.
 */
export const linkValue = (
  links: SentLink | readonly SentLink[],
  form: LinkForm,
  part?: LinkPart
): unknown => {
  if (!Array.isArray(links)) {
    const link = links as SentLink;
    if (!isShown(link)) return undefined;
    if (part !== undefined) return partOf(link, part);
    return form === 'json' ? link : cellOf(link);
  }
  const shown = (links as readonly SentLink[]).filter(isShown);
  if (shown.length === 0) return undefined;
  if (form === 'json' && part === undefined) return shown;
  const texts = shown.map(link => (part === undefined ? cellOf(link) : partOf(link, part)));
  if (texts.every(text => text === undefined)) return undefined;
  return form === 'json' ? texts.map(text => text ?? null) : joinLinks(texts);
};

type LinkedRow = { values: Record<string, unknown>; links?: SentLinks | undefined };

/**
 * The row with its links in place of their ids, as a JSON or CSV file holds them. Without the URL of
 * the app nothing can be fetched, so there are no URLs.
 */
export const withLinkValues = <T extends LinkedRow>(
  row: T,
  form: LinkForm,
  publicAppUrl: string | undefined
): T => {
  if (row.links === undefined) return row;
  const absolute = ({ url, ...link }: SentLink): SentLink =>
    url === undefined || publicAppUrl === undefined
      ? link
      : { ...link, url: `${publicAppUrl}${url}` };
  const links: SentLinks = {};
  const values = { ...row.values };
  for (const [field, linked] of Object.entries(row.links)) {
    const sent = Array.isArray(linked) ? linked.map(absolute) : absolute(linked);
    links[field] = sent;
    const value = linkValue(sent, form);
    if (value === undefined) delete values[field];
    else values[field] = value;
  }
  return { ...row, values, links };
};

/** The row for a receiver that takes no links, or whose format has none. */
export const withoutLinks = <T extends { links?: SentLinks | undefined }>({
  links: _links,
  ...row
}: T) => row as Omit<T, 'links'>;
