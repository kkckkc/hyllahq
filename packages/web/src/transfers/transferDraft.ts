import { IDENTIFIER_TYPE_CODE } from '@hyllahq/api-types/identifierTypes';
import { format, t } from '../i18n/i18n';
import type { ImportSource } from '@hyllahq/api-types/importSourcesContract';
import {
  type ColumnMapping,
  CSV_LIST_SEPARATOR,
  type TransferRun
} from '@hyllahq/api-types/transfersContract';

/** Whether a chosen file is XML, which only BMEcat catalogs are; else it is a table. */
export const isXmlFile = ({ name, type }: Pick<File, 'name' | 'type'>) =>
  /\.xml$/i.test(name) || type === 'application/xml' || type === 'text/xml';

/** What the mapping step needs to know of an attribute. */
export type MappableAttribute = {
  id: string;
  code: string;
  label: string;
  localizable: boolean;
  scopable: boolean;
  type: string;
  config: unknown;
};

/** The options of a select attribute, for a value map. */
export const optionsOf = (attribute: MappableAttribute | null) =>
  attribute?.type === 'select' || attribute?.type === 'multi_select'
    ? (
        (
          attribute.config as {
            options?: { code: string; label: string; retired?: boolean }[];
          }
        ).options ?? []
      ).filter(option => !option.retired)
    : [];

export const takesValueMap = (attribute: MappableAttribute | null) =>
  attribute?.type === 'select' || attribute?.type === 'multi_select';

export const takesReferenceSystem = (attribute: MappableAttribute | null) =>
  attribute?.type === 'entity_reference';

/** A column that places records in categories, relates them, names their parent or gives files. */
export type LinkDraft =
  | { kind: 'category'; tree_code: string }
  | {
      kind: 'relation';
      relation_type_code: string;
      system: string;
      direction: 'outgoing' | 'incoming';
    }
  | { kind: 'parent'; system: string }
  | { kind: 'asset'; role_code: string };

/** How one column of the file is imported; no attribute and no link means it is ignored. */
export type ColumnDraft = {
  column: string;
  attribute_id: string | null;
  link?: LinkDraft;
  /** `*` for an attribute that is not localizable; '' until a locale is picked. */
  locale: string;
  /** `*` unless the column sets values for a catalog. */
  catalog: string;
  /** `*` when not for a channel; '' until a catalog or channel is picked. */
  channel: string;
  /** Upstream code to option code; undefined reads cells as option codes. */
  value_map?: Record<string, string>;
  /** Cells hold identifiers in this system rather than record ids. */
  reference_system?: string;
};

/**
 * A first guess at the mapping of a column from its header: `code`, or `code@locale`, optionally
 * followed by `#channel`, as exports write them; else the attribute's code or label in any case.
 */
export const guessColumn = (
  column: string,
  attributes: readonly MappableAttribute[]
): ColumnDraft => {
  const [nameAndLocale = '', channel] = column.trim().split('#');
  const [name = '', locale] = nameAndLocale.split('@');
  const key = name.trim().toLowerCase();
  const attribute =
    attributes.find(candidate => candidate.code.toLowerCase() === key) ??
    attributes.find(candidate => candidate.label.toLowerCase() === key);
  if (!attribute) return { column, attribute_id: null, locale: '*', catalog: '*', channel: '*' };
  return withAttribute(
    { column, attribute_id: null, locale: '*', catalog: '*', channel: '*' },
    attribute,
    {
      locale: locale?.trim() ?? '',
      catalog: '*',
      channel: channel?.trim() ?? ''
    }
  );
};

/** The column mapped to another attribute, keeping a locale and scope that still apply. */
export const withAttribute = (
  draft: ColumnDraft,
  attribute: MappableAttribute | null,
  keep: { locale: string; catalog: string; channel: string } = {
    locale: draft.locale,
    catalog: draft.catalog,
    channel: draft.channel
  }
): ColumnDraft => ({
  column: draft.column,
  ...(attribute?.id === draft.attribute_id && draft.value_map
    ? { value_map: draft.value_map }
    : {}),
  ...(attribute?.id === draft.attribute_id && draft.reference_system !== undefined
    ? { reference_system: draft.reference_system }
    : {}),
  attribute_id: attribute?.id ?? null,
  locale: attribute?.localizable ? (keep.locale === '*' ? '' : keep.locale) : '*',
  catalog: attribute?.scopable ? keep.catalog : '*',
  channel:
    attribute?.scopable && keep.catalog === '*' ? (keep.channel === '*' ? '' : keep.channel) : '*'
});

/** The defined identifier system a column is named after, e.g. `erp` for a column named ERP. */
export const guessSystem = (column: string, systems: readonly string[]) => {
  const code = column.trim().toLowerCase();
  return systems.includes(code) ? code : '';
};

