import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { membersQuery } from '../members/memberQueries';
import { PageHeader } from '../routes/PageHeader';
import { AUDIT_PAGE_SIZE, type AuditSearch, auditQuery } from './auditQueries';
import { changedFields, formatValue } from './auditDiff';
import styles from './AuditLogPage.module.css';

const ALL = 'all';
const SEARCH_DELAY_MS = 300;

const KINDS: { value: AuditEntry['target_kind']; label: string }[] = [
  { value: 'attribute', label: 'Attributes' },
  { value: 'attribute_group', label: 'Attribute groups' },
  { value: 'entity_type', label: 'Entity types' },
  { value: 'family', label: 'Families' },
  { value: 'variant_definition', label: 'Variant definitions' },
  { value: 'entity', label: 'Records' },
  { value: 'value', label: 'Values' },
  { value: 'member', label: 'Members' },
  { value: 'role', label: 'Roles' }
];

const ACTIONS: { value: AuditEntry['action']; label: string }[] = [
  { value: 'create', label: 'Created' },
  { value: 'update', label: 'Updated' },
  { value: 'delete', label: 'Deleted' },
  { value: 'move', label: 'Moved' },
  { value: 'migrate', label: 'Migrated' }
];

const kindLabel = (kind: string) => KINDS.find(item => item.value === kind)?.label ?? kind;
const actionLabel = (action: string) =>
  ACTIONS.find(item => item.value === action)?.label ?? action;

const timestamp = (iso: string) => iso.slice(0, 19).replace('T', ' ');

const Changes = ({ entry }: { entry: AuditEntry }) => {
  const fields = changedFields(entry.old_value, entry.new_value);
  if (fields.length === 0) return <span className={styles.muted}>No field changed</span>;
  return (
    <ul className={styles.changes}>
      {fields.map(({ field, before, after }) => (
        <li key={field}>
          <span className={styles.field}>{field}</span>{' '}
          {before !== undefined && <span className={styles.old}>{formatValue(before)}</span>}
          {before !== undefined && after !== undefined && ' → '}
          {after !== undefined && <span>{formatValue(after)}</span>}
        </li>
      ))}
    </ul>
  );
};

/** Changes to data and configuration, newest first. The URL holds the filters and the page. */
export const AuditLogPage = ({
  search,
  onSearchChange
}: {
  search: AuditSearch;
  onSearchChange: (search: AuditSearch) => void;
}) => {
  const canView = useCan('audit.view');
  const canSeeMembers = useCan('members.manage');
  const log = useQuery({ ...auditQuery(search), enabled: canView });
  const members = useQuery({ ...membersQuery, enabled: canSeeMembers });
  const page = search.page ?? 1;
  const q = search.q ?? '';

  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed === q) return;
    const timer = setTimeout(
      () => onSearchChange({ ...search, q: typed === '' ? undefined : typed, page: undefined }),
      SEARCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [typed, q, search, onSearchChange]);

  if (!canView) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow="Settings" title="Audit log" />
        <p className={styles.muted}>You do not have access to the audit log.</p>
      </div>
    );
  }

  const nameOf = (actor: string | null) =>
    actor === null
      ? 'System'
      : (members.data?.find(member => member.user_id === actor)?.display_name ?? actor);

  const total = log.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * AUDIT_PAGE_SIZE + 1;
  const last = Math.min(page * AUDIT_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const filtered = Object.keys(search).some(key => key !== 'page');
  const setFilter = (changes: Partial<AuditSearch>) =>
    onSearchChange({ ...search, ...changes, page: undefined });

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Audit log"
        subtitle={log.data ? `${total} changes` : undefined}
      />
      <div className={styles.filters}>
        <Input
          className={styles.search}
          type="search"
          aria-label="Search the audit log"
          placeholder="Search by name or id…"
          value={typed}
          onChange={event => setTyped(event.target.value)}
        />
        <Select
          items={[{ value: ALL, label: 'Any kind' }, ...KINDS]}
          value={search.kind ?? ALL}
          onValueChange={value =>
            setFilter({ kind: value === ALL ? undefined : (value as AuditEntry['target_kind']) })
          }
        >
          <SelectTrigger aria-label="Kind" size="sm" />
          <SelectContent>
            <SelectItem value={ALL}>Any kind</SelectItem>
            {KINDS.map(item => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={[{ value: ALL, label: 'Any action' }, ...ACTIONS]}
          value={search.action ?? ALL}
          onValueChange={value =>
            setFilter({ action: value === ALL ? undefined : (value as AuditEntry['action']) })
          }
        >
          <SelectTrigger aria-label="Action" size="sm" />
          <SelectContent>
            <SelectItem value={ALL}>Any action</SelectItem>
            {ACTIONS.map(item => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {members.data && (
          <Select
            items={[
              { value: ALL, label: 'Anyone' },
              ...members.data.map(member => ({ value: member.user_id, label: member.display_name }))
            ]}
            value={search.actor ?? ALL}
            onValueChange={value => setFilter({ actor: value === ALL ? undefined : String(value) })}
          >
            <SelectTrigger aria-label="Changed by" size="sm" />
            <SelectContent>
              <SelectItem value={ALL}>Anyone</SelectItem>
              {members.data.map(member => (
                <SelectItem key={member.user_id} value={member.user_id}>
                  {member.display_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Input
          className={styles.date}
          type="date"
          aria-label="From date"
          value={search.from ?? ''}
          onChange={event => setFilter({ from: event.target.value || undefined })}
        />
        <Input
          className={styles.date}
          type="date"
          aria-label="To date"
          value={search.to ?? ''}
          onChange={event => setFilter({ to: event.target.value || undefined })}
        />
        {filtered && (
          <Button variant="ghost" tone="neutral" size="sm" onClick={() => onSearchChange({})}>
            Clear filters
          </Button>
        )}
      </div>
      {log.error && <p role="alert">{errorMessage(log.error)}</p>}
      {log.data && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>What</TableHead>
                <TableHead>Change</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.data.items.map(entry => (
                <TableRow key={`${entry.sequence}:${entry.ordinal}`}>
                  <TableCell className={styles.mono}>{timestamp(entry.created_at)}</TableCell>
                  <TableCell>{nameOf(entry.actor)}</TableCell>
                  <TableCell>
                    <span className={styles.target}>
                      <span>
                        {actionLabel(entry.action)} {kindLabel(entry.target_kind).toLowerCase()}{' '}
                        <strong>{entry.target_label ?? entry.target_id}</strong>
                      </span>
                      <span className={styles.mono}>
                        {entry.entity_id ?? entry.target_id}
                        {entry.schema_version !== null && ` · version ${entry.schema_version}`}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <Changes entry={entry} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {total === 0 && (
            <p className={styles.muted}>
              {filtered ? 'No changes match.' : 'Nothing has been changed yet.'}
            </p>
          )}
          <div className={styles.pager}>
            <span className={styles.muted}>
              {first}-{last} of {total}
            </span>
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={page <= 1}
              onClick={() => goTo(page - 1)}
            >
              Previous
            </Button>
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={last >= total}
              onClick={() => goTo(page + 1)}
            >
              Next
            </Button>
          </div>
        </>
      )}
    </div>
  );
};
