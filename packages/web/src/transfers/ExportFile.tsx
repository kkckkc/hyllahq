import { scopeChoices, scopeFromId, scopeId, sharedScope } from '../catalog/contentScope';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import { type RecordFilter, searchableFilter } from '@hyllahq/api-types/recordFilter';
import type { TransferRun } from '@hyllahq/api-types/transfersContract';
import { Button } from '@hyllahq/components/Button';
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
export const ExportFile = ({
  initial,
  onStarted
}: {
  /** What the record list showed when the export was asked for there */
  initial?: { entityTypeId: string; filter: RecordFilter } | undefined;
  onStarted: (run: TransferRun) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  // Null until the user changes it: every attribute and enabled locale
  const [attributeIds, setAttributeIds] = useState<string[] | null>(null);
  const [localeCodes, setLocaleCodes] = useState<string[] | null>(null);
  const types = useQuery(entityTypesQuery(workspace));
  const views = useQuery({
    queryKey: ['saved-views', workspace, 'every-type'],
    queryFn: () => api.savedViews.list({ workspace })
  });
  /** '' for all records, `catalog:` or `view:` with which one, or `filter` */
  const [records, setRecords] = useState(initial ? 'filter' : '');
  const [pickedType, setPickedType] = useState(initial?.entityTypeId);
  const view = views.data?.find(one => records === `view:${one.id}`);
  const typeId = view?.entity_type_id ?? pickedType ?? types.data?.[0]?.id ?? '';
  const byFilter = records === 'filter';
  const criteria = useCriteria({
    of: `${records}|${typeId}`,
    filter:
      view?.record_filter ?? (typeId === initial?.entityTypeId ? initial.filter : NO_CRITERIA),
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
    enabled: matching,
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
    <form className={styles.form} aria-label={t('transfers.exportCsv')} onSubmit={submit}>
      <p className={styles.muted}>{t('transfers.oneRowPerRecordOne')}</p>
      <Field>
        <FieldLabel>{t('common.records')}</FieldLabel>
        <ChoiceSelect
          label={t('common.records')}
          value={records}
          items={[
            { value: '', label: t('common.allRecords') },
            ...(catalogs.data ?? []).map(entry => ({
              value: `catalog:${entry.code}`,
              label: t('transfers.in', { entry: entry.label })
            })),
            { value: 'filter', label: t('transfers.matchingFilter') },
            ...(views.data ?? []).map(one => ({
              value: `view:${one.id}`,
              label: t('transfers.savedView', { view: one.name })
            }))
          ]}
          onChange={setRecords}
        />
      </Field>
      {byFilter && (
        <Field>
          <FieldLabel>{t('categories.ruleRecordType')}</FieldLabel>
          <ChoiceSelect
            label={t('categories.ruleRecordType')}
            value={typeId}
            items={(types.data ?? []).map(type => ({ value: type.id, label: type.label }))}
            onChange={setPickedType}
          />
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
                  setAttributeIds(toggle(chosenAttributes, attribute.id, event.target.checked))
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
          <ChoiceSelect
            label={t('transfers.valuesFor')}
            value={scopeId(scope)}
            items={scopes}
            onChange={id => setScope(scopeFromId(id))}
          />
        </Field>
      )}
      <Field>
        <FieldLabel>{t('transfers.identifierColumnOptionalEG')}</FieldLabel>
        <IdentifierSystemSelect
          label={t('transfers.identifierColumnOptionalEG')}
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
      <div>
        <Button
          type="submit"
          disabled={
            start.isPending ||
            chosenAttributes.length === 0 ||
            criteria.unfinished ||
            (byFilter && !matching)
          }
        >
          {t('transfers.startExport')}
        </Button>
      </div>
    </form>
  );
};
