import {
  fieldsOfTemplate,
  parseFieldTemplate,
  renderTemplate,
  type TemplateNode,
  type TemplateReference,
  type TemplateValues
} from '@hyllahq/api-types/channelTemplate';
import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { limitText } from '@hyllahq/api-types/templateLimit';
import type { SentLink } from '../channels/exportLinks';
import { sentText } from '../channels/fieldTexts';
import type { ExportedEntity } from '../variants/flattenExport';

type TemplateSource = Extract<DeliveryTemplateColumn['source'], { type: 'template' }>;
type Row = Pick<ExportedEntity, 'values' | 'links' | 'texts'>;
type Columns = readonly DeliveryTemplateColumn[] | null;

/** The templates as they are read, as one is filled for each record. */
const parsed = new WeakMap<TemplateSource, TemplateNode[]>();

const nodesOf = (source: TemplateSource) => {
  const known = parsed.get(source);
  if (known !== undefined) return known;
  const nodes = parseFieldTemplate(source.template);
  parsed.set(source, nodes);
  return nodes;
};

const own = <T>(items: Record<string, T> | undefined, key: string): T | undefined =>
  items !== undefined && Object.hasOwn(items, key) ? items[key] : undefined;

/** What reads as the link; never its id, which says nothing. */
const linkText = ({ hidden, url, name, identifier }: SentLink) =>
  hidden ? '' : (url ?? name ?? identifier ?? '');

/** The texts that a template inserts for the links in a field. */
export const linkTexts = (links: SentLink | readonly SentLink[]): string[] =>
  [links].flat().map(linkText);

const valuesOf = ({ values, links, texts }: Row): TemplateValues => {
  /** The texts of a list; null for a value that is not one */
  const listOf = (field: string, column: string | undefined): string[] | null => {
    const linked = own(links, field);
    if (linked !== undefined) return linkTexts(linked);
    const value = own(values, field);
    if (!Array.isArray(value)) return null;
    const known = own(texts, field);
    if (column !== undefined) {
      return value.map((row, index) => {
        const cells = Array.isArray(known) ? known[index] : undefined;
        return (
          (typeof cells === 'object' ? own(cells, column) : undefined) ??
          sentText(own(row as Record<string, unknown>, column))
        );
      });
    }
    // The prices of a field are one text
    if (!value.every(item => typeof item === 'string')) return null;
    return Array.isArray(known) ? (known as string[]) : value;
  };
  const text = ({ code, index, column }: TemplateReference) => {
    if (typeof index === 'number') return listOf(code, column)?.[index];
    const known = own(texts, code);
    if (typeof known === 'string') return known;
    return (
      listOf(code, column)
        ?.filter(item => item !== '')
        .join(', ') ?? sentText(own(values, code))
    );
  };
  return {
    text,
    items: ref =>
      (typeof ref.index === 'number' ? null : listOf(ref.code, ref.column)) ?? [text(ref) ?? '']
  };
};

/** The text a column with a template holds for a record, or undefined when there is none. */
export const filledTemplate = (source: TemplateSource, row: Row): string | undefined => {
  const text = limitText(renderTemplate(nodesOf(source), valuesOf(row)), source.limit);
  return text === '' ? undefined : text;
};

/** The columns that have a template. */
export const templatedColumns = (columns: Columns) =>
  (columns ?? []).flatMap(({ name, source }) =>
    source.type === 'template' ? [{ name, source, fields: fieldsOfTemplate(source.template) }] : []
  );

/** The fields of the channel that the templates of a layout read. */
export const templateFields = (columns: Columns): ReadonlySet<string> =>
  new Set(templatedColumns(columns).flatMap(({ fields }) => fields));
