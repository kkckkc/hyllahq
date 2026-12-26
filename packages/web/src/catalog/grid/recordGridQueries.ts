import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { BULK_MAX_RECORDS, type RecordItem } from '@hyllahq/api-types/recordsContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/apiClient';
import { chunkRecords, type BulkRecordInput, type RowResult } from './recordGrid';

export type GridFilter = {
  entityTypeId: string;
  /** What the list is narrowed to; it picks root records, and their variants come with them. */
  filter: RecordFilter;
};

/** Every record of the type, roots and variants, with the values each sets itself. */
export const gridRecordsQuery = (workspace: string, filter: GridFilter) =>
  queryOptions({
    queryKey: ['records', 'grid', workspace, filter],
    queryFn: async () => {
      const items: RecordItem[] = [];
      let after: string | undefined;
      do {
        const page = await api.records.list({
          workspace,
          entity_type_id: filter.entityTypeId,
          ...(filter.filter.conditions.length > 0
            ? { record_filter: JSON.stringify(filter.filter), root_matches: 'true' as const }
            : {}),
          include: 'values,identifiers',
          limit: BULK_MAX_RECORDS,
          ...(after ? { after } : {})
        });
        items.push(...page.items);
        after = page.next ?? undefined;
      } while (after);
      return items;
    }
  });

/** Sends the records in calls the API accepts, for a dry run or for real. */
export const sendBulk = async (
  workspace: string,
  records: readonly BulkRecordInput[],
  dryRun: boolean
): Promise<RowResult[]> => {
  const results: RowResult[] = [];
  for (const chunk of chunkRecords(records)) {
    const response = await api.records.bulk({ workspace, dry_run: dryRun, records: chunk });
    results.push(...response.results);
  }
  return results;
};
