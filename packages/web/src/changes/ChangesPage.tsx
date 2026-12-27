import { format, t } from '../i18n/i18n';
import {
  CHANGE_REQUEST_DECIDE_MAX,
  type ChangeRequest
} from '@hyllahq/api-types/changeRequestsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { AiClassificationQueue } from '../ai/AiClassificationQueue';
import { AiProposalQueue } from '../ai/AiProposalQueue';
import { AiTagQueue } from '../ai/AiTagQueue';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { currentUserQuery } from '../auth/session';
import { InboxEyebrow } from '../routes/InboxEyebrow';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { BulkDecision, type Selection, withSelected } from './BulkDecision';
import { statusLabels, viewLabels } from './changeFormat';
import {
  CHANGE_PAGE_SIZE,
  CHANGE_VIEWS,
  type ChangesSearch,
  changeRequestsQuery,
  proposingRulesQuery,
  proposingRunsQuery
} from './changeRequestQueries';
import { type Proposer, ProposingRuns } from './ProposingRuns';
import { RecordLink } from './RecordLink';
import { RequestReview } from './RequestReview';
import styles from './ChangesPage.module.css';

const RequestCard = ({
  request,
  canApprove,
  userId,
  selected,
  full,
  onSelect
}: {
  request: ChangeRequest;
  canApprove: boolean;
  userId: string | undefined;
  selected: boolean;
  /** No more can be selected */
  full: boolean;
  /** Left out where requests are not decided together */
  onSelect?: ((on: boolean) => void) | undefined;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <li className={styles.request}>
      <div className={styles.summary}>
        {onSelect && (
          <Checkbox
            aria-label={t('catalog.select', {
              title: `${request.title} · ${request.entity.title}`
            })}
            checked={selected}
            disabled={full && !selected}
            onCheckedChange={on => onSelect(on)}
          />
        )}
        <span className={styles.title}>{request.title}</span>
        <RecordLink entity={request.entity} />
        <span className={styles.status}>
          {statusLabels[request.status]}
          {request.author && ` · ${request.author.name}`}
          {request.rule && ` · ${t('rules.sourceRule', { name: request.rule.name })}`}
          {' · '}
          {format().dateTime(request.updated_at)}
        </span>
        <span className={styles.spacer} />
        <Button
          size="sm"
          variant="ghost"
          tone="neutral"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? t('common.hide') : t('changes.review')}
        </Button>
      </div>
      {open && (
        <RequestReview
          id={request.id}
          canApprove={canApprove}
          isAuthor={userId !== undefined && request.author?.id === userId}
        />
      )}
    </li>
  );
};

/**
 * Proposed changes to values, across all records. They go live only when someone allowed to
 * approve accepts them, with a comment if they like; a rejection always says why.
 */
export const ChangesPage = ({
  search,
  onSearchChange
}: {
  search: ChangesSearch;
  onSearchChange: (search: ChangesSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const canApprove = useCanSomewhere('data.approve');
  const user = useQuery(currentUserQuery).data;
  const view = search.view ?? 'awaiting';
  const isAiView = view === 'suggestions' || view === 'classifications' || view === 'tags';
  const changes = useQuery(changeRequestsQuery(workspace, search));
  const runs = useQuery({ ...proposingRunsQuery(workspace), enabled: canApprove && !isAiView });
  const rules = useQuery({ ...proposingRulesQuery(workspace), enabled: canApprove && !isAiView });
  const narrowed = search.run !== undefined || search.rule !== undefined;
  const proposers: Proposer[] = [
    ...(rules.data ?? []).map(({ code, name, ...rule }) => ({
      ...rule,
      from: { rule: code },
      title: name,
      author: null
    })),
    ...(runs.data ?? []).map(({ job_run_id, ...run }) => ({ ...run, from: { run: job_run_id } }))
  ];
  // On the page of a run or rule only that one, else all of them where the user looks for what waits
  const shownRuns = isAiView
    ? []
    : proposers.filter(({ from }) => {
        if (!narrowed) return view === 'awaiting';
        return 'run' in from ? from.run === search.run : from.rule === search.rule;
      });
  // Only this view is limited to what the user may decide
  const selectable = canApprove && view === 'awaiting';
  const scope = `${workspace}:${view}:${search.run ?? ''}:${search.rule ?? ''}`;
  const [picked, setPicked] = useState<{ scope: string; selection: Selection }>({
    scope,
    selection: new Map()
  });
  const selection: Selection =
    selectable && picked.scope === scope ? picked.selection : new Map<string, ChangeRequest>();
  const select = (next: Selection) => setPicked({ scope, selection: next });
  const page = search.page ?? 1;
  const total = changes.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * CHANGE_PAGE_SIZE + 1;
  const last = Math.min(page * CHANGE_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={<InboxEyebrow />}
        title={t('common.changes')}
        subtitle={t('changes.proposedChangesToValuesThey')}
      />
      {changes.error && <p role="alert">{errorMessage(changes.error)}</p>}
      <div className={styles.filters}>
        <Select
          items={CHANGE_VIEWS.map(value => ({ value, label: viewLabels[value] }))}
          value={view}
          onValueChange={value =>
            onSearchChange({
              view: value === 'awaiting' ? undefined : (value as ChangesSearch['view']),
              run: search.run,
              rule: search.rule
            })
          }
        >
          <SelectTrigger aria-label={t('common.show')} size="sm" />
          <SelectContent>
            {CHANGE_VIEWS.map(value => (
              <SelectItem key={value} value={value}>
                {viewLabels[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {narrowed && !isAiView && (
          <Button
            size="sm"
            variant="ghost"
            tone="neutral"
            onClick={() =>
              onSearchChange({ ...search, run: undefined, rule: undefined, page: undefined })
            }
          >
            {t('changes.showEveryRequest')}
          </Button>
        )}
      </div>
      {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
      {rules.error && <p role="alert">{errorMessage(rules.error)}</p>}
      {shownRuns.length > 0 && (
        <ProposingRuns runs={shownRuns} {...(narrowed ? {} : { onReview: onSearchChange })} />
      )}
      {selectable && (
        <BulkDecision
          key={scope}
          shown={changes.data?.items ?? []}
          selection={selection}
          onSelectionChange={select}
          onDecided={() => {
            select(new Map());
            // This page may be gone with what was decided
            if (page > 1) goTo(1);
          }}
        />
      )}
      {view === 'suggestions' && <AiProposalQueue />}
      {view === 'classifications' && <AiClassificationQueue />}
      {view === 'tags' && <AiTagQueue />}
      {!isAiView &&
        changes.data &&
        (total === 0 ? (
          shownRuns.length === 0 && (
            <p className={styles.muted}>
              {view === 'awaiting'
                ? t('changes.nothingWaitsForYourApproval')
                : t('changes.noRequestsMatch')}
            </p>
          )
        ) : (
          <ul className={styles.list} aria-label={t('changes.changeRequests')}>
            {changes.data.items.map(request => (
              <RequestCard
                key={request.id}
                request={request}
                canApprove={canApprove}
                userId={user?.id}
                selected={selection.has(request.id)}
                full={selection.size >= CHANGE_REQUEST_DECIDE_MAX}
                onSelect={
                  selectable ? on => select(withSelected(selection, [request], on)) : undefined
                }
              />
            ))}
          </ul>
        ))}
      {!isAiView && total > CHANGE_PAGE_SIZE && (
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
      )}
    </div>
  );
};
