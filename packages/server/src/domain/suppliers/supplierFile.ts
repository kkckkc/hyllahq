import { CellError } from '@hyllahq/api-types/attributeTypes/definition';
import {
  PORTAL_MAX_ITEMS,
  type PortalFilePreview,
  type PortalFileRow,
  type PortalItem
} from '@hyllahq/api-types/supplierPortalContract';
import { SUPPLIER_MAX_PRODUCTS } from '@hyllahq/api-types/suppliersContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { stage } from '../changeRequests/changeRequestService';
import { isBlankRecord } from '../transfers/csv';
import { cellToValue } from '../transfers/csvValues';
import { readTable, readWorkbook, sheetRecords } from '../transfers/uploadedTable';
import { looksLikeXlsx } from '../transfers/xlsx';
import { eligibleRequestEntities, requestedAttributes, submissionsOf } from './dataRequests';
import type { DataRequestDb } from './db/suppliersDatabase';
import {
  badRequest,
  PORTAL_ACCESS,
  proposedItems,
  requireNotPending,
  requireOpen
} from './supplierPortalService';
import { templateColumns } from './supplierTemplate';

type Column = ReturnType<typeof templateColumns>[number];
type RowError = PortalFileRow['errors'][number];

export const rowError = (message: string, column: string | null = null): RowError => ({
  column,
  message
});

export const rowErrorsOf = (error: unknown, columns: readonly Column[]): RowError[] => {
  if (!(error instanceof ORPCError) || error.status >= 500) throw error;
  const fields = (error.data as { field_errors?: Record<string, string> } | undefined)
    ?.field_errors;
  if (!fields) return [rowError(error.message)];
  return Object.entries(fields).map(([key, message]) =>
    rowError(
      message,
      columns.find(column => key === `${column.attribute_id}:${column.locale}:*:*`)?.header ?? null
    )
  );
};

const headerErrors = (headers: readonly string[], columns: ReadonlyMap<string, Column>) => {
  if (headers[0] !== 'id' || headers[1] !== 'title') {
    return ["The first two columns must be 'id' and 'title'"];
  }
  if (headers.length < 3) return ['Include at least one requested value column'];
  const seen = new Set<string>();
  const errors = [];
  for (const header of headers.slice(2)) {
    if (!columns.has(header)) errors.push(`Column '${header}' was not requested`);
    else if (seen.has(header)) errors.push(`Column '${header}' appears twice`);
    seen.add(header);
  }
  return errors;
};

/** Read the template on the server. Keep source record positions even across blank rows. */
export const previewSupplierFile = async (
  db: DatabaseAdapter,
  request: DataRequestDb,
  userId: string,
  file: File,
  maxFileBytes: number,
  sheet?: string,
  headerRow = 1
): Promise<PortalFilePreview> => {
  requireOpen(request);
  if (file.size > maxFileBytes) {
    throw badRequest(`The file is larger than ${Math.floor(maxFileBytes / 1048576)} MB`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const preview: PortalFilePreview = {
    sheets: null,
    sheet: null,
    header_row: null,
    file_errors: [],
    rows: []
  };

  let records: string[][];
  if (looksLikeXlsx(bytes)) {
    const workbook = await readWorkbook(bytes);
    const chosen = sheet ?? workbook.sheets[0];
    if (chosen === undefined) throw badRequest('The workbook has no sheets');
    preview.sheets = workbook.sheets;
    preview.sheet = chosen;
    preview.header_row = headerRow;
    try {
      records = sheetRecords(workbook, chosen, headerRow);
    } catch (error) {
      preview.file_errors = rowErrorsOf(error, []).map(problem => problem.message);
      return preview;
    }
  } else {
    records = (await readTable(bytes)).records;
    headerRow = 1;
  }

  const attributes = await requestedAttributes(db, request);
  const columns = templateColumns(attributes, request.locales);
  const byHeader = new Map(columns.map(column => [column.header, column]));
  const byId = new Map(attributes.map(attribute => [attribute.id, attribute]));
  const [header = [], ...data] = records;
  const headers = header.map(cell => cell.trim());
  preview.file_errors = headerErrors(headers, byHeader);
  if (preview.file_errors.length) return preview;

  const rows = data
    .map((cells, index) => ({ cells, row: headerRow + index + 1 }))
    .filter(({ cells }) => !isBlankRecord(cells));
  if (rows.length > SUPPLIER_MAX_PRODUCTS) {
    preview.file_errors = [`The file has more than ${SUPPLIER_MAX_PRODUCTS} rows`];
    return preview;
  }

  const entities = await eligibleRequestEntities(db, request);
  const eligible = new Set(entities.map(entity => entity.entity_id));
  const submissions = await submissionsOf(db, request.workspace_id, entities);
  const counts = new Map<string, number>();
  for (const { cells } of rows) {
    const id = cells[0]?.trim() ?? '';
    if (!isBlankRecord(cells.slice(2))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const actor = { workspaceId: request.workspace_id, userId, access: PORTAL_ACCESS };
  for (const { cells, row } of rows) {
    const entity_id = cells[0]?.trim() ?? '';
    const result: PortalFileRow = { row, entity_id, status: 'skipped', items: [], errors: [] };
    preview.rows.push(result);
    if (isBlankRecord(cells.slice(2))) continue;
    const items: PortalItem[] = [];
    if (!eligible.has(entity_id))
      result.errors.push(rowError('Record not found in this request', 'id'));
    else if ((counts.get(entity_id) ?? 0) > 1)
      result.errors.push(rowError('Record appears more than once', 'id'));
    if (!isBlankRecord(cells.slice(headers.length)))
      result.errors.push(rowError('Row has values beyond the named columns'));
    for (const [index, name] of headers.entries()) {
      if (index < 2) continue;
      const raw = cells[index] ?? '';
      if (raw.trim() === '') continue;
      const column = byHeader.get(name)!;
      try {
        items.push({
          attribute_id: column.attribute_id,
          locale: column.locale,
          value: cellToValue(byId.get(column.attribute_id)!, raw)
        });
      } catch (error) {
        if (!(error instanceof CellError)) throw error;
        result.errors.push(rowError(error.message, name));
      }
    }
    if (items.length > PORTAL_MAX_ITEMS)
      result.errors.push(rowError(`At most ${PORTAL_MAX_ITEMS} values may be sent per record`));
    if (result.errors.length === 0) {
      try {
        requireNotPending(submissions.get(entity_id)?.status);
        await stage(db, actor, entity_id, proposedItems(items), '');
      } catch (error) {
        result.errors = rowErrorsOf(error, columns);
      }
    }
    result.status = result.errors.length > 0 ? 'error' : 'ready';
    if (result.status === 'ready') result.items = items;
  }
  return preview;
};
