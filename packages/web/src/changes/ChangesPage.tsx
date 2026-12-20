import { format, t } from '../i18n/i18n';
import type { ChangeRequest, ChangeRequestItem } from '@hyllahq/api-types/changeRequestsContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { AiClassificationQueue } from '../ai/AiClassificationQueue';
import { AiProposalQueue } from '../ai/AiProposalQueue';
import { AiTagQueue } from '../ai/AiTagQueue';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { currentUserQuery } from '../auth/session';
import { displayValue } from '../catalog/levelAttributes';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { itemScope, reviewState, statusLabels, viewLabels } from './changeFormat';
import {
  CHANGE_PAGE_SIZE,
  CHANGE_VIEWS,
  type ChangesSearch,
  changeRequestQuery,
  changeRequestsQuery,
  useChangeRequestAction
} from './changeRequestQueries';
import styles from './ChangesPage.module.css';

const ItemRow = ({ item }: { item: ChangeRequestItem }) => {
  const scope = itemScope(item);
  return (
    <TableRow>
      <TableCell>
        {item.attribute.label}
        {scope && <span className={styles.muted}> · {scope}</span>}
      </TableCell>
      <TableCell className={styles.value}>
        {displayValue(item.current_value) || (
          <span className={styles.muted}>{t('common.noValue')}</span>
        )}
        {item.stale && (
          <span className={styles.flag}>{t('changes.changedSinceItWasProposed')}</span>
        )}
      </TableCell>
      <TableCell className={styles.value}>
        {item.value === null ? (
          <span className={styles.muted}>{t('changes.removeTheValue')}</span>
        ) : (
          displayValue(item.value)
        )}
        {item.error && <span className={styles.flag}>{item.error}</span>}
      </TableCell>
    </TableRow>
  );
};

/** What a request changes, and what its author and the approvers may do with it. */
const RequestReview = ({
  id,
  canApprove,
  isAuthor
}: {
  id: string;
  canApprove: boolean;
  isAuthor: boolean;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const request = useQuery(changeRequestQuery(workspace, id));
  const act = useChangeRequestAction();
  const [comment, setComment] = useState('');

  if (request.error) return <p role="alert">{errorMessage(request.error)}</p>;
  if (!request.data) return null;
  const { status, items = [] } = request.data;
  const state = reviewState(request.data);

  const run = (input: Parameters<typeof act.mutate>[0], done: string) =>
    act.mutate(input, {
      onSuccess: () => {
        setComment('');
        toasts.add({ title: done });
      },
      onError: error =>
        toasts.add({
          title: t('changes.couldNotUpdateTheRequest'),
          description: errorMessage(error),
          type: 'danger'
        })
    });

  return (
    <div className={styles.review}>
      <Table aria-label={t('changes.proposedChanges')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.attribute')}</TableHead>
            <TableHead>{status === 'approved' ? t('changes.before') : t('common.now')}</TableHead>
            <TableHead>{t('changes.proposed')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map(item => (
            <ItemRow
              key={`${item.attribute_id}:${item.locale}:${item.catalog}:${item.channel}`}
              item={item}
            />
          ))}
        </TableBody>
      </Table>
      {(request.data.decision_comment || request.data.decision_token) && (
        <p className={styles.decision}>
          {request.data.decided_by?.name ?? t('changes.anApprover')}
          {request.data.decision_token
            ? t('changes.apiToken', { decision_token: request.data.decision_token })
            : ''}
          {request.data.decision_comment ? `: ${request.data.decision_comment}` : ''}
        </p>
      )}
      {status === 'pending' && canApprove && (
        <>
          <textarea
            className={styles.comment}
            aria-label={t('changes.comment')}
            placeholder={t('changes.commentNeededToReject')}
            value={comment}
            maxLength={2000}
            onChange={event => setComment(event.target.value)}
          />
          <div className={styles.actions}>
            <Button
              variant="outline"
              tone="neutral"
              disabled={act.isPending || comment.trim() === ''}
              onClick={() =>
                run({ id, action: 'reject', comment: comment.trim() }, t('changes.statusRejected'))
              }
            >
              {t('changes.reject')}
            </Button>
            <Button
              disabled={act.isPending || state.refused > 0}
              onClick={() =>
                run(
                  {
                    id,
                    action: 'approve',
                    ...(comment.trim() === '' ? {} : { comment: comment.trim() }),
                    overwrite_stale: state.stale > 0
                  },
                  t('changes.approvedAndApplied')
                )
              }
            >
              {state.stale > 0 ? t('changes.approveAndOverwrite') : t('changes.approve')}
            </Button>
          </div>
        </>
      )}
      {isAuthor && (
        <div className={styles.actions}>
          {status === 'draft' && (
            <Button
              disabled={act.isPending}
              onClick={() => run({ id, action: 'submit' }, t('changes.sentForApproval'))}
            >
              {t('changes.submitForApproval')}
            </Button>
          )}
          {(status === 'draft' || status === 'pending') && (
            <Button
              variant="ghost"
              tone="neutral"
              disabled={act.isPending}
              onClick={() => run({ id, action: 'withdraw' }, t('changes.statusWithdrawn'))}
            >
              {t('changes.withdraw')}
            </Button>
          )}
          {(status === 'rejected' || status === 'withdrawn') && (
            <Button
              variant="outline"
              tone="neutral"
              disabled={act.isPending}
              onClick={() => run({ id, action: 'reopen' }, t('changes.backToDraft'))}
            >
              {t('changes.reopenAsADraft')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

const RequestCard = ({
  request,
  canApprove,
  userId
}: {
  request: ChangeRequest;
  canApprove: boolean;
  userId: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const [open, setOpen] = useState(false);
  return (
    <li className={styles.request}>
      <div className={styles.summary}>
        <span className={styles.title}>{request.title}</span>
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: request.entity.entity_type_id,
            entityId: request.entity.id
          }}
        >
          {request.entity.title}
        </Link>
        <span className={styles.status}>
          {statusLabels[request.status]}
          {request.author && ` · ${request.author.name}`}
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
  const page = search.page ?? 1;
  const total = changes.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * CHANGE_PAGE_SIZE + 1;
  const last = Math.min(page * CHANGE_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('changes.data')}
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
              view: value === 'awaiting' ? undefined : (value as ChangesSearch['view'])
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
      </div>
      {view === 'suggestions' && <AiProposalQueue />}
      {view === 'classifications' && <AiClassificationQueue />}
      {view === 'tags' && <AiTagQueue />}
      {!isAiView &&
        changes.data &&
        (total === 0 ? (
          <p className={styles.muted}>
            {view === 'awaiting'
              ? t('changes.nothingWaitsForYourApproval')
              : t('changes.noRequestsMatch')}
          </p>
        ) : (
          <ul className={styles.list} aria-label={t('changes.changeRequests')}>
            {changes.data.items.map(request => (
              <RequestCard
                key={request.id}
                request={request}
                canApprove={canApprove}
                userId={user?.id}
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
