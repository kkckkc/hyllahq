import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { membersQuery } from '../members/memberQueries';
import { PageHeader } from '../routes/PageHeader';
import { AUDIT_PAGE_SIZE, type AuditSearch, auditQuery } from './auditQueries';
import { changedFields, formatValue } from './auditDiff';
import { type ActorKind, actorKind, groupByDay, timeLabel } from './auditDisplay';
import styles from './AuditLogPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const ALL = 'all';
const SEARCH_DELAY_MS = 300;

const KINDS: {
  value: AuditEntry['target_kind'];
  label: string;
  noun: string;
}[] = [
  { value: 'attribute', label: 'Attributes', noun: 'attribute' },
  {
    value: 'attribute_group',
    label: 'Attribute groups',
    noun: 'attribute group'
  },
  { value: 'entity_type', label: 'Entity types', noun: 'entity type' },
  { value: 'family', label: 'Families', noun: 'family' },
  {
    value: 'variant_definition',
    label: 'Variant definitions',
    noun: 'variant definition'
  },
  { value: 'entity', label: 'Records', noun: 'record' },
  { value: 'value', label: 'Values', noun: 'value' },
  { value: 'member', label: 'Members', noun: 'member' },
  { value: 'role', label: 'Roles', noun: 'role' },
  { value: 'import_source', label: 'Import sources', noun: 'import source' },
  { value: 'channel', label: 'Channels', noun: 'channel' },
  { value: 'locale', label: 'Locales', noun: 'locale' },
  { value: 'catalog', label: 'Catalogs', noun: 'catalog' },
  { value: 'category_tree', label: 'Category trees', noun: 'category tree' },
  { value: 'category', label: 'Categories', noun: 'category' }
];

const ACTIONS: { value: AuditEntry['action']; label: string }[] = [
  { value: 'create', label: 'Created' },
  { value: 'update', label: 'Updated' },
  { value: 'delete', label: 'Deleted' },
  { value: 'move', label: 'Moved' },
  { value: 'migrate', label: 'Migrated' },
  { value: 'merge', label: 'Merged' }
];

/** The kind of a target as a noun in a sentence, like `attribute group`. */
const kindNoun = (kind: string) => KINDS.find(item => item.value === kind)?.noun ?? kind;
const actionLabel = (action: string) =>
  ACTIONS.find(item => item.value === action)?.label ?? action;

/** The part of the workspace a kind of target belongs to, and whether it is worth singling out. */
const areaOf = (kind: AuditEntry['target_kind']) =>
  kind === 'member' || kind === 'role'
    ? { label: 'Permissions', tone: 'info' }
    : kind === 'entity' || kind === 'value'
      ? { label: 'Products', tone: 'muted' }
      : { label: 'Data model', tone: 'muted' };

const ACTOR_KINDS: Record<ActorKind, string> = {
  person: 'Person',
  token: 'Token',
  system: 'System'
};

const keyOf = (entry: AuditEntry) => `${entry.sequence}:${entry.ordinal}`;

const summaryOf = (entry: AuditEntry) =>
  `${actionLabel(entry.action)} ${kindNoun(entry.target_kind)} ${entry.target_label ?? entry.target_id}`;

const Changes = ({ entry }: { entry: AuditEntry }) => {
  const fields = changedFields(entry.old_value, entry.new_value);
  if (fields.length === 0) return <p className={styles.muted}>No field changed</p>;
  return (
    <ul className={styles.changes}>
      {fields.map(({ field, before, after }) => (
        <li key={field} className={styles.change}>
          <span className={styles.field}>{field}</span>
          <span className={styles.diff}>
            {before !== undefined && <del className={styles.old}>{formatValue(before)}</del>}
            {before !== undefined && after !== undefined && <span aria-hidden="true">→</span>}
            {after !== undefined && <ins className={styles.new}>{formatValue(after)}</ins>}
          </span>
        </li>
      ))}
    </ul>
  );
};

