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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { noLimit } from './limits';
import { type HeldRoles, RolePicker, toGrantRequest } from './RolePicker';

/** Invites someone to the workspace by email, with the roles they get when they accept. */
export const InviteDialog = ({ onClose }: { onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [held, setHeld] = useState<HeldRoles>({ viewer: noLimit });

  const invite = useMutation({
    mutationFn: () => api.invites.create({ workspace, email, ...toGrantRequest(held) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['invites'] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    invite.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite by email</DialogTitle>
          <DialogDescription>
            They get a link that works once, for 7 days, and join with these roles when they accept.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Email</FieldLabel>
              <Input
                autoFocus
                required
                type="email"
                autoComplete="off"
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </Field>
            <RolePicker held={held} onChange={setHeld} />
            {invite.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(invite.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={invite.isPending || Object.keys(held).length === 0}>
              Send invite
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
