import { scopeChoices, scopeFromId, scopeId, sharedScope } from '../catalog/contentScope';
import { t } from '../i18n/i18n';
import { searchableFilter } from '@hyllahq/api-types/recordFilter';
import type { TransferRun } from '@hyllahq/api-types/transfersContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { CriteriaField } from '../criteria/CriteriaField';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { IdentifierSystemSelect } from '../entities/IdentifierSystemSelect';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { transfersKey } from './transferQueries';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Starts an export of the values of the records, one row per record. */
export const ExportDialog = ({
  open,
  onClose,
  onStarted
}: {
  open: boolean;
  onClose: () => void;
  onStarted: (run: TransferRun) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery({ ...attributesQuery(workspace), enabled: open });
  const locales = useQuery({ ...localesQuery(workspace), enabled: open });
  const catalogs = useQuery({ ...catalogsQuery(workspace), enabled: open });
  const channels = useQuery({ ...channelsQuery(workspace), enabled: open });
  // Null until the user changes it: every attribute and enabled locale
  const [attributeIds, setAttributeIds] = useState<string[] | null>(null);
  const [localeCodes, setLocaleCodes] = useState<string[] | null>(null);
  const types = useQuery({ ...entityTypesQuery(workspace), enabled: open });
  const views = useQuery({
    queryKey: ['saved-views', workspace, 'every-type'],
    queryFn: () => api.savedViews.list({ workspace }),
    enabled: open
  });
  /** '' for all records, `catalog:` or `view:` with which one, or `filter` */
  const [records, setRecords] = useState('');
  const [pickedType, setPickedType] = useState<string>();
  const view = views.data?.find(one => records === `view:${one.id}`);
  const typeId = view?.entity_type_id ?? pickedType ?? types.data?.[0]?.id ?? '';
  const byFilter = records === 'filter';
  const criteria = useCriteria({
    of: `${records}|${typeId}`,
    filter: view?.record_filter ?? NO_CRITERIA,
    editing: byFilter
  });
  const matching = (view !== undefined || byFilter) && typeId !== '';
  const matches = useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'export-count', typeId, criteria.counted],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: typeId,
        record_filter: JSON.stringify(searchableFilter(criteria.counted)),
        limit: 1
      }),
    select: page => page.total,
    enabled: open && matching,
    placeholderData: keepPreviousData,
    retry: false
  });
  const [scope, setScope] = useState(sharedScope);
  const [system, setSystem] = useState('');

  const scopes = scopeChoices(catalogs.data ?? [], channels.data ?? []);
  const available = (attributes.data ?? []).filter(attribute => !attribute.archived);
  const enabledLocales = (locales.data ?? []).filter(locale => locale.enabled);
  const chosenAttributes = attributeIds ?? available.map(attribute => attribute.id);
  const chosenLocales = localeCodes ?? enabledLocales.map(locale => locale.code);

  const start = useMutation({
    mutationFn: () =>
      api.transfers.exports.start({
        workspace,
        attribute_ids: chosenAttributes,
        locales: chosenLocales.length > 0 ? chosenLocales : ['*'],
        content_catalog: scope.catalog,
        channel: scope.channel,
        ...(records.startsWith('catalog:') ? { catalog: records.slice('catalog:'.length) } : {}),
        ...(matching
          ? {
              selection: {
                entity_type_id: typeId,
                ...(view && criteria.draft === null
                  ? { view_id: view.id }
                  : { record_filter: criteria.filter })
              }
            }
          : {}),
        ...(system === '' ? {} : { identifier_system: system })
      }),
    onSuccess: run => {
      queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
      onStarted(run);
    }
  });

  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...list, value] : list.filter(item => item !== value);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    start.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={next => !next && onClose()}>
      <DialogContent>
        <DialogForm onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('transfers.exportCsv')}</DialogTitle>
            <DialogDescription>{t('transfers.oneRowPerRecordOne')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.records')}</FieldLabel>
              <select
                className={styles.select}
                aria-label={t('common.records')}
                value={records}
                onChange={event => setRecords(event.target.value)}
              >
                <option value="">{t('common.allRecords')}</option>
                {(catalogs.data ?? []).map(entry => (
                  <option key={entry.code} value={`catalog:${entry.code}`}>
                    {t('transfers.in', { entry: entry.label })}
                  </option>
                ))}
                <option value="filter">{t('transfers.matchingFilter')}</option>
                {(views.data ?? []).map(one => (
                  <option key={one.id} value={`view:${one.id}`}>
                    {t('transfers.savedView', { view: one.name })}
                  </option>
                ))}
              </select>
            </Field>
            {byFilter && (
              <Field>
                <FieldLabel>{t('categories.ruleRecordType')}</FieldLabel>
                <select
                  className={styles.select}
                  aria-label={t('categories.ruleRecordType')}
                  value={typeId}
                  onChange={event => setPickedType(event.target.value)}
                >
                  {(types.data ?? []).map(type => (
                    <option key={type.id} value={type.id}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {matching && (
              <>
                <CriteriaField entityTypeId={typeId} criteria={criteria} view={view?.name} />
                {matches.error ? (
                  <p className={styles.error} role="alert">
                    {errorMessage(matches.error)}
                  </p>
                ) : (
                  <p className={styles.muted} role="status">
                    {matches.data !== undefined && t('transfers.matches', { count: matches.data })}
                  </p>
                )}
              </>
            )}
            <Fieldset>
              <FieldsetLegend>{t('common.attributes')}</FieldsetLegend>
              <div className={styles.checkList}>
                {available.map(attribute => (
                  <label key={attribute.id} className={styles.inline}>
                    <input
                      type="checkbox"
                      checked={chosenAttributes.includes(attribute.id)}
                      onChange={event =>
                        setAttributeIds(
                          toggle(chosenAttributes, attribute.id, event.target.checked)
                        )
                      }
                    />
                    {attribute.label} <span className={styles.mono}>{attribute.code}</span>
                  </label>
                ))}
              </div>
            </Fieldset>
            <Fieldset>
              <FieldsetLegend>{t('transfers.localesOfLocalizableAttributes')}</FieldsetLegend>
              <div className={styles.checks}>
                {enabledLocales.length === 0 && (
                  <span className={styles.muted}>{t('transfers.noLocales')}</span>
                )}
                {enabledLocales.map(locale => (
                  <label key={locale.code} className={styles.inline}>
                    <input
                      type="checkbox"
                      checked={chosenLocales.includes(locale.code)}
                      onChange={event =>
                        setLocaleCodes(toggle(chosenLocales, locale.code, event.target.checked))
                      }
                    />
                    {locale.label}
                  </label>
                ))}
              </div>
            </Fieldset>
            {scopes.length > 1 && (
              <Field>
                <FieldLabel>{t('transfers.valuesFor')}</FieldLabel>
                <select
                  className={styles.select}
                  value={scopeId(scope)}
                  onChange={event => setScope(scopeFromId(event.target.value))}
                >
                  {scopes.map(choice => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field>
              <FieldLabel>{t('transfers.identifierColumnOptionalEG')}</FieldLabel>
              <IdentifierSystemSelect
                className={styles.select}
                aria-label={t('transfers.identifierColumnOptionalEG')}
                value={system}
                placeholder={t('transfers.noIdentifierColumn')}
                onChange={setSystem}
              />
            </Field>
            {start.error && (
              <p className={styles.error} role="alert">
                {errorMessage(start.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                start.isPending ||
                chosenAttributes.length === 0 ||
                criteria.unfinished ||
                (byFilter && !matching)
              }
            >
              {t('transfers.startExport')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
