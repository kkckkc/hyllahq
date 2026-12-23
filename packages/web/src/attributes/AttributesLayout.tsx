import { format, t } from '../i18n/i18n';
import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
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
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@hyllahq/components/ContextMenu';
import { PlusIcon, TrashIcon } from '@hyllahq/components/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { SecondaryCount, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { AttributeGroupDialog } from './AttributeGroupDialog';
import { attributeGroupsQuery, attributesQuery, errorMessage } from './attributeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { group: AttributeGroup | null } | null;

/** The secondary sidebar of the attributes: all of them, or those of one group. */
export const AttributesLayout = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { groupId } = useParams({ strict: false });
  const groups = useQuery(attributeGroupsQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [removing, setRemoving] = useState<AttributeGroup | null>(null);
  const canEdit = useCan('schema.edit');

  // An attribute in several groups counts in each of them
  const counts = new Map<string, number>();
  for (const attribute of attributes.data ?? []) {
    for (const id of attribute.group_ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const remove = useMutation({
    mutationFn: (group: AttributeGroup) => api.attributeGroups.delete({ workspace, id: group.id }),
    onSuccess: async (_, group) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['attributeGroups'] }),
        queryClient.invalidateQueries({ queryKey: ['attributes'] })
      ]);
      setRemoving(null);
      if (group.id === groupId)
        await navigate({ to: '/$workspace/attributes', params: { workspace } });
    }
  });

  return (
    <SecondaryLayout
      label={t('common.attributeGroups')}
      action={
        canEdit && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label={t('attributes.newAttributeGroup')}
            onClick={() => setDialog({ group: null })}
          >
            <PlusIcon />
          </Button>
        )
      }
    >
      <Link
        to="/$workspace/attributes"
        params={{ workspace }}
        className={secondaryLinkClass}
        activeOptions={{ exact: true }}
      >
        {t('common.all')}
        {attributes.data && (
          <SecondaryCount>{format().number(attributes.data.length)}</SecondaryCount>
        )}
      </Link>
      {(groups.data ?? []).map(group => {
        const link = (
          <Link
            to="/$workspace/attributes/$groupId"
            params={{ workspace, groupId: group.id }}
            className={secondaryLinkClass}
          >
            {group.label}
            {attributes.data && <SecondaryCount>{counts.get(group.id) ?? 0}</SecondaryCount>}
          </Link>
        );
        if (!canEdit || group.scope.kind === 'plugin') return <span key={group.id}>{link}</span>;
        return (
          <ContextMenu key={group.id}>
            <ContextMenuTrigger render={<div />}>{link}</ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onClick={() => setDialog({ group })}>
                {t('common.edit')}
              </ContextMenuItem>
              <ContextMenuItem
                tone="danger"
                icon={<TrashIcon />}
                onClick={() => {
                  remove.reset();
                  setRemoving(group);
                }}
              >
                {t('common.remove')}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
      {dialog && (
        <AttributeGroupDialog
          key={dialog.group?.id ?? 'new'}
          group={dialog.group}
          onCreated={group =>
            navigate({
              to: '/$workspace/attributes/$groupId',
              params: { workspace, groupId: group.id }
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={removing !== null} onOpenChange={open => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.remove3', { removing: removing?.label })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('attributes.itsAttributesAreKeptAnd')}
            {remove.error && ` ${errorMessage(remove.error)}`}
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <DialogConfirm
              destructive
              disabled={remove.isPending}
              onClick={() => removing && remove.mutate(removing)}
            >
              {t('common.remove')}
            </DialogConfirm>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </SecondaryLayout>
  );
};