/** What is missing before an import can start, or null when it can. */
export const mappingProblem = (
  drafts: readonly ColumnDraft[],
  match: { column: string; system: string }
): string | null => {
  if (match.column === '') return t('transfers.chooseIdentifierColumn');
  if (!IDENTIFIER_TYPE_CODE.test(match.system)) {
    return t('transfers.nameTheSystem');
  }
  const mapped = drafts.filter(draft => draft.attribute_id !== null);
  const links = drafts.filter(draft => draft.link !== undefined);
  if (mapped.length + links.length === 0) return t('transfers.mapAColumn');
  for (const { column, link } of links) {
    if (link?.kind === 'category' && link.tree_code === '') {
      return t('transfers.chooseTree', { column });
    }
    if (link?.kind === 'relation' && link.relation_type_code === '') {
      return t('transfers.chooseRelationType', { column });
    }
    if (link?.kind === 'asset' && link.role_code === '') {
      return t('transfers.chooseAssetRole', { column });
    }
    if (link && 'system' in link && !IDENTIFIER_TYPE_CODE.test(link.system)) {
      return t('transfers.nameReferenceSystem', { column });
    }
  }
  if (links.filter(draft => draft.link?.kind === 'parent').length > 1) {
    return t('transfers.oneParentColumn');
  }
  const incomplete = mapped.find(draft => draft.locale === '' || draft.channel === '');
  if (incomplete) return t('transfers.chooseScope', { column: incomplete.column });
  const unmapped = mapped.find(draft =>
    Object.values(draft.value_map ?? {}).some(option => option === '')
  );
  if (unmapped) return t('transfers.chooseOptions', { column: unmapped.column });
  const system = mapped.find(
    draft =>
      draft.reference_system !== undefined && !IDENTIFIER_TYPE_CODE.test(draft.reference_system)
  );
  if (system) return t('transfers.nameReferenceSystem', { column: system.column });
  return null;
};

/** The mapping the API takes: the columns mapped to an attribute. */
export const toColumnMappings = (drafts: readonly ColumnDraft[]): ColumnMapping[] =>
  drafts.flatMap((draft): ColumnMapping[] =>
    draft.link
      ? [{ ...draft.link, column: draft.column }]
      : draft.attribute_id === null
        ? []
        : [
            {
              column: draft.column,
              attribute_id: draft.attribute_id,
              locale: draft.locale,
              catalog: draft.catalog,
              channel: draft.channel,
              ...(draft.value_map && Object.keys(draft.value_map).length > 0
                ? { value_map: draft.value_map }
                : {}),
              ...(draft.reference_system ? { reference_system: draft.reference_system } : {})
            }
          ]
  );

/**
 * What the workspace's change policy makes of each mapped column: written, proposed for review,
 * or left out, as an import proposes values only.
 */
export const splitByPolicy = (
  columns: readonly ColumnMapping[],
  attributes: readonly { id: string; group_ids: readonly string[] }[],
  policy: { all: boolean; attributeGroups: readonly string[] }
) => {
  const groups = new Map(attributes.map(({ id, group_ids }) => [id, group_ids]));
  const split = { written: [] as string[], proposed: [] as string[], skipped: [] as string[] };
  for (const mapping of columns) {
    if (!('attribute_id' in mapping)) {
      split[policy.all ? 'skipped' : 'written'].push(mapping.column);
      continue;
    }
    const covered =
      policy.all ||
      (groups.get(mapping.attribute_id) ?? []).some(id => policy.attributeGroups.includes(id));
    split[covered ? 'proposed' : 'written'].push(mapping.column);
  }
  return split;
};

/**
 * The drafts for the columns of a file under a saved source: its columns keep their mapping and
 * the rest are ignored. Also the mapped columns the file lacks.
 */
export const draftsFromSource = (
  columns: readonly string[],
  source: Pick<ImportSource, 'match' | 'columns'>
) => {
  const mapped = new Map(source.columns.map(mapping => [mapping.column.trim(), mapping]));
  const drafts: ColumnDraft[] = columns.map(column => {
    const mapping = mapped.get(column.trim());
    if (mapping && !('attribute_id' in mapping)) {
      const { column: _, ...link } = mapping;
      return {
        column,
        attribute_id: null,
        locale: '*',
        catalog: '*',
        channel: '*',
        link: link.kind === 'relation' ? { ...link, direction: link.direction ?? 'outgoing' } : link
      };
    }
    return mapping
      ? {
          column,
          attribute_id: mapping.attribute_id,
          locale: mapping.locale ?? '*',
          catalog: mapping.catalog ?? '*',
          channel: mapping.channel ?? '*',
          ...(mapping.value_map ? { value_map: { ...mapping.value_map } } : {}),
          ...(mapping.reference_system !== undefined
            ? { reference_system: mapping.reference_system }
            : {})
        }
      : { column, attribute_id: null, locale: '*', catalog: '*', channel: '*' };
  });
  const present = new Set(columns.map(column => column.trim()));
  const missing = [source.match.column, ...source.columns.map(mapping => mapping.column)].filter(
    column => !present.has(column.trim())
  );
  return { drafts, match: { ...source.match }, missing };
};

