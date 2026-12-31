import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ChannelSettingsDialog } from '../channels/ChannelSettingsDialog';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Gives a catalog another name. What it holds and its market are changed on their own. */
export const CatalogNameDialog = ({
  catalog,
  onClose
}: {
  catalog: Catalog;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(catalog.label);
  const save = useMutation({
    mutationFn: () => api.catalogs.update({ workspace, catalog: catalog.code, label }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['catalogs'] });
      onClose();
    }
  });
  return (
    <ChannelSettingsDialog
      title={t('catalogs.edit')}
      description={t('catalogs.editText')}
      error={save.error}
      disabled={save.isPending || label.trim() === ''}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <Field>
        <FieldLabel>{t('common.name')}</FieldLabel>
        <Input required value={label} onChange={event => setLabel(event.target.value)} />
      </Field>
    </ChannelSettingsDialog>
  );
};
