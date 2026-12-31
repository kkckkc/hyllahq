import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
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
import overview from '../channels/ChannelOverview.module.css';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { format, t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { FORMAT_NAMES, METHOD_LABELS } from './deliveryLabels';
import { TargetMenu } from './TargetMenu';
import styles from './Targets.module.css';
import { LastDelivery } from './LastDelivery';
import { NextDelivery } from './NextDelivery';
import { updatesLabel } from './targetText';
import { UpdatesDetails } from './TargetUpdates';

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
  const catalogs = useQuery(catalogsQuery(workspace));
  const localeLabel = (code: string) =>
    locales.data?.find(locale => locale.code === code)?.label ?? code;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('targets.target')}</TableHead>
          {withChannel && <TableHead>{t('common.channel')}</TableHead>}
          <TableHead>{t('channels.language')}</TableHead>
          <TableHead>{t('targets.updates')}</TableHead>
          {!withChannel && <TableHead align="end">{t('targets.columns')}</TableHead>}
          <TableHead>{t('channels.lastDelivery')}</TableHead>
          <TableHead>{t('releases.next')}</TableHead>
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
                className={overview.textLink}
              >
                {target.name}
              </Link>
              <div className={styles.muted}>
                {METHOD_LABELS[target.method]()} · {FORMAT_NAMES[target.format]()}
              </div>
              {target.missing_sources.length > 0 && (
                <Pill tone="warn">
                  {t('targets.requiredMissing', { count: target.missing_sources.length })}
                </Pill>
              )}
            </TableCell>
            {withChannel && (
              <TableCell>
                <Link
                  to="/$workspace/channels/$channel"
                  params={{ workspace, channel: channel.code }}
                  search={{}}
                  className={overview.textLink}
                >
                  {channel.label}
                </Link>
                <div className={styles.muted}>
                  {channel.catalog_code === null
                    ? t('catalog.globalCatalog')
                    : (catalogs.data?.find(({ code }) => code === channel.catalog_code)?.label ??
                      channel.catalog_code)}
                </div>
              </TableCell>
            )}
            <TableCell>
              {target.locale === '' ? t('common.none') : localeLabel(target.locale)}
            </TableCell>
            <TableCell>
              {updatesLabel(target)}
              <div className={styles.muted}>
                <UpdatesDetails target={target} />
              </div>
            </TableCell>
            {!withChannel && (
              <TableCell align="end">
                {target.output_template === null
                  ? hasSetAttributes(target.format)
                    ? t('targets.layoutAutomatic')
                    : t('common.all')
                  : format().number(target.output_template.length)}
              </TableCell>
            )}
            <TableCell>
              <LastDelivery target={target} />
            </TableCell>
            <TableCell>
              <NextDelivery channel={channel} target={target} />
            </TableCell>
            {canEdit && (
              <TableCell className={styles.actions}>
                <TargetMenu channel={channel} target={target} withLinks={withChannel} />
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};
