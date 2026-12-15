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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { rolesQuery } from '../members/roleQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';

export const ReleasePolicyDialog = ({ onClose }: { onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const queryKey = ['release-policy', workspace];
  const roles = useQuery(rolesQuery(workspace));
  const result = useQuery({ queryKey, queryFn: () => api.releases.policy.get({ workspace }) });
  const [role, setRole] = useState<string>();
  const [above, setAbove] = useState<string>();
  const selected = role ?? result.data?.role_id ?? '';
  const count = above ?? result.data?.above_products?.toString() ?? '';
  const save = useMutation({
    mutationFn: () =>
      api.releases.policy.set({
        workspace,
        policy:
          selected === ''
            ? null
            : {
                role_id: selected,
                above_products: count === '' ? null : Number(count)
              }
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey });
      onClose();
    }
  });
  const failure = result.error ?? roles.error ?? save.error;
  const eligible =
    roles.data?.filter(
      item => item.capabilities.includes('data.approve') && item.capabilities.includes('data.view')
    ) ?? [];
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('channels.publicationPolicy')}</DialogTitle>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <DialogBody>
            {failure && <p role="alert">{errorMessage(failure)}</p>}
            <Field>
              <FieldLabel>{t('channels.publicationApprover')}</FieldLabel>
              <select
                className={styles.select}
                value={selected}
                onChange={event => setRole(event.target.value)}
              >
                <option value="">{t('channels.disable')}</option>
                {eligible.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            {selected !== '' && (
              <Field>
                <FieldLabel>{t('channels.publicationThreshold')}</FieldLabel>
                <Input
                  type="number"
                  step={1}
                  min={0}
                  value={count}
                  placeholder={t('channels.publicationAlways')}
                  onChange={event => setAbove(event.target.value)}
                />
              </Field>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={
                result.isPending ||
                roles.isPending ||
                result.isError ||
                roles.isError ||
                save.isPending
              }
            >
              {t('common.save')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
