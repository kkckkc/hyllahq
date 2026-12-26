import { fromFlatFilter } from '@hyllahq/api-types/recordFilterConversion';
import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import type {
  PublicationSelectionInput,
  WorkspacePublication
} from '@hyllahq/api-types/workspacePublicationsContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Radio, RadioGroup } from '@hyllahq/components/RadioGroup';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { workspacesQuery } from '../auth/workspaceAccess';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { canAddTo, isByCriteria, withSelection } from './publicationFormat';
import { publicationsKey, publicationsQuery } from './publicationQueries';
import styles from './SharedWorkspaces.module.css';

/** The most records the API withdraws or reinstates in one call. */
const MAX_RECORD_IDS = 1000;

type Mode = 'add' | 'replace' | 'withdraw';

/** How many records the selection would publish now, and what comes along with them. */
const SelectionCounts = ({ selection }: { selection: PublicationSelectionInput }) => {
  const workspace = useWorkspaceId();
  const preview = useQuery({
    queryKey: [...publicationsKey(workspace), 'preview-selection', selection],
    queryFn: () => api.publications.previewSelection({ workspace, selection }),
    // It is of the records as they are now
    gcTime: 0,
    staleTime: 0,
    retry: false
  });
  const { data } = preview;
  if (preview.error) {
    return (
      <p className={styles.error} role="alert">
        {errorMessage(preview.error)}
      </p>
    );
  }
  return (
    <div role="status">
      {data === undefined ? (
        <p className={styles.muted}>{t('common.loading')}</p>
      ) : (
        <>
          <p>
            {selection.ids === undefined
              ? t('workspacePublications.matchesNow', { count: data.matched })
              : t('workspacePublications.namedNow', { count: data.matched })}{' '}
            {data.not_active > 0 &&
              t('workspacePublications.notActive', { count: data.not_active })}
          </p>
          <ul className={styles.list}>
            <li>{t('workspacePublications.relatives', { total: data.variant_relatives })}</li>
            {data.referenced !== null && (
              <li>{t('workspacePublications.referencedRecords', { total: data.referenced })}</li>
            )}
          </ul>
          {data.referenced === null && (
            <p className={styles.muted}>{t('workspacePublications.countedLater')}</p>
          )}
        </>
      )}
    </div>
  );
};

/**
 * Offers the records that match the search of a list, or those ticked in it, to a workspace, or
 * changes what is published to one.
 */
