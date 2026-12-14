import { t } from '../i18n/i18n';
import type { ManagedUser } from '@hyllahq/api-types/usersContract';
import { unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { PasswordRules } from '../auth/PasswordRules';
import { api } from '../lib/apiClient';

/** Creates a user, or edits the profile and rights of an existing one. */
export const UserDialog = ({
  user,
  isSelf,
  onClose
}: {
  /** Null to create a new user */
  user: ManagedUser | null;
  /** Administrators cannot remove their own rights */
  isSelf: boolean;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.display_name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [isAdmin, setIsAdmin] = useState(user?.is_admin ?? false);
  const [error, setError] = useState<unknown>(null);

  const save = useMutation({
    mutationFn: async () => {
      const common = {
        email: email.trim() === '' ? null : email.trim(),
        display_name: displayName.trim() === '' ? undefined : displayName.trim(),
        is_admin: isAdmin
      };
      if (user) return api.users.update({ id: user.id, ...common });
      return api.users.create({ username, password, ...common });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  const personal = [username, displayName, email];
  const passwordUnacceptable = !user && unmetPasswordRules(password, personal).length > 0;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{user ? user.display_name : t('users.newUser')}</DialogTitle>
          <DialogDescription>
            {user ? t('users.theUsernameCannotChange') : t('users.theUserSignsInWith')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {!user && (
              <Field>
                <FieldLabel>{t('users.username')}</FieldLabel>
                <Input
                  required
                  autoComplete="off"
                  value={username}
                  onChange={event => setUsername(event.target.value)}
                />
              </Field>
            )}
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                placeholder={user ? undefined : username}
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('common.email')}</FieldLabel>
              <Input type="email" value={email} onChange={event => setEmail(event.target.value)} />
            </Field>
            {!user && (
              <Field>
                <FieldLabel>{t('common.password')}</FieldLabel>
                <Input
                  required
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                />
              </Field>
            )}
            {!user && <PasswordRules password={password} personal={personal} />}
            <Checkbox checked={isAdmin} disabled={isSelf} onCheckedChange={setIsAdmin}>
              {t('users.platformAdministratorFullAccessTo')}
            </Checkbox>
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={save.isPending || (!user && username.trim() === '') || passwordUnacceptable}
            >
              {user ? t('common.save') : t('common.create')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
