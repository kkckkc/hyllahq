import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { invalidateAssetData } from '../assets/assetCache';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { moveTargets, variantLabel } from './variantTree';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Moves a variant, with everything below it, to another parent at the same level. */
export const MoveVariantDialog = ({
  entityId,
  items,
  attributes,
  onClose
}: {
  entityId: string;
  items: EntityTreeItem[];
  attributes: Attribute[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const targets = moveTargets(items, entityId).map(target => ({
    value: target.id,
    label: variantLabel(target, items, attributes) || target.title || target.id
  }));
  const [parentId, setParentId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const move = useMutation({
    mutationFn: (target: string) =>
      api.entities.move({ workspace, id: entityId, parent_id: target }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
      await invalidateAssetData(queryClient, workspace);
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (parentId !== null) move.mutate(parentId);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move to another parent</DialogTitle>
          <DialogDescription>
            The variant keeps its own values and takes everything below it along. Values it inherits
            will come from the new parent.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {targets.length === 0 ? (
              <p>There is no other parent at this level to move to.</p>
            ) : (
              <Field>
                <FieldLabel>New parent</FieldLabel>
                <Select
                  items={targets}
                  value={parentId}
                  onValueChange={value => setParentId(String(value))}
                >
                  <SelectTrigger aria-label="New parent" />
                  <SelectContent>
                    {targets.map(target => (
                      <SelectItem key={target.value} value={target.value}>
                        {target.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={parentId === null || move.isPending}>
              {move.isPending ? 'Moving…' : 'Move'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