export const PublishToWorkspaceDialog = ({
  entityTypeId,
  filter,
  view,
  ids,
  onClose
}: {
  entityTypeId: string;
  /** What the list is narrowed to; undefined when that cannot be saved */
  filter: EntitySearchFilterInput | undefined;
  /** The saved view that the list shows unchanged */
  view: SavedView | undefined;
  /** The records ticked in the list */
  ids: readonly string[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const navigate = useNavigate();
  const modeId = useId();
  const scopeId = useId();
  const publications = useQuery(publicationsQuery(workspace));
  const workspaces = useQuery(workspacesQuery);
  // Until one is chosen, the first publication is, or a new one when there is none
  const [chosen, setChosen] = useState<string>();
  const existing =
    chosen === ''
      ? undefined
      : ((publications.data ?? []).find(item => item.id === chosen) ?? publications.data?.[0]);
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Mode>('add');
  // An unfiltered list says nothing about what to publish, so there the ticked records are meant
  const narrowed = filter !== undefined && Object.keys(filter).length > 0;
  const [scope, setScope] = useState<'search' | 'selected'>(
    ids.length > 0 && !narrowed ? 'selected' : 'search'
  );
  const [withdraws, setWithdraws] = useState<boolean>();
  // Only a view that everybody can see is followed
  const followed = view?.visibility === 'workspace' ? view : undefined;
  const selection: PublicationSelectionInput =
    scope === 'selected' || filter === undefined
      ? { entity_type_id: entityTypeId, ids: [...ids] }
      : followed
        ? { entity_type_id: entityTypeId, view_id: followed.id }
        : { entity_type_id: entityTypeId, filter };
  const byCriteria = isByCriteria(selection);

  // Workspaces that can still receive an offer: not this one, and not one it already publishes to
  const taken = new Set((publications.data ?? []).map(item => item.target_workspace));
  const targets = (workspaces.data ?? []).filter(
    item => item.id !== workspace && !taken.has(item.id)
  );

  const addable = existing !== undefined && canAddTo(existing.selections, selection);
  const replaces = existing?.selections.some(one => one.entity_type_id === entityTypeId);
  const withdrawable = selection.ids !== undefined && selection.ids.length <= MAX_RECORD_IDS;
  const withdrawUnmatched = withdraws ?? existing?.withdraw_unmatched ?? false;
  const mode: Mode =
    byCriteria || (picked === 'add' && !addable) || (picked === 'withdraw' && !withdrawable)
      ? 'replace'
      : picked;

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
      selections: withSelection(publication.selections, selection, mode),
      ...(byCriteria ? { withdraw_unmatched: withdrawUnmatched } : {})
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
          selections: [selection],
          withdraw_unmatched: byCriteria && withdrawUnmatched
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
          <DialogDescription>{t('workspacePublications.savedHelp')}</DialogDescription>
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
            <div>
              <p id={scopeId}>{t('workspacePublications.whatToPublish')}</p>
              <RadioGroup
                aria-labelledby={scopeId}
                value={byCriteria ? 'search' : 'selected'}
                onValueChange={value => setScope(value as 'search' | 'selected')}
              >
                {filter !== undefined && (
                  <Radio value="search">
                    {followed
                      ? t('workspacePublications.byView', { view: followed.name })
                      : t('workspacePublications.bySearch')}
                  </Radio>
                )}
                {ids.length > 0 && (
                  <Radio value="selected">
                    {t('workspacePublications.onlySelected', { count: ids.length })}
                  </Radio>
                )}
              </RadioGroup>
              {byCriteria && filter !== undefined && (
                <>
                  <p>
                    <CriteriaSummary
                      criteria={{
                        entity_type_id: entityTypeId,
                        record_filter: fromFlatFilter(filter).record_filter
                      }}
                    />
                  </p>
                  <p className={styles.muted}>
                    {followed
                      ? t('workspacePublications.byViewHelp')
                      : t('workspacePublications.bySearchHelp')}
                  </p>
                </>
              )}
              {mode !== 'withdraw' && <SelectionCounts selection={selection} />}
            </div>
            {(publications.data?.length ?? 0) > 0 && (
              <Field>
                <FieldLabel>{t('workspacePublications.publishTo')}</FieldLabel>
                <ChoiceSelect
                  label={t('workspacePublications.publishTo')}
                  value={existing?.id ?? ''}
                  items={[
                    ...(publications.data ?? []).map(item => ({
                      value: item.id,
                      label: `${item.name} (${item.target_workspace})`
                    })),
                    { value: '', label: t('workspacePublications.anotherWorkspace') }
                  ]}
                  onChange={setChosen}
                />
              </Field>
            )}
            {existing && byCriteria && replaces && <p>{t('workspacePublications.replacesType')}</p>}
            {existing && !byCriteria && (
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
            )}
            {!existing && (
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
                  <FieldLabel>{t('workspacePublications.targetWorkspace')}</FieldLabel>
                  {targets.length > 0 ? (
                    <ChoiceSelect
                      label={t('workspacePublications.targetWorkspace')}
                      value={target}
                      items={[
                        { value: '', label: t('workspacePublications.chooseWorkspace') },
                        ...targets.map(item => ({
                          value: item.id,
                          label: `${item.name} (${item.id})`
                        }))
                      ]}
                      onChange={setTarget}
                    />
                  ) : (
                    <p className={styles.muted}>{t('workspacePublications.noWorkspaces')}</p>
                  )}
                  <FieldDescription>{t('workspacePublications.workspaceIdHelp')}</FieldDescription>
                </Field>
              </>
            )}
            {byCriteria && filter !== undefined && (
              <div>
                <Checkbox checked={withdrawUnmatched} onCheckedChange={setWithdraws}>
                  {t('workspacePublications.withdrawUnmatched')}
                </Checkbox>
                <p className={styles.muted}>{t('workspacePublications.withdrawUnmatchedHelp')}</p>
              </div>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={publications.isPending || save.isPending || (!existing && target === '')}
            >
              {t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
