import type { ChangeRequestItemInput } from '@hyllahq/api-types/changeRequestsContract';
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
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useProposeChanges } from './changeRequestQueries';

/**
 * Sends the unsaved edits of a record as a change request instead of saving them: kept as a draft
 * for later, or submitted to the people who approve. The record is not changed.
 */
export const ProposeDialog = ({
  entityId,
  items,
  onProposed,
  onClose
}: {
  entityId: string;
  items: ChangeRequestItemInput[];
  /** Called once the request is made, so the edits can be put away. */
  onProposed: () => void;
  onClose: () => void;
}) => {
  const toasts = useToast();
  const propose = useProposeChanges();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<unknown>(null);

  const send = (submit: boolean) => {
    setError(null);
    propose.mutate(
      { entity_id: entityId, title: title.trim(), items, submit },
      {
        onSuccess: () => {
          toasts.add({
            title: submit ? 'Sent for approval' : 'Draft saved',
            description: submit
              ? 'The changes go live when an approver accepts them.'
              : 'Submit it from the Changes page when it is ready.'
          });
          onProposed();
          onClose();
        },
        onError: setError
      }
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (title.trim() !== '') send(true);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Propose changes</DialogTitle>
          <DialogDescription>
            {items.length === 1 ? '1 change' : `${items.length} changes`} will be held back until an
            approver accepts them. The record stays as it is meanwhile.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>What is this change for?</FieldLabel>
              <Input
                value={title}
                maxLength={200}
                autoFocus
                onChange={event => setTitle(event.target.value)}
              />
            </Field>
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
            <Button
              type="button"
              variant="outline"
              tone="neutral"
              disabled={title.trim() === '' || propose.isPending}
              onClick={() => send(false)}
            >
              Save as draft
            </Button>
            <Button type="submit" disabled={title.trim() === '' || propose.isPending}>
              {propose.isPending ? 'Sending…' : 'Submit for approval'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
