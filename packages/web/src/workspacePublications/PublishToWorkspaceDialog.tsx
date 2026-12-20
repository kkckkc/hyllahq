import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type { WorkspacePublication } from '@hyllahq/api-types/workspacePublicationsContract';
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
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Radio, RadioGroup } from '@hyllahq/components/RadioGroup';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { canAddTo, withSelection } from './publicationFormat';
import { publicationsKey, publicationsQuery } from './publicationQueries';
import styles from './SharedWorkspaces.module.css';

/** The most records the API withdraws or reinstates in one call. */
const MAX_RECORD_IDS = 1000;

type Mode = 'add' | 'replace' | 'withdraw';

/** Offers the selected records to a workspace, or changes what is published to one. */
export const PublishToWorkspaceDialog = ({
  selection,
  selectionLabel,
  onClose
}: {
  selection: BulkSelection;
  selectionLabel: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const navigate = useNavigate();
  const targetId = useId();
  const modeId = useId();
  const publications = useQuery(publicationsQuery(workspace));
  // Until one is chosen, the first publication is, or a new one when there is none
  const [chosen, setChosen] = useState<string>();
  const existing =
    chosen === ''
      ? undefined
      : ((publications.data ?? []).find(item => item.id === chosen) ?? publications.data?.[0]);
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Mode>('add');

  const addable = existing !== undefined && canAddTo(existing.selections, selection);
  const withdrawable = selection.ids !== undefined && selection.ids.length <= MAX_RECORD_IDS;
  const mode: Mode =
    (picked === 'add' && !addable) || (picked === 'withdraw' && !withdrawable) ? 'replace' : picked;

  const change = async (publication: WorkspacePublication) => {
    const { publications: publicationsApi } = api;
    const key = { workspace, id: publication.id };
    if (mode === 'withdraw') {
      await publicationsApi.withdraw({ ...key, record_ids: selection.ids ?? [] });
      return;
    }
    // Choosing a record that was withdrawn publishes it again
    const held = new Set(publication.withdrawn.map(record => record.id));
    const again = (selection.ids ?? []).filter(id => held.has(id)).slice(0, MAX_RECORD_IDS);
    if (again.length > 0) await publicationsApi.reinstate({ ...key, record_ids: again });
    await publicationsApi.update({
      ...key,
      name: publication.name,
      selections: withSelection(publication.selections, selection, mode)
    });
  };

  const save = useMutation({
    mutationFn: async () => {
      if (existing) await change(existing);
      else {
        await api.publications.create({
          workspace,
          target_workspace: target.trim(),
          name,
          selections: [selection]
        });
      }
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: publicationsKey(workspace) });
      await navigate({ to: '/$workspace/settings/shared-workspaces', params: { workspace } });
    }
  });
  const error = publications.error ?? save.error;

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('workspacePublications.publishToWorkspace')}</DialogTitle>
          <DialogDescription>
            {selectionLabel}. {t('workspacePublications.savedHelp')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <DialogBody>
            {error && (
              <p className={styles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
            {(publications.data?.length ?? 0) > 0 && (
              <div>
                <label htmlFor={targetId}>{t('workspacePublications.publishTo')}</label>
                <select
                  id={targetId}
                  className={styles.select}
                  value={existing?.id ?? ''}
                  onChange={event => setChosen(event.target.value)}
                >
                  {publications.data?.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.target_workspace})
                    </option>
                  ))}
                  <option value="">{t('workspacePublications.anotherWorkspace')}</option>
                </select>
              </div>
            )}
            {existing ? (
              <div>
                <p id={modeId}>{t('workspacePublications.whatToDo')}</p>
                <RadioGroup
                  aria-labelledby={modeId}
                  value={mode}
                  onValueChange={value => setPicked(value as Mode)}
                >
                  <Radio value="add" disabled={!addable}>
                    {t('workspacePublications.add')}
                  </Radio>
                  <Radio value="replace">{t('workspacePublications.replace')}</Radio>
                  <Radio value="withdraw" disabled={!withdrawable}>
                    {t('workspacePublications.withdraw')}
                  </Radio>
                </RadioGroup>
                {mode === 'withdraw' && (
                  <p className={styles.muted}>{t('workspacePublications.withdrawHelp')}</p>
                )}
              </div>
            ) : (
              <>
                <Field>
                  <FieldLabel>{t('common.name')}</FieldLabel>
                  <Input
                    required
                    maxLength={200}
                    value={name}
                    onChange={event => setName(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('workspacePublications.workspaceId')}</FieldLabel>
                  <Input
                    required
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={40}
                    value={target}
                    onChange={event => setTarget(event.target.value)}
                  />
                  <FieldDescription>{t('workspacePublications.workspaceIdHelp')}</FieldDescription>
                </Field>
              </>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={publications.isPending || save.isPending}>
              {t('common.save')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
