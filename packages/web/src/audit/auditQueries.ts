import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const AUDIT_PAGE_SIZE = 25;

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
  'migrate'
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

const startOfDay = (date: string) => `${date}T00:00:00.000Z`;
const endOfDay = (date: string) => `${date}T23:59:59.999Z`;

export const auditQuery = (search: AuditSearch) =>
  queryOptions({
    queryKey: ['audit', WORKSPACE, search],
    queryFn: () =>
      api.audit.list({
        workspace: WORKSPACE,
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
