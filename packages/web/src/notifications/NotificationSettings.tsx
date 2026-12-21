import {
  EMAIL_CHANNEL,
  EMAIL_DIGEST_CHANNEL,
  IN_APP_CHANNEL,
  type NotificationEvent,
  type NotificationPreferences
} from '@hyllahq/api-types/notificationsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { notificationPreferencesQuery, useUpdatePreference } from './notificationQueries';
import styles from './NotificationsPage.module.css';

const eventLabels: Record<NotificationEvent, () => string> = {
  mentions: () => t('notifications.eventMentions'),
  review_assigned: () => t('notifications.eventReviewAssigned'),
  job_failed: () => t('notifications.eventJobFailed'),
  channel_rejections: () => t('notifications.eventChannelRejections'),
  signal_alerts: () => t('notifications.eventSignalAlerts'),
  replies: () => t('notifications.eventReplies'),
  changes_decided: () => t('notifications.eventChangesDecided'),
  job_finished: () => t('notifications.eventJobFinished'),
  view_changes: () => t('notifications.eventViewChanges'),
  asset_rights: () => t('notifications.eventAssetRights'),
  release_rollback: () => t('notifications.eventReleaseRollback'),
  security_alerts: () => t('notifications.eventSecurityAlerts')
};

/** Plugins name their own channels. */
const channelLabel = ({ code, label }: NotificationPreferences['channels'][number]) => {
  if (code === IN_APP_CHANNEL) return t('notifications.channelInApp');
  if (code === EMAIL_DIGEST_CHANNEL) return t('notifications.channelEmailDigest');
  return code === EMAIL_CHANNEL ? t('common.email') : label;
};

/** Where the user hears about each kind of event in this workspace; saved as it is changed. */
export const NotificationSettings = () => {
  const workspace = useWorkspaceId();
  const preferences = useQuery(notificationPreferencesQuery(workspace));
  const update = useUpdatePreference(workspace);
  const error = preferences.error ?? update.error;
  const channels = preferences.data?.channels ?? [];

  return (
    <>
      <h2 className={styles.detailTitle}>{t('notifications.notifyMeAbout')}</h2>
      {error && <p role="alert">{errorMessage(error)}</p>}
      {preferences.data && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('notifications.event')}</TableHead>
              {channels.map(channel => (
                <TableHead key={channel.code}>{channelLabel(channel)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {preferences.data.events.map(({ event, channels: chosen }) => (
              <TableRow key={event}>
                <TableCell>{eventLabels[event]()}</TableCell>
                {channels.map(channel => (
                  <TableCell key={channel.code}>
                    <Checkbox
                      aria-label={`${eventLabels[event]()} · ${channelLabel(channel)}`}
                      checked={chosen[channel.code] ?? false}
                      disabled={update.isPending}
                      onCheckedChange={enabled =>
                        update.mutate({ event, channel: channel.code, enabled })
                      }
                    />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
};
