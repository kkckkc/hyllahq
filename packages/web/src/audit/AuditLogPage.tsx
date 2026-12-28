import { format, t } from '../i18n/i18n';
import type { AuditEntry } from '@hyllahq/api-types/auditContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { formatStoredValue, referencedIds } from '../attributeTypes/formatStoredValue';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { currentUserQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { membersQuery } from '../members/memberQueries';
import { PageHeader } from '../routes/PageHeader';
import { AuditExportPanel } from './AuditExportPanel';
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
  {
    value: 'attribute',
    get label() {
      return t('common.attributes');
    },
    get noun() {
      return t('audit.nounAttribute');
    }
  },
  {
    value: 'attribute_group',
    get label() {
      return t('common.attributeGroups');
    },
    get noun() {
      return t('audit.nounAttributeGroup');
    }
  },
  {
    value: 'entity_type',
    get label() {
      return t('common.entityTypes');
    },
    get noun() {
      return t('audit.nounEntityType');
    }
  },
  {
    value: 'family',
    get label() {
      return t('audit.families');
    },
    get noun() {
      return t('audit.nounFamily');
    }
  },
  {
    value: 'variant_definition',
    get label() {
      return t('audit.variantDefinitions');
    },
    get noun() {
      return t('audit.nounVariantDefinition');
    }
  },
  {
    value: 'entity',
    get label() {
      return t('common.records');
    },
    get noun() {
      return t('audit.nounRecord');
    }
  },
  {
    value: 'value',
    get label() {
      return t('common.values');
    },
    get noun() {
      return t('audit.nounValue');
    }
  },
  {
    value: 'member',
    get label() {
      return t('common.members');
    },
    get noun() {
      return t('audit.nounMember');
    }
  },
  {
    value: 'role',
    get label() {
      return t('common.roles');
    },
    get noun() {
      return t('audit.nounRole');
    }
  },
  {
    value: 'change_policy',
    get label() {
      return t('settings.requireProposals');
    },
    get noun() {
      return t('audit.nounChangePolicy');
    }
  },
  {
    value: 'import_source',
    get label() {
      return t('common.importSources');
    },
    get noun() {
      return t('audit.nounImportSource');
    }
  },
  {
    value: 'channel',
    get label() {
      return t('common.channels');
    },
    get noun() {
      return t('audit.nounChannel');
    }
  },
  {
    value: 'locale',
    get label() {
      return t('common.locales');
    },
    get noun() {
      return t('audit.nounLocale');
    }
  },
  {
    value: 'glossary_term',
    get label() {
      return t('glossary.title');
    },
    get noun() {
      return t('glossary.nounTerm');
    }
  },
  {
    value: 'workspace_publication',
    get label() {
      return t('workspacePublications.title');
    },
    get noun() {
      return t('workspacePublications.nounPublication');
    }
  },
  {
    value: 'recurring_definition',
    get label() {
      return t('recurring.title');
    },
    get noun() {
      return t('recurring.noun');
    }
  },
  {
    value: 'live_delivery',
    get label() {
      return t('liveDeliveries.title');
    },
    get noun() {
      return t('liveDeliveries.noun');
    }
  },
  {
    value: 'delivery_target',
    get label() {
      return t('channels.publicationTargets');
    },
    get noun() {
      return t('channels.nounDeliveryTarget');
    }
  },
  {
    value: 'catalog',
    get label() {
      return t('common.catalogs');
    },
    get noun() {
      return t('audit.nounCatalog');
    }
  },
  {
    value: 'category_tree',
    get label() {
      return t('common.categoryTrees');
    },
    get noun() {
      return t('audit.nounCategoryTree');
    }
  },
  {
    value: 'category',
    get label() {
      return t('common.categories');
    },
    get noun() {
      return t('audit.nounCategory');
    }
  },
  {
    value: 'category_mapping',
    get label() {
      return t('audit.categoryMappings');
    },
    get noun() {
      return t('audit.nounCategoryMapping');
    }
  },
  {
    value: 'rule',
    get label() {
      return t('attributes.rules');
    },
    get noun() {
      return t('audit.nounRule');
    }
  },
  {
    value: 'security',
    get label() {
      return t('audit.securityEvents');
    },
    get noun() {
      return t('audit.nounSecurityEvent');
    }
  }
];

