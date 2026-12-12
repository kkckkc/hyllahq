import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import { BULK_MAX_RECORDS, type RecordItem } from '@hyllahq/api-types/recordsContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/apiClient';
import { chunkRecords, type BulkRecordInput, type RowResult } from './recordGrid';

export type GridFilter = {
  entityTypeId: string;
  status?: EntityStatus;
  familyId?: string;
  catalog?: string;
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
          ...(filter.status ? { status: filter.status } : {}),
          ...(filter.familyId ? { family_id: filter.familyId } : {}),
          ...(filter.catalog ? { catalog: filter.catalog } : {}),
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
