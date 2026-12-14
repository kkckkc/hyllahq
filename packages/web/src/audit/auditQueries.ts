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
  'role'
] as const satisfies readonly AuditEntry['target_kind'][];

export const auditActions = [
  'create',
  'update',
  'delete',
  'move',
  'migrate',
  'merge'
] as const satisfies readonly AuditEntry['action'][];

export type AuditSearch = {
  q?: string;
  kind?: AuditEntry['target_kind'];
  action?: AuditEntry['action'];
  actor?: string;
  /** Dates as YYYY-MM-DD */
  from?: string;
  to?: string;
  page?: number;
};

// The days of the filter are the user's, so they begin and end by their time zone
const startOfDay = (date: string) => format().startOfDay(date).toISOString();
const endOfDay = (date: string) => format().endOfDay(date).toISOString();

export const auditQuery = (workspace: string, search: AuditSearch) =>
  queryOptions({
    queryKey: ['audit', workspace, search],
    queryFn: () =>
      api.audit.list({
        workspace,
        q: search.q,
        kind: search.kind,
        action: search.action,
        actor: search.actor,
        from: search.from === undefined ? undefined : startOfDay(search.from),
        to: search.to === undefined ? undefined : endOfDay(search.to),
        limit: AUDIT_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * AUDIT_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });
