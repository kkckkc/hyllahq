import { assetIssueTitle } from '../catalog/assetIssueTitle';
import { isFeedFormat } from '@hyllahq/api-types/deliveriesContract';
import type {
  Publication,
  PublicationIssue,
  PublicationOptions,
  PublicationTarget,
  Release
} from '@hyllahq/api-types/releasesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { useCan, useCurrentWorkspace } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { reasonLabel } from './DeliveryRejections';
import { releaseProblem } from './deliveryFollows';
import { deliveriesQuery, useDeliveryMutations } from './deliveryQueries';
import { PAGE, Pagination } from './Pagination';
import { useCriteria } from '../criteria/useCriteria';
import { ReleaseCriteriaPanel, releaseCriteriaQuery } from './ReleaseCriteria';
import { publicationError } from './releaseText';

export const publicationStatus = (state: Publication['state']) =>
  t(`channels.publication_${state}`);

const localTime = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Which delivery targets of the channel a release is sent to. */
export const PublicationTargetsField = ({
  channel,
  locale,
  selected,
  changesOnly = false,
  onChange
}: {
  channel: string;
  locale: string;
  selected: readonly string[];
  /** Whether only what changed is sent, which not every target can take */
  changesOnly?: boolean;
  onChange: (targets: string[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const targets = useQuery({ ...deliveriesQuery(workspace, channel), enabled: channel !== '' });
  const choices = targets.data?.filter(target => target.enabled && target.locale === locale) ?? [];
  return (
    <>
      {targets.error && <p role="alert">{errorMessage(targets.error)}</p>}
      <Field>
        <FieldLabel>{t('channels.publicationTargets')}</FieldLabel>
        <div className={styles.targets}>
          {targets.data && choices.length === 0 && (
            <p className={styles.noTargets}>{t('channels.publicationNoTargets')}</p>
          )}
          {choices.map(target => {
            const problem = releaseProblem(target);
            const checked = selected.includes(target.id);
            return (
              // A field of its own, or the label of the group would name the checkbox
              <Field key={target.id}>
                <Checkbox
                  checked={checked}
                  // One chosen before it followed live data can still be left out
                  disabled={problem !== null && !checked}
                  onCheckedChange={next => {
                    onChange(
                      next ? [...selected, target.id] : selected.filter(id => id !== target.id)
                    );
                  }}
                >
                  {target.name}
                </Checkbox>
                {problem !== null && <FieldDescription>{problem}</FieldDescription>}
                {problem === null && changesOnly && isFeedFormat(target.format) && (
                  <FieldDescription>{t('channels.publicationAlwaysComplete')}</FieldDescription>
                )}
              </Field>
            );
          })}
        </div>
      </Field>
    </>
  );
};

export const PublicationOptionsFields = ({
  channel,
  locale,
  options,
  onChange
}: {
  channel: string;
  locale: string;
  options: PublicationOptions;
  onChange: (options: PublicationOptions) => void;
}) => {
  const sends = options.action === 'send';
  return (
    <>
      <Field>
        <FieldLabel>{t('channels.publicationAction')}</FieldLabel>
        <ChoiceSelect
          label={t('channels.publicationAction')}
          value={options.action}
          items={[
            { value: 'send', label: t('channels.publicationAction_send') },
            { value: 'remove', label: t('channels.publicationAction_remove') }
          ]}
          onChange={value =>
            onChange(
              value === 'send'
                ? { ...options, action: 'send' }
                : {
                    ...options,
                    action: 'remove',
                    // Products are taken off whatever reviews they wait for
                    timing:
                      options.timing.mode === 'after_reviews' ? { mode: 'now' } : options.timing
                  }
            )
          }
        />
      </Field>
      {sends && (
        <>
          <Field>
            <FieldLabel>{t('channels.publicationSend')}</FieldLabel>
            <ChoiceSelect
              label={t('channels.publicationSend')}
              value={options.send}
              items={[
                { value: 'everything', label: t('channels.publicationSend_everything') },
                { value: 'changes', label: t('channels.publicationSend_changes') }
              ]}
              onChange={value =>
                onChange({ ...options, send: value === 'changes' ? 'changes' : 'everything' })
              }
            />
          </Field>
          <Field>
            <Checkbox
              checked={options.first_release === 'everything'}
              onCheckedChange={fill =>
                onChange({ ...options, first_release: fill ? 'everything' : 'selection' })
              }
            >
              {t('channels.publicationFill')}
            </Checkbox>
            <FieldDescription>{t('channels.publicationFillText')}</FieldDescription>
          </Field>
        </>
      )}
      <Field>
        <FieldLabel>{t('channels.publicationTiming')}</FieldLabel>
        <ChoiceSelect
          label={t('channels.publicationTiming')}
          value={options.timing.mode}
          items={[
            { value: 'now', label: t('channels.publicationNow') },
            { value: 'scheduled', label: t('channels.publicationAt') },
            ...(sends
              ? [{ value: 'after_reviews', label: t('channels.publicationAfterReviews') }]
              : [])
          ]}
          onChange={mode => {
            const timing =
              mode === 'scheduled'
                ? ({ mode, at: '' } as const)
                : mode === 'after_reviews'
                  ? ({ mode } as const)
                  : ({ mode: 'now' } as const);
            onChange({ ...options, timing });
          }}
        />
      </Field>
      {options.timing.mode === 'scheduled' && (
        <Field>
          <FieldLabel>{t('channels.publicationLocalTime')}</FieldLabel>
          <Input
            type="datetime-local"
            required
            value={options.timing.at === '' ? '' : localTime(options.timing.at)}
            onChange={event =>
              onChange({
                ...options,
                timing: {
                  mode: 'scheduled',
                  at: event.target.value === '' ? '' : new Date(event.target.value).toISOString()
                }
              })
            }
          />
        </Field>
      )}
      <PublicationTargetsField
        channel={channel}
        locale={locale}
        selected={options.targets}
        changesOnly={sends && options.send === 'changes'}
        onChange={targets => onChange({ ...options, targets })}
      />
    </>
  );
};

const issueReason = ({ reason }: PublicationIssue) => {
  switch (reason.kind) {
    case 'excluded':
      return t('channels.publicationExcluded');
    case 'ineligible':
      return t('channels.publicationIneligible');
    case 'validation':
      return `${reason.rejection.field} · ${reasonLabel(reason.rejection.reason)}`;
    case 'readiness': {
      const issue = reason.issue;
      const attribute = issue.attribute_id ?? t('common.record');
      switch (issue.code) {
        case 'required':
          return t('readiness.required', { attribute });
        case 'fallback':
          return t('readiness.fallback', { attribute, locale: issue.locale ?? '' });
        case 'invalid':
          return issue.message ?? t('readiness.invalid', { attribute });
        case 'rule_warning':
          return issue.message ?? t('readiness.ruleWarning', { attribute });
        case 'check':
          return issue.message ?? issue.rule_name ?? '';
        case 'asset_rule':
          return issue.message ?? t('readiness.assetRule');
        case 'alt_text':
          return t('readiness.altText', { locale: issue.locale ?? '' });
        case 'asset':
          return assetIssueTitle(issue, issue.asset_role ?? '');
        case 'rejected':
          return issue.message ?? t('readiness.rejected');
        case 'category':
          return t('readiness.category');
        case 'archived_component':
          return t('readiness.archivedComponent', {
            title: issue.component_title ?? t('readiness.archivedComponentUntitled')
          });
      }
    }
  }
};

const PublicationComparison = ({
  channel,
  id,
  revision
}: {
  channel: string;
  id: string;
  revision: number;
}) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const comparison = useQuery({
    queryKey: ['release-comparison', workspace, channel, id, revision, offset],
    queryFn: () => api.releases.compare({ workspace, channel, id, offset, limit: PAGE })
  });
  return (
    <>
      <h3>{t('channels.publicationComparison')}</h3>
      {comparison.error && <p role="alert">{errorMessage(comparison.error)}</p>}
      {comparison.data?.previous_release_id === null && <p>{t('channels.publicationFirst')}</p>}
      {comparison.data?.rows.map(row => (
        <details key={row.entity_id}>
          <summary>
            {row.entity_id} · {t(`channels.publicationDiff_${row.kind}`)}
          </summary>
          {row.before && (
            <>
              <p>{t('channels.publicationPreviousValues')}</p>
              <pre>{JSON.stringify(row.before, null, 2)}</pre>
            </>
          )}
          {row.after && (
            <>
              <p>{t('channels.publicationCurrentValues')}</p>
              <pre>{JSON.stringify(row.after, null, 2)}</pre>
            </>
          )}
        </details>
      ))}
      <Pagination offset={offset} total={comparison.data?.total ?? 0} onChange={setOffset} />
    </>
  );
};

/** A count of the plan; nothing for plans from before it was counted. */
const count = (value: number | null) => (value === null ? '–' : format().number(value));

/** What a target that holds nothing yet is about to be sent. */
const FirstReleaseNote = ({
  target,
  options
}: {
  target: PublicationTarget;
  options: PublicationOptions;
}) => (
  <p>
    {t(
      options.first_release === 'everything'
        ? 'channels.publicationFirstEverything'
        : 'channels.publicationFirstSelection',
      { target: target.name }
    )}
  </p>
);

export const PublicationPanel = ({
  release
}: {
  release: Release & { publication: Publication };
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const plan = release.publication;
  const [offset, setOffset] = useState(0);
  const [options, setOptions] = useState(plan.options);
  const [showComparison, setShowComparison] = useState(false);
  const currentUser = useQuery(currentUserQuery);
  const currentWorkspace = useCurrentWorkspace();
  const canEdit = useCan('schema.edit');
  const mayApprove = useCan('data.approve');
  const ownsRelease = currentUser.data?.id === release.created_by;
  const canApprove =
    mayApprove &&
    !ownsRelease &&
    plan.approval_role !== null &&
    currentWorkspace?.roles.includes(plan.approval_role);
  const editable =
    canEdit &&
    ownsRelease &&
    release.captured_at === null &&
    ['checked', 'blocked', 'failed', 'waiting_reviews'].includes(plan.state);
  const made = useQuery({ ...releaseCriteriaQuery(workspace, release), enabled: editable });
  const criteria = useCriteria({
    of: release.id,
    filter: made.data?.kind === 'search' ? made.data.record_filter : null,
    own: { channel: release.channel, locale: release.locale }
  });
  const edited = criteria.draft !== null;
  const ready = plan.targets.some(target => target.records > 0);
  const args = { workspace, channel: release.channel, id: release.id };
  const report = useQuery({
    queryKey: ['publication-issues', args, plan.revision, offset],
    queryFn: () => api.releases.issues({ ...args, offset, limit: PAGE })
  });
  const action = useMutation({
    mutationFn: (command: 'check' | 'confirm' | 'approve' | 'cancel') => {
      const input = { ...args, revision: plan.revision };
      return command === 'check'
        ? api.releases.check({
            ...input,
            options,
            ...(edited
              ? {
                  selection: {
                    entity_type_id: plan.entity_type_id,
                    record_filter: criteria.filter
                  }
                }
              : {})
          })
        : api.releases[command](input);
    },
    onSuccess: () => {
      setOffset(0);
      criteria.undo?.();
      return client.invalidateQueries({ queryKey: ['releases', workspace, release.channel] });
    }
  });
  const { download } = useDeliveryMutations(workspace, release.channel);
  const changed = edited || JSON.stringify(options) !== JSON.stringify(plan.options);
  const failure = action.error ?? report.error ?? download.error;
  return (
    <>
      <h3>
        {release.rollback ? t('channels.rollbackName', { name: release.name }) : release.name}
      </h3>
      <p role="status">{publicationStatus(plan.state)}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {plan.error && <p role="alert">{publicationError(plan.error)}</p>}
      {plan.options.timing.mode === 'scheduled' && (
        <p>
          {t('channels.publicationPlannedFor', { date: format().dateTime(plan.options.timing.at) })}
        </p>
      )}
      {plan.published_at !== null && (
        <p>{t('channels.publicationSentAt', { date: format().dateTime(plan.published_at) })}</p>
      )}
      {plan.pending_reviews > 0 && (
        <p>{t('channels.publicationReviewCount', { count: plan.pending_reviews })}</p>
      )}
      {plan.approval_role && (
        <p>{t('channels.publicationRole', { role: plan.approval_label ?? plan.approval_role })}</p>
      )}
      {plan.approved_by && plan.approved_at && (
        <p>
          {t('channels.publicationApprovedBy', {
            user: plan.approved_name ?? plan.approved_by,
            date: format().dateTime(plan.approved_at)
          })}
        </p>
      )}
      {!release.rollback && (
        <ReleaseCriteriaPanel release={release} edited={editable ? criteria : undefined} />
      )}
      {plan.options.action === 'remove' && <p>{t('channels.publicationRemoves')}</p>}
      {plan.state === 'checked' &&
        plan.options.action === 'send' &&
        plan.targets
          .filter(target => target.first && target.status === 'pending')
          .map(target => (
            <FirstReleaseNote key={target.id} target={target} options={plan.options} />
          ))}
      {plan.targets.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('channels.publicationTargets')}</TableHead>
              <TableHead>{t('channels.publicationSent')}</TableHead>
              {!release.rollback && (
                <>
                  <TableHead>{t('channels.publicationUnchanged')}</TableHead>
                  <TableHead>{t('channels.publicationRemoved')}</TableHead>
                  <TableHead>{t('channels.publicationHeldAfter')}</TableHead>
                </>
              )}
              <TableHead>{t('common.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plan.targets.map(target => (
              <TableRow key={target.id}>
                <TableCell>
                  {target.name} · {target.format.toUpperCase()}{' '}
                  {target.destination === 'file' ? '' : target.destination}
                  {target.complete && (
                    <span className={styles.muted}> · {t('channels.publicationComplete')}</span>
                  )}
                </TableCell>
                <TableCell>
                  {format().number(plan.options.action === 'remove' ? 0 : target.records)}
                </TableCell>
                {!release.rollback && (
                  <>
                    <TableCell>{count(target.unchanged)}</TableCell>
                    <TableCell>{count(target.removed)}</TableCell>
                    <TableCell>{count(target.held_after)}</TableCell>
                  </>
                )}
                <TableCell>
                  {t(`channels.publicationTarget_${target.status}`)}
                  {target.status === 'succeeded' &&
                    target.run_id &&
                    target.destination === 'file' && (
                      <Button
                        variant="ghost"
                        onClick={() => download.mutate({ id: target.id, run: target.run_id! })}
                      >
                        {t(
                          release.rollback
                            ? 'channels.rollbackDownload'
                            : 'channels.downloadDelivery'
                        )}
                      </Button>
                    )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {report.data && report.data.issues.length > 0 && (
        <>
          <h3>{t('readiness.issues')}</h3>
          <ul>
            {report.data.issues.map(issue => (
              <li key={JSON.stringify(issue)}>
                <Link
                  to="/$workspace/catalog/$entityTypeId/$entityId"
                  params={{
                    workspace,
                    entityTypeId: plan.entity_type_id,
                    entityId: issue.entity_id
                  }}
                >
                  {report.data?.titles[issue.entity_id] ??
                    report.data?.titles[issue.product_id] ??
                    issue.entity_id}
                </Link>
                {' · '}
                {issueReason(issue)}
                {issue.target_id && (
                  <>
                    {' '}
                    {' · '}
                    {plan.targets.find(target => target.id === issue.target_id)?.name}
                  </>
                )}
                {editable && (
                  <label>
                    <input
                      type="checkbox"
                      checked={options.exclusions.includes(issue.product_id)}
                      onChange={event => {
                        const exclusions = event.target.checked
                          ? [...options.exclusions, issue.product_id]
                          : options.exclusions.filter(id => id !== issue.product_id);
                        setOptions({ ...options, exclusions });
                      }}
                    />
                    {t('channels.publicationExclude')}
                  </label>
                )}
              </li>
            ))}
          </ul>
          <Pagination offset={offset} total={report.data.total} onChange={setOffset} />
        </>
      )}
      {editable && (
        <>
          <PublicationOptionsFields
            channel={release.channel}
            locale={release.locale}
            options={options}
            onChange={setOptions}
          />
          <Button
            variant="ghost"
            disabled={
              action.isPending ||
              options.targets.length === 0 ||
              criteria.unfinished ||
              (options.timing.mode === 'scheduled' && options.timing.at === '')
            }
            onClick={() => action.mutate('check')}
          >
            {t('readiness.checkAgain')}
          </Button>
        </>
      )}
      {editable && plan.state === 'checked' && (
        <Button
          disabled={
            action.isPending ||
            changed ||
            plan.error === 'target_changed' ||
            (!ready && plan.options.timing.mode !== 'after_reviews')
          }
          onClick={() => action.mutate('confirm')}
        >
          {t('channels.publicationConfirm')}
        </Button>
      )}
      {canApprove && plan.state === 'waiting_approval' && (
        <Button disabled={action.isPending} onClick={() => action.mutate('approve')}>
          {t('channels.publicationApprove')}
        </Button>
      )}
      {canEdit &&
        !plan.targets.some(target => target.run_id !== null) &&
        plan.state !== 'cancelled' && (
          <Button
            variant="ghost"
            disabled={action.isPending}
            onClick={() => action.mutate('cancel')}
          >
            {t('channels.publicationCancel')}
          </Button>
        )}
      {release.captured_at !== null && !release.rollback && plan.options.action === 'send' && (
        <Button variant="ghost" onClick={() => setShowComparison(!showComparison)}>
          {t('channels.publicationComparison')}
        </Button>
      )}
      {showComparison && (
        <PublicationComparison channel={release.channel} id={release.id} revision={plan.revision} />
      )}
    </>
  );
};
