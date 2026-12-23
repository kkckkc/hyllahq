import { scopeChoices, scopeFromId, scopeId, sharedScope } from '../catalog/contentScope';
import { t } from '../i18n/i18n';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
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
  const [catalog, setCatalog] = useState('');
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
        ...(catalog === '' ? {} : { catalog }),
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
            {(catalogs.data ?? []).length > 0 && (
              <Field>
                <FieldLabel>{t('common.records')}</FieldLabel>
                <select
                  className={styles.select}
                  value={catalog}
                  onChange={event => setCatalog(event.target.value)}
                >
                  <option value="">{t('common.allRecords')}</option>
                  {(catalogs.data ?? []).map(entry => (
                    <option key={entry.code} value={entry.code}>
                      {t('transfers.in', { entry: entry.label })}
                    </option>
                  ))}
                </select>
              </Field>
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
              disabled={start.isPending || chosenAttributes.length === 0}
            >
              {t('transfers.startExport')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
