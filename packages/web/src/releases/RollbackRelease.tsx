import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { RollbackDialog } from './RollbackDialog';
import { canRollBack } from './releaseText';

/** Offers to undo a release that was sent. */
export const RollbackRelease = ({ release }: { release: WorkspaceRelease }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canPublish = useCan('schema.edit');
  const [open, setOpen] = useState(false);
  if (!canPublish || !canRollBack(release)) return null;
  return (
    <>
      <Button variant="outline" tone="danger" onClick={() => setOpen(true)}>
        {t('channels.rollbackRelease')}
      </Button>
      {open && (
        <RollbackDialog
          release={release}
          onCreated={({ id }) => {
            setOpen(false);
            void navigate({ to: '/$workspace/releases/$id', params: { workspace, id } });
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
};
