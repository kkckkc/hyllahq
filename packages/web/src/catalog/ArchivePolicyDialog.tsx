import { MAX_DELETE_AFTER_MONTHS } from '@hyllahq/api-types/archiveContract';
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Sets how long a released record stays archived before it may be deleted. */
export const PolicyDialog = ({ months, onClose }: { months: number; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const [value, setValue] = useState(String(months));
  const save = useMutation({
    mutationFn: () => api.archive.setPolicy({ workspace, delete_after_months: Number(value) }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['archived', workspace] });
      onClose();
    }
  });

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('archive.policy')}</DialogTitle>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <DialogBody>
            <Field>
              <FieldLabel>{t('archive.policyMonths')}</FieldLabel>
              <Input
                type="number"
                required
                step={1}
                min={0}
                max={MAX_DELETE_AFTER_MONTHS}
                value={value}
                onChange={event => setValue(event.target.value)}
              />
            </Field>
            {save.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t('common.save')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
