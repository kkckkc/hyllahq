import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api, markSessionChanged, withSessionLock } from '../lib/apiClient';
import { devKeyHeaders } from './devQueries';
import { notifyDevUserSwitch } from './devUserSwitchEvents';

const usersQueryKey = ['dev', 'users'];
let tabKey: string | undefined;

export const DevUserSwitcher = ({
  currentUserId,
  onClose
}: {
  currentUserId: string;
  onClose: () => void;
}) => {
  const [key, setKey] = useState(tabKey);
  const [enteredKey, setEnteredKey] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const users = useQuery({
    queryKey: usersQueryKey,
    queryFn: () => api.dev.listUsers({ headers: devKeyHeaders(key ?? '') }),
    enabled: key !== undefined,
    retry: false
  });
  const unlock = useMutation({
    mutationFn: (candidate: string) => api.dev.listUsers({ headers: devKeyHeaders(candidate) }),
    onSuccess: (availableUsers, candidate) => {
      tabKey = candidate;
      queryClient.setQueryData(usersQueryKey, availableUsers);
      setKey(candidate);
      setEnteredKey('');
    }
  });
  const switchUser = useMutation({
    mutationFn: (selectedUser: string) =>
      withSessionLock(async () => {
        await api.dev.switchUser({
          headers: devKeyHeaders(key ?? ''),
          body: { userId: selectedUser }
        });
        markSessionChanged();
        notifyDevUserSwitch();
      })
  });

  const unlocked = key !== undefined && users.isSuccess;
  const checkingKey = key !== undefined && users.isPending;
  const error = unlock.error ?? switchUser.error ?? users.error;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (unlocked && userId) switchUser.mutate(userId);
    else if (!checkingKey && enteredKey.trim()) unlock.mutate(enteredKey.trim());
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('common.switchUserDev')}</DialogTitle>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {unlocked ? (
              <Field>
                <FieldLabel>{t('common.user')}</FieldLabel>
                <Select value={userId} onValueChange={setUserId}>
                  <SelectTrigger placeholder={t('dev.chooseAUser')} />
                  <SelectContent>
                    {users.data.map(user => (
                      <SelectItem
                        key={user.id}
                        value={user.id}
                        disabled={!user.is_active || user.id === currentUserId}
                      >
                        {user.display_name} ({user.username})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : checkingKey ? (
              <p role="status">{t('dev.checkingDeveloperKey')}</p>
            ) : (
              <Field>
                <FieldLabel>{t('dev.developerKey')}</FieldLabel>
                <Input
                  required
                  type="password"
                  autoComplete="off"
                  value={enteredKey}
                  onChange={event => setEnteredKey(event.target.value)}
                />
              </Field>
            )}
            {error && (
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
              disabled={
                unlocked
                  ? !userId || switchUser.isPending
                  : checkingKey || !enteredKey.trim() || unlock.isPending
              }
            >
              {unlocked ? t('dev.switchUser') : t('dev.unlock')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
