import { t } from '../i18n/i18n';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { ChannelAssetsDialog } from './ChannelAssetsDialog';
import { ChannelDialog } from './ChannelDialog';
import { PassportDialog } from './PassportDialog';
import { PassportTemplateDialog } from './PassportTemplateDialog';
import { SignalAlertsDialog } from './SignalAlertsDialog';
import { ReleasesDialog } from './ReleaseDialogs';
import { ReleasePolicyDialog } from './ReleasePolicyDialog';
import { DeliveryTargetsPanel } from './DeliveryTargetsPanel';
import { describeLevel, TREE_ROLE_LABELS } from './channelDraft';
import { channelsQuery } from './channelQueries';
import styles from './ChannelsPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { channel: Channel | null } | null;

export const ChannelsPage = ({
  releaseLink
}: {
  releaseLink: { channel?: string; release?: string; recurring?: true };
}) => {
  const navigate = useNavigate({ from: '/$workspace/channels' });
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Channel | null>(null);
  const [assetsOf, setAssetsOf] = useState<Channel | null>(null);
  const [deliveriesOf, setDeliveriesOf] = useState<Channel | null>(null);
  const [releasesOf, setReleasesOf] = useState<Channel | null>(null);
  const [alertsOf, setAlertsOf] = useState<Channel | null>(null);
  const [passportOf, setPassportOf] = useState<Channel | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const canReadReleases = useCan('data.view');
  const canEdit = useCan('schema.edit');
  const canManagePolicy = useCan('members.manage');
  const [policyOpen, setPolicyOpen] = useState(false);

  const remove = useMutation({
    mutationFn: (code: string) => api.channels.delete({ workspace, channel: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['channels'] })
  });

  const failure = channels.error ?? locales.error ?? catalogs.error ?? trees.error ?? remove.error;
  const channelList = channels.data ?? [];
  const linkedChannel = channelList.find(channel => channel.code === releaseLink.channel);
  const releaseChannel = releasesOf ?? linkedChannel;
  const localeList = locales.data ?? [];
  const catalogLabelOf = (code: string) =>
    (catalogs.data ?? []).find(catalog => catalog.code === code)?.label ?? code;
  const treeLabelOf = (code: string) =>
    (trees.data ?? []).find(tree => tree.code === code)?.label ?? code;
  const labelOf = (code: string) => localeList.find(locale => locale.code === code)?.label ?? code;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.distribution')}
        title={t('common.channels')}
        subtitle={
          channels.data ? t('channels.channels2', { count: channels.data.length }) : undefined
        }
      >
        {canManagePolicy && (
          <Button variant="ghost" onClick={() => setPolicyOpen(true)}>
            {t('channels.publicationPolicy')}
          </Button>
        )}
        {canEdit && (
          <>
            <Button variant="ghost" onClick={() => setTemplateOpen(true)}>
              {t('channels.newBatteryPassport')}
            </Button>
            <Button onClick={() => setDialog({ channel: null })}>{t('channels.newChannel')}</Button>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {channels.data?.length === 0 && (
        <p className={styles.muted}>{t('channels.noChannelsYetAddThe')}</p>
      )}
      {channelList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.channel')}</TableHead>
              <TableHead>{t('common.catalog')}</TableHead>
              <TableHead>{t('common.locales')}</TableHead>
              <TableHead>{t('common.categoryTrees')}</TableHead>
              <TableHead>{t('channels.currencies')}</TableHead>
              <TableHead>{t('channels.mappedFields')}</TableHead>
              <TableHead>{t('channels.publishes')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {channelList.map(channel => (
              <TableRow key={channel.code}>
                <TableCell>
                  {channel.label} <code className={styles.code}>{channel.code}</code>
                </TableCell>
                <TableCell>
                  {channel.catalog_code === null ? (
                    <span className={styles.muted}>{t('common.none')}</span>
                  ) : (
                    catalogLabelOf(channel.catalog_code)
                  )}
                </TableCell>
                <TableCell>
                  {channel.locale_codes.length === 0 ? (
                    <span className={styles.muted}>{t('common.none')}</span>
                  ) : (
                    channel.locale_codes.map(labelOf).join(', ')
                  )}
                </TableCell>
                <TableCell>
                  {channel.category_trees.length === 0 ? (
                    <span className={styles.muted}>{t('common.none')}</span>
                  ) : (
                    channel.category_trees
                      .map(
                        link => `${treeLabelOf(link.tree_code)} (${TREE_ROLE_LABELS[link.role]})`
                      )
                      .join(', ')
                  )}
                </TableCell>
                <TableCell>
                  {channel.currency_codes.length === 0 ? (
                    <span className={styles.muted}>{t('channels.any')}</span>
                  ) : (
                    channel.currency_codes.join(', ')
                  )}
                </TableCell>
                <TableCell>
                  {channel.attribute_mappings.length + channel.templates.length === 0 ? (
                    <span className={styles.muted}>{t('common.none')}</span>
                  ) : (
                    channel.attribute_mappings.length + channel.templates.length
                  )}
                </TableCell>
                <TableCell>{describeLevel(channel.syndication_level)}</TableCell>
                <TableCell>
                  <span className={styles.actions}>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setDeliveriesOf(channel)}
                    >
                      {t('channels.deliveries')}
                    </Button>
                    {canReadReleases && (
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setReleasesOf(channel)}
                      >
                        {t('channels.releases')}
                      </Button>
                    )}
                    {canEdit && (
                      <>
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          onClick={() => setDialog({ channel })}
                        >
                          {t('common.edit')}
                        </Button>
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          onClick={() => setAssetsOf(channel)}
                        >
                          {t('common.assets')}
                        </Button>
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          onClick={() => setPassportOf(channel)}
                        >
                          {t('channels.passport')}
                        </Button>
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          onClick={() => setAlertsOf(channel)}
                        >
                          {t('signals.alertsAction')}
                        </Button>
                        <Button
                          variant="ghost"
                          tone="danger"
                          size="sm"
                          onClick={() => {
                            remove.reset();
                            setDeleting(channel);
                          }}
                        >
                          {t('common.delete')}
                        </Button>
                      </>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <ChannelDialog
          key={dialog.channel?.code ?? 'new'}
          channel={dialog.channel}
          locales={localeList}
          catalogs={catalogs.data ?? []}
          trees={trees.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      {templateOpen && (
        <PassportTemplateDialog
          locales={localeList}
          catalogs={catalogs.data ?? []}
          onClose={() => setTemplateOpen(false)}
        />
      )}
      {assetsOf && (
        <ChannelAssetsDialog
          key={assetsOf.code}
          channel={assetsOf}
          onClose={() => setAssetsOf(null)}
        />
      )}
      {passportOf && (
        <PassportDialog
          key={passportOf.code}
          channel={passportOf}
          onClose={() => setPassportOf(null)}
        />
      )}
      {alertsOf && (
        <SignalAlertsDialog
          key={alertsOf.code}
          channel={alertsOf}
          onClose={() => setAlertsOf(null)}
        />
      )}
      {policyOpen && <ReleasePolicyDialog onClose={() => setPolicyOpen(false)} />}
      {releaseChannel && canReadReleases && (
        <ReleasesDialog
          key={`${releaseChannel.code}:${releaseLink.release ?? ''}`}
          channel={releaseChannel}
          initialRelease={releaseLink.release}
          initialRecurring={releaseLink.recurring}
          onClose={() => {
            setReleasesOf(null);
            if (linkedChannel) void navigate({ search: {}, replace: true });
          }}
        />
      )}
      {deliveriesOf && (
        <DeliveryTargetsPanel
          key={deliveriesOf.code}
          channel={deliveriesOf}
          onClose={() => setDeliveriesOf(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('channels.aChannelThatARequirement')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.code)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
