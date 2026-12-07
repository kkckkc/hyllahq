import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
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
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@hyllahq/components/ContextMenu';
import { PlusIcon, TrashIcon } from '@hyllahq/components/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { SecondaryCount, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { AttributeGroupDialog } from './AttributeGroupDialog';
import { attributeGroupsQuery, attributesQuery, errorMessage, WORKSPACE } from './attributeQueries';

type Dialogs = { group: AttributeGroup | null } | null;

/** The secondary sidebar of the attributes: all of them, or those of one group. */
export const AttributesLayout = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { groupId } = useParams({ strict: false });
  const { data: user } = useQuery(currentUserQuery);
  const groups = useQuery(attributeGroupsQuery);
  const attributes = useQuery(attributesQuery);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [removing, setRemoving] = useState<AttributeGroup | null>(null);
  const canEdit = user?.is_admin === true;

  // An attribute in several groups counts in each of them
  const counts = new Map<string, number>();
  for (const attribute of attributes.data ?? []) {
    for (const id of attribute.group_ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const remove = useMutation({
    mutationFn: (group: AttributeGroup) =>
      api.attributeGroups.delete({ workspace: WORKSPACE, id: group.id }),
    onSuccess: async (_, group) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['attributeGroups'] }),
        queryClient.invalidateQueries({ queryKey: ['attributes'] })
      ]);
      setRemoving(null);
      if (group.id === groupId) await navigate({ to: '/attributes' });
    }
  });

  return (
    <SecondaryLayout
      label="Attribute groups"
      action={
        canEdit && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label="New attribute group"
            onClick={() => setDialog({ group: null })}
          >
            <PlusIcon />
          </Button>
        )
      }
    >
      <Link to="/attributes" className={secondaryLinkClass} activeOptions={{ exact: true }}>
        All
        {attributes.data && <SecondaryCount>{attributes.data.length}</SecondaryCount>}
      </Link>
      {(groups.data ?? []).map(group => {
        const link = (
          <Link
            to="/attributes/$groupId"
            params={{ groupId: group.id }}
            className={secondaryLinkClass}
          >
            {group.label}
            {attributes.data && <SecondaryCount>{counts.get(group.id) ?? 0}</SecondaryCount>}
          </Link>
        );
        if (!canEdit) return <span key={group.id}>{link}</span>;
        return (
          <ContextMenu key={group.id}>
            <ContextMenuTrigger render={<div />}>{link}</ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onClick={() => setDialog({ group })}>Edit</ContextMenuItem>
              <ContextMenuItem
                tone="danger"
                icon={<TrashIcon />}
                onClick={() => {
                  remove.reset();
                  setRemoving(group);
                }}
              >
                Remove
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
            navigate({ to: '/attributes/$groupId', params: { groupId: group.id } })
          }
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={removing !== null} onOpenChange={open => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Remove {removing?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its attributes are kept and become ungrouped.
            {remove.error && ` ${errorMessage(remove.error)}`}
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <Button
              tone="danger"
              disabled={remove.isPending}
              onClick={() => removing && remove.mutate(removing)}
            >
              Remove
            </Button>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </SecondaryLayout>
  );
};
