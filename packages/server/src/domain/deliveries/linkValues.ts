import {
  type DeliveryFormat,
  type DeliveryTemplateColumn,
  sendsAssets
} from '@hyllahq/api-types/deliveriesContract';
import type { LinkPart } from '@hyllahq/api-types/deliveryColumns';
import { assetsFolderOf } from './assetPaths';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { templateFields } from './columnTemplate';
import type { ExportOptions } from '../variants/flattenExport';
import type { ExportedEntity } from '../variants/flattenExport';
import type { SentLink, SentLinks } from '../channels/exportLinks';

/** Whether the files of a format hold more of a link than its id; the others have set names. */
export const sendsLinks = (format: DeliveryFormat): format is 'json' | 'csv' =>
  format === 'json' || format === 'csv';

/** What a target has to be told of the exported values: of links and assets, and for its templates. */
export const exportOptionsOf = (
  target: Pick<
    DeliveryTargetDb,
    'method' | 'format' | 'output_template' | 'assets' | 'assets_folder'
  >
): ExportOptions => {
  const fields = templateFields(target.output_template);
  return {
    links: sendsLinks(target.format) || (fields.size > 0 && fields),
    texts: fields,
    assets: sendsAssets(target),
    files: assetsFolderOf(target) !== null
  };
};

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

/** The row with URLs that can be fetched for its links. Without the URL of the app there are none. */
export const withLinkUrls = <T extends { links?: SentLinks | undefined }>(
  row: T,
  publicAppUrl: string | undefined
): T => {
  if (row.links === undefined) return row;
  const absolute = ({ url, ...link }: SentLink): SentLink =>
    url === undefined || publicAppUrl === undefined
      ? link
      : { ...link, url: `${publicAppUrl}${url}` };
  return {
    ...row,
    links: Object.fromEntries(
      Object.entries(row.links).map(([field, linked]) => [
        field,
        Array.isArray(linked) ? linked.map(absolute) : absolute(linked)
      ])
    )
  };
};

/**
 * The row with its links in place of their ids, as a JSON or CSV file holds them. Without the URL of
 * the app nothing can be fetched, so there are no URLs.
 */
export const withLinkValues = <T extends LinkedRow>(
  row: T,
  form: LinkForm,
  publicAppUrl: string | undefined
): T => {
  const { links } = withLinkUrls(row, publicAppUrl);
  if (links === undefined) return row;
  const values = { ...row.values };
  for (const [field, linked] of Object.entries(links)) {
    const value = linkValue(linked, form);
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

/** The row with only those links and texts that something a target is sent is made of. */
export const onlySent = (target: {
  format: DeliveryFormat;
  output_template: readonly DeliveryTemplateColumn[] | null;
}) => {
  const fields = templateFields(target.output_template);
  const read = <T>(items: Record<string, T> | undefined) => {
    const kept = Object.entries(items ?? {}).filter(([field]) => fields.has(field));
    return kept.length === 0 ? undefined : Object.fromEntries(kept);
  };
  return ({ links: linked, texts: all, ...row }: ExportedEntity): ExportedEntity => {
    const links = sendsLinks(target.format) ? linked : read(linked);
    const texts = read(all);
    return { ...row, ...(links && { links }), ...(texts && { texts }) };
  };
};
