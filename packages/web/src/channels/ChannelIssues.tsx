import type { Channel } from '@hyllahq/api-types/channelsContract';
import type {
  ChannelIssue,
  ChannelIssueGroup,
  ReadinessIssue,
  ReadinessIssueCode
} from '@hyllahq/api-types/readinessContract';
import { Button } from '@hyllahq/components/Button';
import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { Tab, Tabs, TabsList } from '@hyllahq/components/Tabs';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { ReadinessFixes } from '../catalog/ReadinessFixes';
import { IssueDetail } from '../catalog/IssueDetail';
import { type IssueNames, issueTitle } from '../catalog/readinessIssueText';
import { useDismissRejection } from '../catalog/readinessQueries';
import { useRequirementOwners } from '../entities/channelRequirements';
import { format, t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelIssuesExport } from './ChannelIssuesExport';
import {
  channelIssueGroupsQuery,
  type ChannelIssuesSearch,
  channelIssuesQuery
} from './channelIssueQueries';
import styles from './ChannelOverview.module.css';
import { PAGE, Pagination } from './Pagination';

const ALL = '';

const kindLabel = (code: ReadinessIssueCode) => t(`channels.issueKind_${code}`);

const issueKey = ({ product, issue }: ChannelIssue) =>
  JSON.stringify([product.id, { ...issue, entity_ids: issue.entity_ids[0] }]);

/** The records that have the issue, when it is not the product itself. */
const recordsText = ({ product, issue, records }: ChannelIssue) => {
  if (issue.entity_ids.length === 1 && issue.entity_ids[0] === product.id) return null;
  const names = records.map(({ id, identifier, title }) => identifier ?? title ?? id).join(', ');
  const more = issue.entity_ids.length - records.length;
  return more > 0 ? t('readiness.moreVariants', { names, count: more }) : names;
};

/** What is wrong, after a mark for how bad that is. */
const Severity = ({
  severity,
  children
}: {
  severity: ReadinessIssue['severity'];
  children: ReactNode;
}) => (
  <span className={styles.issue} data-severity={severity}>
    <span className={styles.visuallyHidden}>
      {severity === 'blocking' ? t('channels.issueError') : t('channels.issueWarning')}
    </span>
    {children}
  </span>
);