const SECURITY_LABELS: Record<NonNullable<AuditEntry['security_type']>, () => string> = {
  login_succeeded: () => t('audit.securityLoginSucceeded'),
  login_failed: () => t('audit.securityLoginFailed'),
  login_locked: () => t('audit.securityLoginLocked'),
  refresh_token_reused: () => t('audit.securityRefreshTokenReused'),
  user_created: () => t('audit.securityUserCreated'),
  user_updated: () => t('audit.securityUserUpdated'),
  user_deactivated: () => t('audit.securityUserDeactivated'),
  password_changed: () => t('audit.securityPasswordChanged'),
  api_token_created: () => t('audit.securityTokenCreated'),
  api_token_revoked: () => t('audit.securityTokenRevoked'),
  api_token_rejected: () => t('audit.securityTokenRejected'),
  api_token_new_location: () => t('audit.securityTokenNewLocation'),
  webhook_created: () => t('audit.securityWebhookCreated'),
  webhook_deleted: () => t('audit.securityWebhookDeleted'),
  webhook_secret_rotated: () => t('audit.securityWebhookSecretRotated'),
  invite_created: () => t('audit.securityInviteCreated'),
  invite_revoked: () => t('audit.securityInviteRevoked'),
  invite_accepted: () => t('audit.securityInviteAccepted'),
  invite_declined: () => t('audit.securityInviteDeclined'),
  password_reset_requested: () => t('audit.securityResetRequested'),
  password_reset_completed: () => t('audit.securityResetCompleted'),
  identity_linked: () => t('audit.securityIdentityLinked')
};

const ACTIONS: { value: NonNullable<AuditEntry['action']>; label: string }[] = [
  {
    value: 'create',
    get label() {
      return t('audit.created');
    }
  },
  {
    value: 'update',
    get label() {
      return t('common.updated');
    }
  },
  {
    value: 'delete',
    get label() {
      return t('audit.deleted');
    }
  },
  {
    value: 'move',
    get label() {
      return t('audit.moved');
    }
  },
  {
    value: 'migrate',
    get label() {
      return t('audit.migrated');
    }
  },
  {
    value: 'merge',
    get label() {
      return t('audit.merged');
    }
  }
];

/** The kind of a target as a noun in a sentence, like `attribute group`. */
const kindNoun = (kind: string) => KINDS.find(item => item.value === kind)?.noun ?? kind;
const actionLabel = (action: string) =>
  ACTIONS.find(item => item.value === action)?.label ?? action;

/** What happened to what, or what the security event was and whom it is about. */
const whatOf = (entry: AuditEntry) =>
  entry.security_type !== null
    ? { verb: SECURITY_LABELS[entry.security_type](), target: entry.target_label }
    : {
        verb: `${actionLabel(entry.action ?? '')} ${kindNoun(entry.target_kind)}`,
        target: entry.target_label ?? entry.target_id
      };

/** The part of the workspace a kind of target belongs to, and whether it is worth singling out. */
const areaOf = (kind: AuditEntry['target_kind']) =>
  kind === 'security'
    ? { label: t('audit.security'), tone: 'info' }
    : kind === 'member' || kind === 'role' || kind === 'change_policy'
      ? { label: t('common.permissions'), tone: 'info' }
      : kind === 'entity' || kind === 'value'
        ? { label: t('common.products'), tone: 'muted' }
        : { label: t('audit.dataModel'), tone: 'muted' };

const ACTOR_KINDS: Record<ActorKind, string> = {
  get person() {
    return t('audit.actorPerson');
  },
  get token() {
    return t('audit.actorToken');
  },
  get system() {
    return t('audit.actorSystem');
  }
};

const summaryOf = (entry: AuditEntry) => {
  const { verb, target } = whatOf(entry);
  return `${verb} ${target ?? ''}`;
};

const Changes = ({ entry }: { entry: AuditEntry }) => {
  const workspace = useWorkspaceId();
  const fields = changedFields(entry.old_value, entry.new_value);
  // What a value is shown as depends on its attribute; other targets are shown as they are
  const isValue = entry.target_kind === 'value';
  const attributes = useQuery({ ...attributesQuery(workspace), enabled: isValue });
  const attribute = isValue
    ? attributes.data?.find(item => item.id === entry.target_id)
    : undefined;
  const held = fields.filter(({ field }) => field === 'value');
  const ids = held.map(({ before, after }) => [
    referencedIds(before, attribute),
    referencedIds(after, attribute)
  ]);
  const resolve = useRecordNames(workspace, {
    entity: ids.flat().flatMap(found => found.entity),
    asset: ids.flat().flatMap(found => found.asset)
  });
  const show = (field: string, value: unknown) =>
    isValue && field === 'value'
      ? formatStoredValue(value, attribute, resolve)
      : formatValue(value);
  if (fields.length === 0) return <p className={styles.muted}>{t('audit.noFieldChanged')}</p>;
  return (
    <ul className={styles.changes}>
      {fields.map(({ field, before, after }) => (
        <li key={field} className={styles.change}>
          <span className={styles.field}>{field}</span>
          <span className={styles.diff}>
            {before !== undefined && <del className={styles.old}>{show(field, before)}</del>}
            {before !== undefined && after !== undefined && <span aria-hidden="true">→</span>}
            {after !== undefined && <ins className={styles.new}>{show(field, after)}</ins>}
          </span>
        </li>
      ))}
    </ul>
  );
};