const Details = ({ entry, who }: { entry: AuditEntry; who: string }) => {
  const created = new Date(entry.created_at);
  const facts: [string, string, boolean][] = [
    ['Target', entry.target_label ?? entry.target_id, false],
    ['Target id', entry.target_id, true],
    ...(entry.entity_id !== null && entry.entity_id !== entry.target_id
      ? [['Record', entry.entity_id, true] as [string, string, boolean]]
      : []),
    ...(entry.schema_version !== null
      ? [['Version', String(entry.schema_version), false] as [string, string, boolean]]
      : []),
    ['Source', entry.source, true],
    ['Event', `#${entry.sequence}.${entry.ordinal}`, true]
  ];
  return (
    <>
      <div className={styles.summary}>
        <span className={styles.summaryTitle}>{summaryOf(entry)}</span>
        <span className={styles.muted}>
          {created.toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'short'
          })}{' '}
          · {who}
        </span>
        {entry.message && <span>{entry.message}</span>}
      </div>
      <div className={styles.block}>
        <span className={styles.label}>Change</span>
        <div className={styles.diffCard}>
          <Changes entry={entry} />
        </div>
      </div>
      <dl className={styles.facts}>
        {facts.map(([term, value, mono]) => (
          <div key={term} className={styles.fact}>
            <dt className={styles.muted}>{term}</dt>
            <dd className={mono ? styles.mono : undefined}>{value}</dd>
          </div>
        ))}
      </dl>
    </>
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
  const workspace = useWorkspaceId();
  const canView = useCan('audit.view');
  const canSeeMembers = useCan('members.manage');
  const log = useQuery({ ...auditQuery(workspace, search), enabled: canView });
  const members = useQuery({
    ...membersQuery(workspace),
    enabled: canSeeMembers
  });
  const user = useQuery(currentUserQuery);
  const page = search.page ?? 1;
  const q = search.q ?? '';
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);

  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed === q) return;
    const timer = setTimeout(
      () =>
        onSearchChange({
          ...search,
          q: typed === '' ? undefined : typed,
          page: undefined
        }),
      SEARCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [typed, q, search, onSearchChange]);

  if (!canView) {
    return (
      <div className={styles.page}>
        <div className={styles.header}>
          <PageHeader eyebrow="Settings" title="Audit log" />
        </div>
        <p className={`${styles.muted} ${styles.inset}`}>
          You do not have access to the audit log.
        </p>
      </div>
    );
  }

  const nameOf = (actor: string | null) =>
    actor === null
      ? 'System'
      : (members.data?.find(member => member.user_id === actor)?.display_name ??
        (actor === user.data?.id ? user.data.display_name : actor));

  const total = log.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * AUDIT_PAGE_SIZE + 1;
  const last = Math.min(page * AUDIT_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const filtered = Object.keys(search).some(key => key !== 'page');
  const setFilter = (changes: Partial<AuditSearch>) =>
    onSearchChange({ ...search, ...changes, page: undefined });

  const items = log.data?.items ?? [];
  const selected = items.find(entry => keyOf(entry) === selectedKey) ?? items[0];

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <PageHeader
          eyebrow="Settings"
          title="Audit log"
          subtitle={
            log.data
              ? `Changes to the data model, records, members and roles · ${total} changes`
              : 'Changes to the data model, records, members and roles'
          }
        />
      </div>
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
            setFilter({
              kind: value === ALL ? undefined : (value as AuditEntry['target_kind'])
            })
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
            setFilter({
              action: value === ALL ? undefined : (value as AuditEntry['action'])
            })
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
              ...members.data.map(member => ({
                value: member.user_id,
                label: member.display_name
              }))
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
      <div className={styles.body}>
        <section aria-label="Events" className={styles.list}>
          {log.error && <p role="alert">{errorMessage(log.error)}</p>}
          {log.data && (
            <>
              <div className={styles.card}>
                <div className={styles.grid}>
                  <div className={`${styles.row} ${styles.head}`} aria-hidden="true">
                    <span>When</span>
                    <span>Who</span>
                    <span>What</span>
                    <span>Area</span>
                  </div>
                  {groupByDay(items, new Date()).map(group => (
                    <div key={group.day}>
                      <div className={styles.day}>{group.day}</div>
                      {group.entries.map(entry => {
                        const kind = actorKind(entry);
                        const area = areaOf(entry.target_kind);
                        return (
                          <button
                            key={keyOf(entry)}
                            type="button"
                            className={`${styles.row} ${styles.event}`}
                            aria-pressed={entry === selected}
                            onClick={() => setSelectedKey(keyOf(entry))}
                          >
                            <span className={styles.time}>{timeLabel(entry.created_at)}</span>
                            <span className={styles.who}>
                              <span className={styles.pill} data-kind={kind}>
                                {ACTOR_KINDS[kind]}
                              </span>
                              <span className={styles.name}>{nameOf(entry.actor)}</span>
                            </span>
                            <span className={styles.what}>
                              {actionLabel(entry.action)} {kindNoun(entry.target_kind)}{' '}
                              <strong>{entry.target_label ?? entry.target_id}</strong>
                            </span>
                            <span className={styles.area} data-tone={area.tone}>
                              {area.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  {total === 0 && (
                    <p className={styles.empty}>
                      {filtered
                        ? 'No changes match these filters.'
                        : 'Nothing has been changed yet.'}
                    </p>
                  )}
                </div>
              </div>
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
        </section>
        {selected && (
          <aside aria-label="Event details" className={styles.details}>
            <span className={styles.eyebrow}>Event</span>
            <Details entry={selected} who={nameOf(selected.actor)} />
          </aside>
        )}
      </div>
    </div>
  );
};
