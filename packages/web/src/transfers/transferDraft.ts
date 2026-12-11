import type { TransferRun } from '@hyllahq/api-types/transfersContract';

/** What the mapping step needs to know of an attribute. */
export type MappableAttribute = {
  id: string;
  code: string;
  label: string;
  localizable: boolean;
  scopable: boolean;
};

/** How one column of the file is imported; no attribute means the column is ignored. */
export type ColumnDraft = {
  column: string;
  attribute_id: string | null;
  /** `*` for an attribute that is not localizable; '' until a locale is picked. */
  locale: string;
  channel: string;
};

const SYSTEM_CODE = /^[a-z0-9_-]{1,64}$/;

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
  if (!attribute) return { column, attribute_id: null, locale: '*', channel: '*' };
  return withAttribute({ column, attribute_id: null, locale: '*', channel: '*' }, attribute, {
    locale: locale?.trim() ?? '',
    channel: channel?.trim() ?? ''
  });
};

/** The column mapped to another attribute, keeping a locale and channel that still apply. */
export const withAttribute = (
  draft: ColumnDraft,
  attribute: MappableAttribute | null,
  keep: { locale: string; channel: string } = { locale: draft.locale, channel: draft.channel }
): ColumnDraft => ({
  ...draft,
  attribute_id: attribute?.id ?? null,
  locale: attribute?.localizable ? (keep.locale === '*' ? '' : keep.locale) : '*',
  channel: attribute?.scopable ? (keep.channel === '*' ? '' : keep.channel) : '*'
});

/** A guess at the identifier system of a column, e.g. `erp` for a column named ERP. */
export const guessSystem = (column: string) => {
  const code = column.trim().toLowerCase();
  return SYSTEM_CODE.test(code) ? code : '';
};

/** What is missing before an import can start, or null when it can. */
export const mappingProblem = (
  drafts: readonly ColumnDraft[],
  match: { column: string; system: string }
): string | null => {
  if (match.column === '') return 'Choose the column that identifies each record';
  if (!SYSTEM_CODE.test(match.system)) {
    return 'Name the system of the identifiers, e.g. erp (lower case letters, digits, - and _)';
  }
  const mapped = drafts.filter(draft => draft.attribute_id !== null);
  if (mapped.length === 0) return 'Map at least one column to an attribute';
  const incomplete = mapped.find(draft => draft.locale === '' || draft.channel === '');
  if (incomplete) return `Choose the locale and channel of column ${incomplete.column}`;
  return null;
};

/** How far a run has come, 0 to 1; null while the total is unknown. */
export const progressRatio = ({ total, done }: TransferRun['progress']) =>
  total === null ? null : total === 0 ? 1 : Math.min(done / total, 1);

const number = (n: number) => n.toLocaleString('en');

/** e.g. "1,640 / 4,000 rows". */
export const describeProgress = (run: Pick<TransferRun, 'kind' | 'progress'>) => {
  const unit = run.kind === 'import' ? 'rows' : 'records';
  const { total, done } = run.progress;
  return total === null ? `${number(done)} ${unit}` : `${number(done)} / ${number(total)} ${unit}`;
};

export const STATUS_LABELS: Record<TransferRun['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled'
};

/** The status as a user reads it: a running run asked to stop is stopping. */
export const statusLabel = (run: Pick<TransferRun, 'status' | 'cancel_requested'>) =>
  run.status === 'running' && run.cancel_requested ? 'Stopping' : STATUS_LABELS[run.status];

/** Where a resumed import continues, e.g. "row 1,641". */
export const resumePoint = (run: Pick<TransferRun, 'kind' | 'progress'>) =>
  run.kind === 'import'
    ? `row ${number(run.progress.done + 2)}`
    : `record ${number(run.progress.done + 1)}`;

/** Saves a downloaded file under its name. */
export const saveFile = (file: Blob, name: string) => {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};
