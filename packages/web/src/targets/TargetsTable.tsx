import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { deliveryProblem } from '../channels/deliveryRunText';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { FORMAT_NAMES, METHOD_LABELS } from './deliveryLabels';
import { TargetMenu } from './TargetMenu';
import styles from './Targets.module.css';
import { TargetUpdates } from './TargetUpdates';
import { lastResult, targetState } from './targetText';

/** Delivery targets with how each is updated and how the last delivery went. */
export const TargetsTable = ({
  targets,
  withChannel = false
}: {
  targets: readonly { channel: Channel; target: DeliveryTarget }[];
  /** Whether they are of several channels */
  withChannel?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const canEdit = useCan('schema.edit');
  const locales = useQuery(localesQuery(workspace));
  const localeLabel = (code: string) =>
    locales.data?.find(locale => locale.code === code)?.label ?? code;
  return (
    <div className={styles.scroll}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('targets.target')}</TableHead>
            {withChannel && <TableHead>{t('common.channel')}</TableHead>}
            <TableHead>{t('common.languages')}</TableHead>
            <TableHead>{t('targets.updates')}</TableHead>
            <TableHead>{t('channels.lastDelivery')}</TableHead>
            {canEdit && (
              <TableHead>
                <span className={styles.visuallyHidden}>{t('common.moreActions')}</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {targets.map(({ channel, target }) => (
            <TableRow key={target.id}>
              <TableCell>
                <Link
                  to="/$workspace/channels/$channel/targets/$id"
                  params={{ workspace, channel: channel.code, id: target.id }}
                  className={styles.link}
                >
                  {target.name}
                </Link>
                <div className={styles.muted}>
                  {METHOD_LABELS[target.method]()} · {FORMAT_NAMES[target.format]()}
                </div>
              </TableCell>
              {withChannel && (
                <TableCell>
                  <Link
                    to="/$workspace/channels/$channel"
                    params={{ workspace, channel: channel.code }}
                    search={{}}
                    className={styles.link}
                  >
                    {channel.label}
                  </Link>
                  {channel.paused && (
                    <div className={styles.muted}>{t('channels.deliveryReason_paused')}</div>
                  )}
                </TableCell>
              )}
              <TableCell>
                {target.locale === '' ? t('common.none') : localeLabel(target.locale)}
              </TableCell>
              <TableCell>
                <TargetUpdates target={target} />
                <div className={styles.muted}>{targetState(target)}</div>
              </TableCell>
              <TableCell>
                {lastResult(target)}
                {target.last_run !== null && (
                  <div className={styles.muted}>{deliveryProblem(target.last_run)}</div>
                )}
              </TableCell>
              {canEdit && (
                <TableCell className={styles.actions}>
                  <TargetMenu channel={channel} target={target} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
};
