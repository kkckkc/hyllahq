import { unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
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
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { PasswordRules } from '../auth/PasswordRules';
import { api } from '../lib/apiClient';

/**
 * Sets a password. Without `userId` it changes the signed in user's own password, which asks
 * for the current one. With it, an administrator sets another user's password.
 */
export const PasswordDialog = ({
  userId,
  name,
  onClose
}: {
  userId?: string;
  name: string;
  onClose: () => void;
}) => {
  const own = userId === undefined;
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<unknown>(null);

  const save = useMutation({
    mutationFn: async () => {
      if (own) {
        await api.session.changePassword({
          current_password: current,
          new_password: password
        });
      } else {
        await api.users.setPassword({ id: userId, password });
      }
    },
    onSuccess: onClose,
    onError: setError
  });

  const mismatch = repeat !== '' && repeat !== password;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{own ? 'Change password' : `New password for ${name}`}</DialogTitle>
          <DialogDescription>
            {own
              ? 'You stay signed in here. Other devices are signed out.'
              : 'The user is signed out everywhere and signs in again with the new password.'}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {own && (
              <Field>
                <FieldLabel>Current password</FieldLabel>
                <Input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={current}
                  onChange={event => setCurrent(event.target.value)}
                />
              </Field>
            )}
            <Field>
              <FieldLabel>New password</FieldLabel>
              <Input
                required
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
            </Field>
            <PasswordRules password={password} personal={own ? undefined : [name]} />
            <Field>
              <FieldLabel>Repeat the new password</FieldLabel>
              <Input
                required
                type="password"
                autoComplete="new-password"
                value={repeat}
                onChange={event => setRepeat(event.target.value)}
              />
            </Field>
            {(mismatch || error !== null) && (
              <p className={dialogStyles.error} role="alert">
                {mismatch ? 'The passwords do not match' : errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                save.isPending ||
                unmetPasswordRules(password, own ? undefined : [name]).length > 0 ||
                repeat !== password ||
                (own && current === '')
              }
            >
              Change password
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