/** What holds back the records of a channel or warns about them, and where each is fixed. */
export const ChannelIssues = ({
  channel,
  search,
  onSearchChange,
  onChannelSetup
}: {
  channel: Channel;
  search: ChannelIssuesSearch;
  onSearchChange: (search: ChannelIssuesSearch) => void;
  onChannelSetup: () => void;
}) => {
  const workspace = useWorkspaceId();
  const byRecord = search.view === 'records';
  // The counts come with the records, whichever are shown
  const report = useQuery(
    channelIssuesQuery(workspace, channel.code, byRecord ? search : { ...search, page: undefined })
  );
  const groups = useQuery({
    ...channelIssueGroupsQuery(workspace, channel.code, search),
    enabled: !byRecord
  });
  const attributes = useQuery(attributesQuery(workspace));
  const roles = useQuery(assetRolesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const dismiss = useDismissRejection(workspace);
  const { owners } = useRequirementOwners(channel.code);
  const attributeLabel = (id: string | null) =>
    attributes.data?.find(attribute => attribute.id === id)?.label ?? id ?? '';
  const localeLabel = (code: string) =>
    locales.data?.find(locale => locale.code === code)?.label ?? code;
  const namesFor = ({ asset_name }: ChannelIssue): IssueNames => ({
    attribute: attributeLabel,
    role: code => roles.data?.find(role => role.code === code)?.label ?? code ?? '',
    asset: () => asset_name ?? undefined
  });
  const localeText = ({ locale }: Pick<ReadinessIssue, 'locale'>) =>
    locale === null ? t('readiness.allLocales') : localeLabel(locale);

  /** Asks for something else, from the first page on. */
  const ask = (change: ChannelIssuesSearch) =>
    onSearchChange({ ...search, page: undefined, ...change });
  const { data } = report;
  const listed = byRecord ? data?.total : groups.data?.total;
  /** What the channel calls the attribute, or else its name here */
  const fieldOf = (id: string | null) =>
    channel.attribute_mappings.find(mapping => mapping.attribute_id === id)?.target_field ??
    attributeLabel(id);
  const groupTitle = ({ issue, rejected_field }: ChannelIssueGroup) => {
    if (issue.code === 'rejected') {
      return rejected_field === null
        ? t('readiness.rejected')
        : t('readiness.rejectedField', { field: rejected_field });
    }
    return issueTitle(
      { ...issue, entity_ids: [], rejection: null, asset_link_id: null, asset_expires: null },
      {
        attribute: attributeLabel,
        role: code => roles.data?.find(role => role.code === code)?.label ?? code ?? '',
        asset: () => undefined
      }
    );
  };
  const filtered = search.severity ?? search.issue ?? search.locale ?? search.attribute;
  const failure = report.error ?? groups.error ?? dismiss.error ?? attributes.error ?? roles.error;

  // What is asked for stays among the choices when there is none of it left
  const codes = data?.counts.codes ?? [];
  const kinds = [
    { value: ALL, label: t('channels.issuesAllKinds') },
    ...codes.map(({ code, count }) => ({
      value: code as string,
      label: t('channels.issueKindCount', { kind: kindLabel(code), count })
    })),
    ...(search.issue && !codes.some(({ code }) => code === search.issue)
      ? [{ value: search.issue as string, label: kindLabel(search.issue) }]
      : [])
  ];
  const languages = [
    { value: ALL, label: t('channels.issuesAllLanguages') },
    ...[...new Set([...channel.locale_codes, ...(search.locale ? [search.locale] : [])])].map(
      code => ({ value: code, label: localeLabel(code) })
    )
  ];
  const choice = (
    label: string,
    items: { value: string; label: string }[],
    value: string | undefined,
    onChoose: (value: string) => void
  ) => (
    <Select
      items={items}
      value={value ?? ALL}
      onValueChange={chosen => onChoose(String(chosen ?? ALL))}
    >
      <SelectTrigger aria-label={label} size="sm" />
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const tab = (value: 'all' | 'blocking' | 'warning', label: string, count: number | undefined) => (
    <Tab value={value}>
      {label}
      {count !== undefined && ` (${format().number(count)})`}
    </Tab>
  );

  return (
    <section aria-labelledby="channel-issues" className={styles.panel}>
      <div className={styles.issueTools}>
        <h2 id="channel-issues">{t('channels.issues')}</h2>
        <div className={styles.issueFilters}>
          <Tabs
            value={search.severity ?? 'all'}
            onValueChange={value =>
              ask({ severity: value === 'blocking' || value === 'warning' ? value : undefined })
            }
          >
            <TabsList aria-label={t('channels.issuesSeverity')}>
              {tab('all', t('common.all'), data && data.counts.blocking + data.counts.warning)}
              {tab('blocking', t('channels.issuesErrors'), data?.counts.blocking)}
              {tab('warning', t('channels.issuesWarnings'), data?.counts.warning)}
            </TabsList>
          </Tabs>
          <SegmentedControl
            label={t('channels.issuesView')}
            options={[
              { value: 'issues', label: t('channels.issuesByIssue') },
              { value: 'records', label: t('channels.issuesByRecord') }
            ]}
            value={byRecord ? 'records' : 'issues'}
            onValueChange={view => ask({ view: view === 'records' ? view : undefined })}
          />
          {choice(t('channels.issuesKind'), kinds, search.issue, value =>
            ask({ issue: codes.find(({ code }) => code === value)?.code })
          )}
          {languages.length > 2 &&
            choice(t('common.locale'), languages, search.locale, value =>
              ask({ locale: value === ALL ? undefined : value })
            )}
          <ChannelIssuesExport
            channel={channel.code}
            search={search}
            lines={data?.lines ?? 0}
            onStarted={run => onSearchChange({ ...search, export: run })}
          />
        </div>
      </div>
      {search.attribute !== undefined && (
        <Note
          action={
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              onClick={() => ask({ attribute: undefined })}
            >
              {t('channels.issuesAllFields')}
            </Button>
          }
        >
          {t('channels.issuesOnlyField', { field: attributeLabel(search.attribute) })}
        </Note>
      )}
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <p role="status" className={`${styles.note} ${styles.pending}`}>
        {data && data.pending > 0 && t('channels.issuesPending', { count: data.pending })}
      </p>
      {data?.total === 0 && data.pending === 0 && (
        <p className={styles.note}>
          {filtered ? t('channels.issuesNoneFiltered') : t('channels.issuesNone')}
        </p>
      )}
      {!byRecord && groups.data && groups.data.items.length > 0 && (
        <div className={styles.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('channels.issue')}</TableHead>
                <TableHead>{t('channels.issueField')}</TableHead>
                <TableHead>{t('channels.language')}</TableHead>
                <TableHead align="end">{t('common.records')}</TableHead>
                <TableHead>
                  <span className={styles.visuallyHidden}>{t('channels.issueFix')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.data.items.map(group => {
                const { issue, records } = group;
                const title = groupTitle(group);
                return (
                  <TableRow key={JSON.stringify([issue, group.rejected_field])}>
                    <TableCell>
                      <Severity severity={issue.severity}>{title}</Severity>
                      {issue.code === 'rejected' && issue.message !== null && (
                        <div className={styles.note}>{issue.message}</div>
                      )}
                    </TableCell>
                    <TableCell>{group.rejected_field ?? fieldOf(issue.attribute_id)}</TableCell>
                    <TableCell>{localeText(issue)}</TableCell>
                    <TableCell align="end">{format().number(records)}</TableCell>
                    <TableCell align="end">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t('channels.issueShowRecordsOf', { issue: title })}
                        onClick={() =>
                          ask({
                            view: 'records',
                            severity: issue.severity,
                            issue: issue.code,
                            ...(issue.locale !== null && { locale: issue.locale }),
                            ...(issue.attribute_id !== null && { attribute: issue.attribute_id })
                          })
                        }
                      >
                        {t('channels.issueShowRecords')}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {byRecord && data && data.items.length > 0 && (
        <div className={styles.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.record')}</TableHead>
                <TableHead>{t('channels.issue')}</TableHead>
                <TableHead>{t('channels.issueField')}</TableHead>
                <TableHead>{t('channels.language')}</TableHead>
                <TableHead>{t('channels.issueFix')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map(item => {
                const { issue, product } = item;
                const records = recordsText(item);
                return (
                  <TableRow key={issueKey(item)}>
                    <TableCell>
                      <Link
                        to="/$workspace/catalog/$entityTypeId/$entityId"
                        params={{
                          workspace,
                          entityTypeId: product.entity_type_id,
                          entityId: product.id
                        }}
                        search={{ tab: 'readiness' }}
                        className={styles.link}
                      >
                        {product.title ?? product.identifier ?? product.id}
                      </Link>
                      {product.title !== null && product.identifier !== null && (
                        <div className={styles.note}>{product.identifier}</div>
                      )}
                      {records !== null && <div className={styles.note}>{records}</div>}
                    </TableCell>
                    <TableCell>
                      <Severity severity={issue.severity}>
                        {issueTitle(issue, namesFor(item))}
                      </Severity>
                      <div className={styles.note}>
                        <IssueDetail
                          issue={issue}
                          channelLabel={channel.label}
                          owners={owners}
                          entityTypeId={product.entity_type_id}
                          familyId={product.family_id}
                          className={styles.link}
                        />
                      </div>
                    </TableCell>
                    <TableCell>{fieldOf(issue.attribute_id)}</TableCell>
                    <TableCell>{localeText(issue)}</TableCell>
                    <TableCell>
                      <ReadinessFixes
                        issue={issue}
                        channel={channel.code}
                        shownId={product.id}
                        entityTypeId={product.entity_type_id}
                        canEdit={item.can_edit}
                        dismissing={dismiss.isPending}
                        onDismiss={rejectionId =>
                          dismiss.mutate({ entityId: product.id, rejectionId })
                        }
                        onChannelSetup={onChannelSetup}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {listed !== undefined && listed > PAGE && (
        <Pagination
          offset={((search.page ?? 1) - 1) * PAGE}
          total={listed}
          onChange={offset => onSearchChange({ ...search, page: offset / PAGE + 1 })}
        />
      )}
    </section>
  );
};