const canonical = (columns: readonly ColumnMapping[]) =>
  JSON.stringify(
    columns
      .map(column =>
        'attribute_id' in column
          ? {
              column: column.column.trim(),
              attribute_id: column.attribute_id,
              locale: column.locale ?? '*',
              catalog: column.catalog ?? '*',
              channel: column.channel ?? '*',
              value_map: column.value_map ? Object.entries(column.value_map).sort() : null,
              reference_system: column.reference_system ?? null
            }
          : {
              ...column,
              column: column.column.trim(),
              ...(column.kind === 'relation' ? { direction: column.direction ?? 'outgoing' } : {})
            }
      )
      .sort((a, b) => (a.column < b.column ? -1 : a.column > b.column ? 1 : 0))
  );

/** Whether the mapping on screen is the one the source has saved. */
export const sameMapping = (
  source: Pick<ImportSource, 'match' | 'columns'>,
  match: { column: string; system: string },
  drafts: readonly ColumnDraft[]
) =>
  source.match.column === match.column &&
  source.match.system === match.system &&
  canonical(source.columns) === canonical(toColumnMappings(drafts));

/** The distinct codes in the sample of a column, each item of a list on its own. */
export const sampleCodes = (samples: readonly string[], multiple: boolean) => [
  ...new Set(
    samples
      .flatMap(cell => (multiple ? cell.split(CSV_LIST_SEPARATOR) : [cell]))
      .map(code => code.trim())
      .filter(code => code !== '')
  )
];

/**
 * A value map for the codes: kept where it maps them already, else the option whose code or label
 * is the code in any case, else none yet (`''`).
 */
export const guessValueMap = (
  codes: readonly string[],
  options: readonly { code: string; label: string }[],
  current: Record<string, string> = {}
) => {
  const map: Record<string, string> = { ...current };
  for (const code of codes) {
    if (map[code] !== undefined) continue;
    const key = code.toLowerCase();
    map[code] =
      options.find(
        option => option.code.toLowerCase() === key || option.label.toLowerCase() === key
      )?.code ?? '';
  }
  return map;
};

const SOURCE_CODE = /^[a-z0-9_.-]{1,48}$/;

/** A source code from a name, e.g. `erp` for ERP or `acme-plm` for Acme PLM. */
export const guessSourceCode = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

/** What is wrong with the name and code of a new source, or null. */
export const sourceProblem = (source: { name: string; code: string }) =>
  source.name.trim() === ''
    ? t('transfers.nameTheSource')
    : SOURCE_CODE.test(source.code)
      ? null
      : t('transfers.sourceCodeRule');

/** How far a run has come, 0 to 1; null while the total is unknown. */
export const progressRatio = ({ total, done }: TransferRun['progress']) =>
  total === null ? null : total === 0 ? 1 : Math.min(done / total, 1);

const number = (n: number) => format().number(n);

/** e.g. "1,640 / 4,000 rows". */
export const describeProgress = (run: Pick<TransferRun, 'kind' | 'progress'>) => {
  const rows = run.kind === 'import';
  const { total, done } = run.progress;
  if (total === null) {
    return t(rows ? 'transfers.rowCount' : 'catalog.recordCount', { count: done });
  }
  return t(rows ? 'transfers.rowsOf' : 'transfers.recordsOf', {
    count: total,
    done: number(done)
  });
};

export const STATUS_LABELS: Record<TransferRun['status'], string> = {
  get queued() {
    return t('transfers.statusQueued');
  },
  get running() {
    return t('transfers.statusRunning');
  },
  get succeeded() {
    return t('transfers.statusSucceeded');
  },
  get failed() {
    return t('transfers.statusFailed');
  },
  get cancelled() {
    return t('transfers.statusCancelled');
  }
};

/** The status as a user reads it: a running run asked to stop is stopping. */
export const statusLabel = (run: Pick<TransferRun, 'status' | 'cancel_requested'>) =>
  run.status === 'running' && run.cancel_requested
    ? t('transfers.statusStopping')
    : STATUS_LABELS[run.status];

/** Where a resumed import continues, e.g. "row 1,641". */
export const resumePoint = (run: Pick<TransferRun, 'kind' | 'progress'>) =>
  run.kind === 'import'
    ? t('transfers.atRow', { row: number(run.progress.done + 2) })
    : t('transfers.atRecord', { record: number(run.progress.done + 1) });

/** Saves a downloaded file under its name. */
export const saveFile = (file: Blob, name: string) => {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};
