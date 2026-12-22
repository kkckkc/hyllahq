import type { Notification } from '@hyllahq/api-types/notificationsContract';
import type { ChangeRequest } from '@hyllahq/api-types/changeRequestsContract';
import type { ValueConflict } from '@hyllahq/api-types/conflictsContract';
import type { TaskSummary } from '@hyllahq/api-types/tasksContract';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { currentUserQuery } from '../auth/session';
import { changeRequestsQuery } from '../changes/changeRequestQueries';
import { RequestReview } from '../changes/RequestReview';
import { ConflictReview } from '../conflicts/ConflictReview';
import { conflictsQuery } from '../conflicts/conflictQueries';
import { format, t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { TaskPanel } from '../tasks/TaskPanel';
import { tasksQuery } from '../tasks/taskQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CommentDetail } from './CommentDetail';
import {
  type ActionKind,
  byDay,
  filterOf,
  INBOX_FILTERS,
  type InboxFilter,
  showsAction,
  showsNotification
} from './notificationGroups';
import { NotificationLinks } from './NotificationLinks';
import { notificationsQuery, useMarkNotificationsRead } from './notificationQueries';
import styles from './NotificationsPage.module.css';

const filterLabels: Record<InboxFilter, () => string> = {
  all: () => t('notifications.filterAll'),
  comments: () => t('notifications.filterComments'),
  changes: () => t('notifications.filterChanges'),
  conflicts: () => t('notifications.filterConflicts'),
  tasks: () => t('notifications.filterTasks'),
  system: () => t('notifications.filterSystem')
};

/** Today and yesterday by name, earlier days by date. */
const dayLabel = (at: string) => {
  const day = format().date(at);
  if (day === format().date(new Date().toISOString())) return t('notifications.today');
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  return day === format().date(yesterday) ? t('notifications.yesterday') : day;
};

export type InboxSearch = {
  /** The notification shown */
  n?: string;
  /** The change, conflict or task shown, as `kind:id` */
  a?: string;
};

/** A change to approve, a conflict to review or a task to do, which the inbox opens in full. */
type Action = {
  key: string;
  kind: ActionKind;
  title: string;
  context: string;
  at: string;
  detail: ActionDetail;
};

type ActionDetail =
  | { kind: 'change'; request: ChangeRequest }
  | { kind: 'conflict'; conflict: ValueConflict }
  | { kind: 'task'; task: TaskSummary };

const changeAction = (request: ChangeRequest): Action => ({
  key: `change:${request.id}`,
  kind: 'change',
  title: request.title,
  context: format().list([request.entity.title, request.author?.name].filter(Boolean) as string[]),
  at: request.submitted_at ?? request.updated_at,
  detail: { kind: 'change', request }
});

const conflictAction = (conflict: ValueConflict): Action => ({
  key: `conflict:${conflict.id}`,
  kind: 'conflict',
  title: t('notifications.conflictTitle', {
    attribute: conflict.attribute.label,
    record: conflict.entity.title
  }),
  context: conflict.source,
  at: conflict.updated_at,
  detail: { kind: 'conflict', conflict }
});

const taskAction = (task: TaskSummary): Action => ({
  key: `task:${task.id}`,
  kind: 'task',
  title: task.title,
  context: t('notifications.taskProgress', { done: task.done, total: task.total }),
  at: task.updated_at,
  detail: { kind: 'task', task }
});

/** The kind of an item with its title, and when it came. */
const DetailHeading = ({
  kind,
  tone,
  title,
  at
}: {
  kind: string;
  tone: Tone;
  title: string;
  at: string;
}) => (
  <header className={styles.detailHead}>
    <div className={styles.detailTitleRow}>
      <h2 className={styles.detailTitle}>{title}</h2>
      <span className={styles.chip} data-tone={tone}>
        {kind}
      </span>
    </div>
    <span className={styles.meta}>{format().dateTime(at)}</span>
  </header>
);

const kindLabels: Record<ActionKind, () => string> = {
  change: () => t('notifications.kindChange'),
  conflict: () => t('notifications.kindConflict'),
  task: () => t('notifications.kindTask')
};

type Tone = 'success' | 'primary' | 'warning' | 'accent' | 'neutral';

/** What marks each kind of item in the list, in place of a person's initials. */
const ACTION_MARKS: Record<ActionKind, { glyph: string; tone: Tone }> = {
  change: { glyph: '±', tone: 'primary' },
  conflict: { glyph: '!', tone: 'warning' },
  task: { glyph: '✓', tone: 'accent' }
};

const notificationMark = (kind: Notification['kind']): { glyph: string; tone: Tone } => {
  const filter = filterOf(kind);
  if (filter === 'comments') return { glyph: '@', tone: 'success' };
  if (filter === 'changes') return { glyph: '±', tone: 'primary' };
  return { glyph: '!', tone: 'neutral' };
};

const notificationKindLabel = (kind: Notification['kind']) => {
  const filter = filterOf(kind);
  if (filter === 'comments') return t('notifications.kindComment');
  if (filter === 'changes') return t('notifications.kindChange');
  return t('notifications.filterSystem');
};

/** One line of the list: whether it is new, what kind it is, what it says and when. */
const Row = ({
  mark,
  title,
  context,
  time,
  unread,
  current,
  onClick
}: {
  mark: { glyph: string; tone: Tone };
  title: string;
  context: string;
  time: string;
  unread: boolean;
  current: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className={styles.item}
    data-unread={unread}
    aria-current={current}
    onClick={onClick}
  >
    <span className={styles.dot} data-unread={unread} aria-hidden="true" />
    <span className={styles.mark} data-tone={mark.tone} aria-hidden="true">
      {mark.glyph}
    </span>
    <span className={styles.text}>
      <span className={styles.title} data-unread={unread}>
        {title}
      </span>
      {context !== '' && <span className={styles.context}>{context}</span>}
    </span>
    <span className={styles.time}>{time}</span>
  </button>
);

/** One change, conflict or task, with a way into the page that handles it in full. */
const ActionDetailView = ({ action }: { action: Action }) => {
  const workspace = useWorkspaceId();
  const { detail } = action;
  const canApprove = useCanSomewhere('data.approve');
  const user = useQuery(currentUserQuery).data;
  return (
    <>
      <DetailHeading
        kind={kindLabels[action.kind]()}
        tone={ACTION_MARKS[action.kind].tone}
        title={action.title}
        at={action.at}
      />
      {detail.kind === 'change' && (
        <>
          <p className={styles.context}>
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{
                workspace,
                entityTypeId: detail.request.entity.entity_type_id,
                entityId: detail.request.entity.id
              }}
            >
              {detail.request.entity.title}
            </Link>
            {detail.request.author &&
              ` · ${t('notifications.proposedBy', { author: detail.request.author.name })}`}
          </p>
          <RequestReview
            key={detail.request.id}
            id={detail.request.id}
            canApprove={canApprove}
            isAuthor={user != null && detail.request.author?.id === user.id}
          />
        </>
      )}
      {detail.kind === 'conflict' && (
        <ConflictReview key={detail.conflict.id} conflict={detail.conflict} />
      )}
      {detail.kind === 'task' && <TaskPanel key={detail.task.id} id={detail.task.id} />}
    </>
  );
};

/**
 * Everything that waits for the user: the changes, conflicts and tasks they are to act on, then
 * what they have been told, and the one picked with what can be done about it.
 */
export const NotificationsPage = ({
  selectedId,
  selectedAction
}: {
  selectedId?: string | undefined;
  selectedAction?: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const notifications = useQuery(notificationsQuery(workspace, selectedId));
  const changeRequests = useQuery(changeRequestsQuery(workspace, {}));
  const conflicts = useQuery(conflictsQuery(workspace, {}));
  const tasks = useQuery(tasksQuery(workspace, 'assigned', 'open', 1));
  const markRead = useMarkNotificationsRead(workspace);
  const [filter, setFilter] = useState<InboxFilter>('all');
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unread ?? 0;
  const actions: Action[] = [
    ...(changeRequests.data?.items ?? []).map(changeAction),
    ...(conflicts.data?.items ?? []).map(conflictAction),
    ...(tasks.data?.items ?? []).map(taskAction)
  ];
  const totals: Record<ActionKind, number> = {
    change: changeRequests.data?.total ?? 0,
    conflict: conflicts.data?.total ?? 0,
    task: tasks.data?.total ?? 0
  };
  const shownActions = actions.filter(action => showsAction(filter, action.kind));
  const shown = items.filter(item => showsNotification(filter, item.kind));
  const selected = items.find(item => item.id === selectedId);
  const selectedActionItem =
    selected === undefined ? actions.find(action => action.key === selectedAction) : undefined;
  const waiting = totals.change + totals.conflict + totals.task;
  const loaded = notifications.data && changeRequests.data && conflicts.data && tasks.data;

  // A change, conflict or task that has been dealt with leaves the list: move on to the next one
  const shownBefore = useRef(false);
  useEffect(() => {
    if (selectedAction === undefined || !loaded) return;
    if (actions.some(action => action.key === selectedAction)) {
      shownBefore.current = true;
      return;
    }
    if (!shownBefore.current) return;
    shownBefore.current = false;
    const next = shownActions[0];
    void navigate({
      to: '/$workspace/inbox',
      params: { workspace },
      search: next ? { a: next.key } : {},
      replace: true
    });
  });

  const select = (item: Notification) => {
    if (item.read_at === null) markRead.mutate([item.id]);
    void navigate({
      to: '/$workspace/inbox',
      params: { workspace },
      search: { n: item.id },
      replace: true
    });
  };

  const selectAction = (action: Action) => {
    void navigate({
      to: '/$workspace/inbox',
      params: { workspace },
      search: { a: action.key },
      replace: true
    });
  };

  /** What more there is of a kind than the inbox lists, which its own page lists in full. */
  const more = (['change', 'conflict', 'task'] as const).filter(
    kind =>
      showsAction(filter, kind) &&
      totals[kind] > actions.filter(action => action.kind === kind).length
  );
  const morePages = {
    change: '/$workspace/changes',
    conflict: '/$workspace/conflicts',
    task: '/$workspace/tasks'
  } as const;

  const subtitle = [
    waiting > 0 ? t('notifications.waiting', { waiting }) : undefined,
    unread > 0 ? t('notifications.unread', { unread }) : undefined
  ].filter(Boolean);

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <PageHeader
          eyebrow={t('navigation.home')}
          title={t('common.inbox')}
          subtitle={subtitle.length === 0 ? t('notifications.nothingNew') : subtitle.join(' · ')}
        >
          <fieldset aria-label={t('notifications.filter')} className={styles.filters}>
            {INBOX_FILTERS.map(candidate => (
              <button
                key={candidate}
                type="button"
                aria-pressed={filter === candidate}
                className={styles.filter}
                onClick={() => setFilter(candidate)}
              >
                {filterLabels[candidate]()}
              </button>
            ))}
          </fieldset>
        </PageHeader>
      </div>
      {notifications.error && <p role="alert">{errorMessage(notifications.error)}</p>}
      {loaded && items.length === 0 && actions.length === 0 && (
        <p className={styles.empty}>{t('notifications.noNotifications')}</p>
      )}
      {(items.length > 0 || actions.length > 0) && (
        <div className={styles.panes}>
          <section className={styles.listPane} aria-label={t('notifications.notifications')}>
            {shown.length === 0 && shownActions.length === 0 && (
              <p className={styles.empty}>{t('notifications.nothingHere')}</p>
            )}
            {shownActions.length > 0 && (
              <div>
                <ul className={styles.list}>
                  {shownActions.map(action => (
                    <li key={action.key}>
                      <Row
                        mark={ACTION_MARKS[action.kind]}
                        title={action.title}
                        context={action.context}
                        time={format().time(action.at)}
                        unread
                        current={action.key === selectedAction && selected === undefined}
                        onClick={() => selectAction(action)}
                      />
                    </li>
                  ))}
                  {more.map(kind => (
                    <li key={kind}>
                      <Link
                        to={morePages[kind]}
                        params={{ workspace }}
                        search={{}}
                        className={styles.more}
                      >
                        {t(`notifications.showAll.${kind}`, { total: totals[kind] })}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {byDay(shown, dayLabel).map(group => (
              <div key={group.day}>
                <h2 className={styles.day}>{group.day}</h2>
                <ul className={styles.list}>
                  {group.items.map(item => (
                    <li key={item.id}>
                      <Row
                        mark={notificationMark(item.kind)}
                        title={item.title}
                        context={item.body}
                        time={format().time(item.created_at)}
                        unread={item.read_at === null}
                        current={item.id === selectedId}
                        onClick={() => select(item)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          <section className={styles.detail} aria-label={t('notifications.details')}>
            {selectedActionItem !== undefined ? (
              <ActionDetailView action={selectedActionItem} />
            ) : selected === undefined ? (
              <p className={styles.empty}>{t('notifications.select')}</p>
            ) : (
              <>
                <DetailHeading
                  kind={notificationKindLabel(selected.kind)}
                  tone={notificationMark(selected.kind).tone}
                  title={selected.title}
                  at={selected.created_at}
                />
                {selected.comment_thread_id !== null ? (
                  <CommentDetail
                    key={selected.comment_thread_id}
                    threadId={selected.comment_thread_id}
                  />
                ) : (
                  <>
                    {selected.body !== '' && <p>{selected.body}</p>}
                    <div className={styles.actions}>
                      <NotificationLinks item={selected} />
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
