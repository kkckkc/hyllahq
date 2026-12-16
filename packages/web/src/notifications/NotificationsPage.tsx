import type { Notification } from '@hyllahq/api-types/notificationsContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CommentDetail } from './CommentDetail';
import { byDay, filterOf, INBOX_FILTERS, type InboxFilter } from './notificationGroups';
import { NotificationLinks } from './NotificationLinks';
import { NotificationSettings } from './NotificationSettings';
import { notificationsQuery, useMarkNotificationsRead } from './notificationQueries';
import styles from './NotificationsPage.module.css';

const filterLabels: Record<InboxFilter, () => string> = {
  all: () => t('notifications.filterAll'),
  comments: () => t('notifications.filterComments'),
  changes: () => t('notifications.filterChanges'),
  system: () => t('notifications.filterSystem')
};

/** Today and yesterday by name, earlier days by date. */
const dayLabel = (at: string) => {
  const day = format().date(at);
  if (day === format().date(new Date().toISOString())) return t('notifications.today');
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  return day === format().date(yesterday) ? t('notifications.yesterday') : day;
};

/** What the user has been told, and the one picked with what can be done about it. */
export const NotificationsPage = ({ selectedId }: { selectedId?: string | undefined }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const notifications = useQuery(notificationsQuery(workspace, selectedId));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const markRead = useMarkNotificationsRead(workspace);
  const [filter, setFilter] = useState<InboxFilter>('all');
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unread ?? 0;
  const shown = items.filter(item => filter === 'all' || filterOf(item.kind) === filter);
  const selected = items.find(item => item.id === selectedId);

  const select = (item: Notification) => {
    if (item.read_at === null) markRead.mutate([item.id]);
    setSettingsOpen(false);
    void navigate({
      to: '/$workspace/inbox',
      params: { workspace },
      search: { n: item.id },
      replace: true
    });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.home')}
        title={t('common.inbox')}
        subtitle={
          unread === 0 ? t('notifications.nothingNew') : t('notifications.unread', { unread })
        }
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
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={unread === 0 || markRead.isPending}
          onClick={() => markRead.mutate(undefined)}
        >
          {t('notifications.markAllAsRead')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          aria-pressed={settingsOpen}
          onClick={() => setSettingsOpen(open => !open)}
        >
          {t('notifications.settings')}
        </Button>
      </PageHeader>
      {notifications.error && <p role="alert">{errorMessage(notifications.error)}</p>}
      {notifications.data && items.length === 0 && !settingsOpen && (
        <p className={styles.empty}>{t('notifications.noNotifications')}</p>
      )}
      {(items.length > 0 || settingsOpen) && (
        <div className={styles.panes}>
          <section className={styles.listPane} aria-label={t('notifications.notifications')}>
            {shown.length === 0 && <p className={styles.empty}>{t('notifications.nothingHere')}</p>}
            {byDay(shown, dayLabel).map(group => (
              <div key={group.day}>
                <h2 className={styles.day}>{group.day}</h2>
                <ul className={styles.list}>
                  {group.items.map(item => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={styles.item}
                        data-unread={item.read_at === null}
                        aria-current={item.id === selectedId}
                        onClick={() => select(item)}
                      >
                        <span className={styles.title} data-unread={item.read_at === null}>
                          {item.title}
                        </span>
                        {item.body !== '' && <span className={styles.excerpt}>{item.body}</span>}
                        <span className={styles.meta}>{format().dateTime(item.created_at)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          <section className={styles.detail} aria-label={t('notifications.details')}>
            {settingsOpen ? (
              <NotificationSettings />
            ) : selected === undefined ? (
              <p className={styles.empty}>{t('notifications.select')}</p>
            ) : (
              <>
                <h2 className={styles.detailTitle}>{selected.title}</h2>
                {selected.comment_thread_id !== null ? (
                  <CommentDetail
                    key={selected.comment_thread_id}
                    threadId={selected.comment_thread_id}
                  />
                ) : (
                  <>
                    {selected.body !== '' && <p>{selected.body}</p>}
                    <span className={styles.meta}>{format().dateTime(selected.created_at)}</span>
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
