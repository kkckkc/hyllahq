import { type RecordFilter, recordFilterSchema } from '@hyllahq/api-types/recordFilter';
import type { TransfersSearch } from './transferQueries';

const STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
const KINDS = ['import', 'export', 'bulk'] as const;

/** What the address of a list of runs says. */
export const transfersSearch = (search: Record<string, unknown>): TransfersSearch => {
  const status = STATUSES.find(candidate => candidate === search['status']);
  const kind = KINDS.find(candidate => candidate === search['kind']);
  return {
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
    ...(typeof search['run'] === 'string' && search['run'] !== '' ? { run: search['run'] } : {})
  };
};

export const IMPORT_EXPORT_TABS = ['import', 'export', 'sources', 'history'] as const;
export type ImportExportTab = (typeof IMPORT_EXPORT_TABS)[number];

/** What the address of Import & export says: the tab, and what is asked of it. */
export type ImportExportSearch = TransfersSearch & {
  /** Left out for the first tab the user may see */
  tab?: ImportExportTab;
  /** For the export: the type and criteria of the records, as the record list had them */
  type?: string;
  filter?: RecordFilter;
};

export const importExportSearch = (search: Record<string, unknown>): ImportExportSearch => {
  const tab = IMPORT_EXPORT_TABS.find(candidate => candidate === search['tab']);
  if (tab === 'history') {
    const { kind, ...rest } = transfersSearch(search);
    return { tab, ...rest, ...(kind && kind !== 'bulk' ? { kind } : {}) };
  }
  if (tab !== 'export') return tab ? { tab } : {};
  const filter = recordFilterSchema.safeParse(search['filter']).data;
  return typeof search['type'] === 'string' && search['type'] !== '' && filter
    ? { tab, type: search['type'], filter }
    : { tab };
};

/** The tab shown: the one asked for if the user may see it, else the first they may. */
export const shownTab = (
  asked: ImportExportTab | undefined,
  { canImport, canExport }: { canImport: boolean; canExport: boolean }
): ImportExportTab => {
  const tabs = IMPORT_EXPORT_TABS.filter(
    tab => (tab !== 'import' || canImport) && (tab !== 'export' || canExport)
  );
  return tabs.find(tab => tab === asked) ?? tabs[0] ?? 'history';
};