const Details = ({ entry, who }: { entry: AuditEntry; who: string }) => {
  const created = new Date(entry.created_at);
  const facts: [string, string, boolean][] = [
    [t('audit.target'), entry.target_label ?? entry.target_id, false],
    [t('audit.targetId'), entry.target_id, true],
    ...(entry.entity_id !== null && entry.entity_id !== entry.target_id
      ? [[t('audit.record'), entry.entity_id, true] as [string, string, boolean]]
      : []),
    ...(entry.schema_version !== null
      ? [[t('audit.version'), String(entry.schema_version), false] as [string, string, boolean]]
      : []),
    ...(entry.client_ip !== null
      ? [[t('audit.ipAddress'), entry.client_ip, true] as [string, string, boolean]]
      : []),
    [t('common.source'), entry.source, true],
    [
      t('audit.event'),
      entry.sequence === null ? entry.id : `#${entry.sequence}.${entry.ordinal}`,
      true
    ]
  ];
  return (
    <>
      <div className={styles.summary}>
        <span className={styles.summaryTitle}>{summaryOf(entry)}</span>
        <span className={styles.muted}>
          {format().dateTime(created)} · {who}
        </span>
        {entry.message && <span>{entry.message}</span>}
      </div>
      {entry.security_type === null && (
        <div className={styles.block}>
          <span className={styles.label}>{t('common.change')}</span>
          <div className={styles.diffCard}>
            <Changes entry={entry} />
          </div>
        </div>
      )}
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
  const [exportOpen, setExportOpen] = useState(false);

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
          <PageHeader eyebrow={t('common.settings')} title={t('common.auditLog')} />
        </div>
        <p className={`${styles.muted} ${styles.inset}`}>{t('audit.youDoNotHaveAccess')}</p>
      </div>
    );
  }

  const nameOf = (entry: AuditEntry) => {
    const { actor } = entry;
    if (actor === null) return t('common.system');
    const known =
      members.data?.find(member => member.user_id === actor)?.display_name ??
      (actor === user.data?.id ? user.data.display_name : undefined);
    // A security event names whom it is about, who may not be a member any more
    return known ?? (actor === entry.target_id ? (entry.target_label ?? actor) : actor);
  };

  const total = log.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * AUDIT_PAGE_SIZE + 1;
  const last = Math.min(page * AUDIT_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const filtered = Object.keys(search).some(key => key !== 'page' && key !== 'export');
  const retention = log.data?.retention_days;
  const setFilter = (changes: Partial<AuditSearch>) =>
    onSearchChange({ ...search, ...changes, page: undefined });

  const items = log.data?.items ?? [];
  const selected = items.find(entry => entry.id === selectedKey) ?? items[0];

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <PageHeader
          eyebrow={t('common.settings')}
          title={t('common.auditLog')}
          subtitle={
            log.data
              ? [
                  t('audit.changesToTheDataModel', { total }),
                  retention ? t('audit.keptFor', { days: retention }) : null
                ]
                  .filter(part => part !== null)
                  .join(' · ')
              : t('audit.changesToTheDataModel2')
          }
        />
        <Button
          variant="ghost"
          tone="neutral"
          size="sm"
          aria-expanded={exportOpen || search.export !== undefined}
          onClick={() => {
            if (search.export !== undefined) onSearchChange({ ...search, export: undefined });
            setExportOpen(!(exportOpen || search.export !== undefined));
          }}
        >
          {t('audit.export')}
        </Button>
      </div>
      {(exportOpen || search.export !== undefined) && (
        <AuditExportPanel
          workspace={workspace}
          search={search}
          runId={search.export}
          onStarted={runId => onSearchChange({ ...search, export: runId })}
        />
      )}
      <div className={styles.filters}>
        <Input
          className={styles.search}
          type="search"
          aria-label={t('audit.searchTheAuditLog')}
          placeholder={t('audit.searchByNameOrId')}
          value={typed}
          onChange={event => setTyped(event.target.value)}
        />
        <Select
          items={[{ value: ALL, label: t('audit.anyKind') }, ...KINDS]}
          value={search.kind ?? ALL}
          onValueChange={value =>
            setFilter({
              kind: value === ALL ? undefined : (value as AuditEntry['target_kind'])
            })
          }
        >
          <SelectTrigger aria-label={t('common.kind')} size="sm" />
          <SelectContent>
            <SelectItem value={ALL}>{t('audit.anyKind')}</SelectItem>
            {KINDS.map(item => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={[{ value: ALL, label: t('audit.anyAction') }, ...ACTIONS]}
          value={search.action ?? ALL}
          onValueChange={value =>
            setFilter({
              action: value === ALL ? undefined : (value as NonNullable<AuditEntry['action']>)
            })
          }
        >
          <SelectTrigger aria-label={t('common.action')} size="sm" />
          <SelectContent>
            <SelectItem value={ALL}>{t('audit.anyAction')}</SelectItem>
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
              { value: ALL, label: t('audit.anyone') },
              ...members.data.map(member => ({
                value: member.user_id,
                label: member.display_name
              }))
            ]}
            value={search.actor ?? ALL}
            onValueChange={value => setFilter({ actor: value === ALL ? undefined : String(value) })}
          >
            <SelectTrigger aria-label={t('audit.changedBy')} size="sm" />
            <SelectContent>
              <SelectItem value={ALL}>{t('audit.anyone')}</SelectItem>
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
          aria-label={t('audit.fromDate')}
          value={search.from ?? ''}
          onChange={event => setFilter({ from: event.target.value || undefined })}
        />
        <Input
          className={styles.date}
          type="date"
          aria-label={t('audit.toDate')}
          value={search.to ?? ''}
          onChange={event => setFilter({ to: event.target.value || undefined })}
        />
        {filtered && (
          <Button variant="ghost" tone="neutral" size="sm" onClick={() => onSearchChange({})}>
            {t('common.clearFilters')}
          </Button>
        )}
      </div>
      <div className={styles.body}>
        <section aria-label={t('common.events')} className={styles.list}>
          {log.error && <p role="alert">{errorMessage(log.error)}</p>}
          {log.data && (
            <>
              <div className={styles.card}>
                <div className={styles.grid}>
                  <div className={`${styles.row} ${styles.head}`} aria-hidden="true">
                    <span>{t('common.when')}</span>
                    <span>{t('audit.who')}</span>
                    <span>{t('common.what')}</span>
                    <span>{t('audit.area')}</span>
                  </div>
                  {groupByDay(items, new Date()).map(group => (
                    <div key={group.day}>
                      <div className={styles.day}>{group.day}</div>
                      {group.entries.map(entry => {
                        const kind = actorKind(entry);
                        const area = areaOf(entry.target_kind);
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            className={`${styles.row} ${styles.event}`}
                            aria-pressed={entry === selected}
                            onClick={() => setSelectedKey(entry.id)}
                          >
                            <span className={styles.time}>{timeLabel(entry.created_at)}</span>
                            <span className={styles.who}>
                              <span className={styles.pill} data-kind={kind}>
                                {ACTOR_KINDS[kind]}
                              </span>
                              <span className={styles.name}>{nameOf(entry)}</span>
                            </span>
                            <span className={styles.what}>
                              {whatOf(entry).verb} <strong>{whatOf(entry).target}</strong>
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
                        ? t('audit.noChangesMatchTheseFilters')
                        : t('audit.nothingHasBeenChangedYet')}
                    </p>
                  )}
                </div>
              </div>
              <div className={styles.pager}>
                <span className={styles.muted}>{t('common.of', { first, last, total })}</span>
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => goTo(page - 1)}
                >
                  {t('common.previous')}
                </Button>
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  disabled={last >= total}
                  onClick={() => goTo(page + 1)}
                >
                  {t('common.next')}
                </Button>
              </div>
            </>
          )}
        </section>
        {selected && (
          <aside aria-label={t('audit.eventDetails')} className={styles.details}>
            <span className={styles.eyebrow}>{t('audit.event')}</span>
            <Details entry={selected} who={nameOf(selected)} />
          </aside>
        )}
      </div>
    </div>
  );
};
