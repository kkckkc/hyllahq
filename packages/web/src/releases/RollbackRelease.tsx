import type { Release } from '@hyllahq/api-types/releasesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel } from '@hyllahq/components/DialogButtons';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import styles from '../channels/ChannelsPage.module.css';
import { RollbackDetails, RollbackPanel } from '../channels/RollbackPanel';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const canRollBack = ({ rollback, published_at, publication }: Release) =>
  !rollback &&
  published_at !== null &&
  (publication === undefined ||
    (publication.options.action !== 'remove' &&
      ['published', 'partial'].includes(publication.state)));

/** Undoes what a release sent for one channel and locale, or tells what a rollback undid. */
export const RollbackRelease = ({ release }: { release: Release }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canPublish = useCan('schema.edit');
  const [open, setOpen] = useState(false);
  if (release.rollback) {
    return (
      <RollbackDetails
        release={{ ...release, rollback: release.rollback }}
        openSource={id =>
          void navigate({
            to: '/$workspace/channels/$channel',
            params: { workspace, channel: release.channel },
            search: { release: id }
          })
        }
      />
    );
  }
  if (!canPublish || !canRollBack(release)) return null;
  return (
    <div>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {t('channels.rollbackRelease')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{t('channels.rollbackRelease')}</DialogTitle>
          </DialogHeader>
          <DialogBody className={styles.releases}>
            <RollbackPanel
              release={release}
              onCreated={({ release: { id } }) =>
                void navigate({ to: '/$workspace/releases/$id', params: { workspace, id } })
              }
            />
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={() => setOpen(false)}>{t('common.cancel')}</DialogCancel>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </div>
  );
};
