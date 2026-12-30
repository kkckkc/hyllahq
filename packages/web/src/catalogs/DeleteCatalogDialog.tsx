import type { Catalog } from '@hyllahq/api-types/catalogsContract';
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
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelOverview.module.css';
import { t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Asks before a catalog is deleted, or names the channels that keep it from being. */
export const DeleteCatalogDialog = ({
  catalog,
  channels,
  pending,
  error,
  onConfirm,
  onClose
}: {
  catalog: Catalog;
  /** Those that still belong to it */
  channels: readonly Channel[];
  pending: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const blocked = channels.length > 0;
  return (
    <AlertDialog open onOpenChange={open => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>{t('common.delete2', { deleting: catalog.label })}</AlertDialogTitle>
        <AlertDialogDescription>{t('catalogs.aCatalogThatAChannel')}</AlertDialogDescription>
        {blocked && (
          <>
            <Note tone="bad">
              {t('catalogs.stillHasChannels', { catalog: catalog.label, count: channels.length })}
            </Note>
            <ul className={styles.stack}>
              {channels.map(channel => (
                <li key={channel.code} className={styles.blockHead}>
                  <span>{channel.label}</span>
                  <Link
                    to="/$workspace/channels/$channel"
                    params={{ workspace, channel: channel.code }}
                    search={{}}
                    className={styles.textLink}
                    aria-label={t('catalogs.openChannelNamed', { channel: channel.label })}
                  >
                    {t('catalogs.openChannel')}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {error !== null && error !== undefined && (
          <Note tone="bad" role="alert">
            {errorMessage(error)}
          </Note>
        )}
        <AlertDialogActions>
          <AlertDialogClose render={<DialogCancel />}>
            {t(blocked ? 'common.close' : 'common.cancel')}
          </AlertDialogClose>
          {!blocked && (
            <DialogConfirm destructive disabled={pending} onClick={onConfirm}>
              {t('common.delete')}
            </DialogConfirm>
          )}
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  );
};
