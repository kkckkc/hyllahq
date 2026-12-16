import { format } from '../i18n/i18n';
import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const AUDIT_PAGE_SIZE = 15;

export const auditKinds = [
  'attribute',
  'attribute_group',
  'entity_type',
  'family',
  'variant_definition',
  'entity',
  'value',
  'member',
  'role',
  'security'
] as const satisfies readonly AuditEntry['target_kind'][];

export const auditActions = [
  'create',
  'update',
  'delete',
  'move',
  'migrate',
  'merge'
] as const satisfies readonly NonNullable<AuditEntry['action']>[];

export type AuditSearch = {
  q?: string;
  kind?: AuditEntry['target_kind'];
  action?: NonNullable<AuditEntry['action']>;
  actor?: string;
  /** Dates as YYYY-MM-DD */
  from?: string;
  to?: string;
  page?: number;
  /** The export job shown, as linked from the inbox */
  export?: string;
};

// The days of the filter are the user's, so they begin and end by their time zone
const startOfDay = (date: string) => format().startOfDay(date).toISOString();
const endOfDay = (date: string) => format().endOfDay(date).toISOString();

/** The filters of the page, as the API takes them. */
export const auditFilter = (search: AuditSearch) => ({
  q: search.q,
  kind: search.kind,
  action: search.action,
  actor: search.actor,
  from: search.from === undefined ? undefined : startOfDay(search.from),
  to: search.to === undefined ? undefined : endOfDay(search.to)
});

export const auditQuery = (workspace: string, search: AuditSearch) => {
  const { export: _export, ...filtered } = search;
  return queryOptions({
    queryKey: ['audit', workspace, filtered],
    queryFn: () =>
      api.audit.list({
        workspace,
        ...auditFilter(search),
        limit: AUDIT_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * AUDIT_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });
};

const EXPORT_POLL_MS = 2_000;

export const auditExportQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['audit-export', workspace, id],
    queryFn: () => api.audit.exports.get({ workspace, id }),
    refetchInterval: query => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'running' ? EXPORT_POLL_MS : false;
    }
  });
