import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { ChannelDialog } from './ChannelDialog';
import { describeLevel } from './channelDraft';
import { channelsQuery } from './channelQueries';
import styles from './ChannelsPage.module.css';

type Dialogs = { channel: Channel | null } | null;

export const ChannelsPage = () => {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const channels = useQuery(channelsQuery);
  const locales = useQuery(localesQuery);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Channel | null>(null);
  const canEdit = user?.is_admin === true;

  const remove = useMutation({
    mutationFn: (code: string) => api.channels.delete({ workspace: WORKSPACE, channel: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['channels'] })
  });

  const failure = channels.error ?? locales.error ?? remove.error;
  const channelList = channels.data ?? [];
  const localeList = locales.data ?? [];
  const labelOf = (code: string) => localeList.find(locale => locale.code === code)?.label ?? code;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Distribution"
        title="Channels"
        subtitle={channels.data ? `${channels.data.length} channels` : undefined}
      >
        {canEdit && <Button onClick={() => setDialog({ channel: null })}>New channel</Button>}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {channels.data?.length === 0 && (
        <p className={styles.muted}>
          No channels yet. Add the places the catalogue is published to, such as a web shop or a
          print catalogue.
        </p>
      )}
      {channelList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Channel</TableHead>
              <TableHead>Locales</TableHead>
              <TableHead>Publishes</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {channelList.map(channel => (
              <TableRow key={channel.code}>
                <TableCell>
                  {channel.label} <code className={styles.code}>{channel.code}</code>
                </TableCell>
                <TableCell>
                  {channel.locale_codes.length === 0 ? (
                    <span className={styles.muted}>None</span>
                  ) : (
                    channel.locale_codes.map(labelOf).join(', ')
                  )}
                </TableCell>
                <TableCell>{describeLevel(channel.syndication_level)}</TableCell>
                {canEdit && (
                  <TableCell>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDialog({ channel })}
                      >
                        Edit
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
                        Delete
                      </Button>
                    </span>
                  </TableCell>
                )}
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
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {deleting?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            A channel that a category tree, a requirement or a value still uses cannot be deleted.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() => deleting && remove.mutate(deleting.code)}
            >
              Delete
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
