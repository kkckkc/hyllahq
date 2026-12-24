import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import {
  BATTERY_CATEGORIES,
  type BatteryCategory,
  type BatteryTemplateInput
} from '@hyllahq/api-types/passportContract';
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
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { ModelReport } from '../modelTransfer/ModelReport';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';

const CATEGORY_LABELS: Record<BatteryCategory, string> = {
  get ev() {
    return t('channels.batteryEv');
  },
  get lmt() {
    return t('channels.batteryLmt');
  },
  get industrial() {
    return t('channels.batteryIndustrial');
  }
};

const toggled = <T,>(list: readonly T[], item: T, on: boolean) =>
  on ? [...list, item] : list.filter(other => other !== item);

/** The preview is below the choices, out of sight, and is to be seen before it is created. */
const showPreview = (preview: HTMLElement | null) => preview?.scrollIntoView();

/** Creates a passport channel for batteries, with its attributes, families and requirements. */
export const PassportTemplateDialog = ({
  locales,
  catalogs,
  onClose
}: {
  locales: Locale[];
  catalogs: Catalog[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const id = useId();
  const types = useQuery(entityTypesQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  // A plugin's types cannot get families from a template
  const typeList = (types.data ?? []).filter(type => type.plugin === null);
  const [typeCode, setTypeCode] = useState<string | null>(null);
  const [categories, setCategories] = useState<BatteryCategory[]>([]);
  const [label, setLabel] = useState(() => t('channels.batteryPassport'));
  const { code, setCode, locked } = useCodeDraft(label);
  const [catalog, setCatalog] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [gtin, setGtin] = useState('');
  const [restricted, setRestricted] = useState(true);

  const input: BatteryTemplateInput = {
    workspace,
    entity_type: typeCode ?? typeList[0]?.code ?? '',
    categories,
    channel: {
      code,
      label,
      catalog_code: catalog === '' ? null : catalog,
      locale_codes: selected
    },
    gtin_attribute: gtin === '' ? null : gtin,
    include_restricted: restricted
  };

  const preview = useMutation({
    mutationFn: async (previewed: BatteryTemplateInput) => ({
      input: previewed,
      report: await api.passportTemplates.previewBattery(previewed)
    })
  });
  // A preview is only of the choices it was made for
  const previewed =
    preview.data && JSON.stringify(preview.data.input) === JSON.stringify(input)
      ? preview.data
      : null;
  const apply = useMutation({
    mutationFn: ({ input, report }: NonNullable<typeof previewed>) =>
      api.passportTemplates.applyBattery({ ...input, plan_hash: report.plan_hash }),
    onSuccess: async (result, { input }) => {
      if (result.applied) {
        // The model is behind most of what the app holds
        await queryClient.invalidateQueries();
        onClose();
      } else await preview.mutateAsync(input);
    }
  });
  const ready = previewed !== null && previewed.report.problems.length === 0;
  const pending = preview.isPending || apply.isPending;
  const failure = types.error ?? attributes.error ?? apply.error ?? preview.error;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (ready) apply.mutate(previewed);
    else {
      apply.reset();
      preview.mutate(input);
    }
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={styles.wide}>
        <DialogHeader>
          <DialogTitle>{t('channels.newBatteryPassport')}</DialogTitle>
          <DialogDescription>{t('channels.batteryPassportDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <p className={styles.muted}>{t('channels.batteryPassportLimits')}</p>
            <Field>
              <FieldLabel htmlFor={`${id}-type`}>{t('common.entityType')}</FieldLabel>
              <select
                id={`${id}-type`}
                required
                className={styles.select}
                value={input.entity_type}
                onChange={event => setTypeCode(event.target.value)}
              >
                {typeList.map(type => (
                  <option key={type.id} value={type.code}>
                    {type.label}
                  </option>
                ))}
              </select>
            </Field>
            <Fieldset>
              <FieldsetLegend>{t('channels.batteryCategories')}</FieldsetLegend>
              <div className={styles.checks}>
                {BATTERY_CATEGORIES.map(category => (
                  <label key={category} className={styles.inline}>
                    <input
                      type="checkbox"
                      checked={categories.includes(category)}
                      onChange={event =>
                        setCategories(toggled(categories, category, event.target.checked))
                      }
                    />
                    {CATEGORY_LABELS[category]}
                  </label>
                ))}
              </div>
              <span className={styles.muted}>{t('channels.batteryCategoriesHint')}</span>
            </Fieldset>
            <label className={styles.inline}>
              <input
                type="checkbox"
                aria-describedby={`${id}-restricted-hint`}
                checked={restricted}
                onChange={event => setRestricted(event.target.checked)}
              />
              {t('channels.batteryRestricted')}
            </label>
            <span id={`${id}-restricted-hint`} className={styles.muted}>
              {t('channels.batteryRestrictedHint')}
            </span>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={200}
                value={label}
                onChange={event => setLabel(event.target.value)}
              />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Field>
              <FieldLabel optional htmlFor={`${id}-catalog`}>
                {t('common.catalog')}
              </FieldLabel>
              <select
                id={`${id}-catalog`}
                aria-describedby={`${id}-catalog-hint`}
                className={styles.select}
                value={catalog}
                onChange={event => setCatalog(event.target.value)}
              >
                <option value="">{t('channels.nonePublishesTheWholeWorkspace')}</option>
                {catalogs.map(({ code, label }) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
              <FieldDescription id={`${id}-catalog-hint`}>
                {t('channels.batteryCatalogHint')}
              </FieldDescription>
            </Field>
            <Fieldset>
              <FieldsetLegend>{t('common.locales')}</FieldsetLegend>
              <div className={styles.checks}>
                {locales.length === 0 && (
                  <span className={styles.muted}>{t('channels.addLocalesFirst')}</span>
                )}
                {locales
                  .filter(locale => locale.enabled)
                  .map(locale => (
                    <label key={locale.code} className={styles.inline}>
                      <input
                        type="checkbox"
                        checked={selected.includes(locale.code)}
                        onChange={event =>
                          setSelected(toggled(selected, locale.code, event.target.checked))
                        }
                      />
                      {locale.label}
                    </label>
                  ))}
              </div>
            </Fieldset>
            <Field>
              <FieldLabel optional htmlFor={`${id}-gtin`}>
                {t('channels.linkGtin')}
              </FieldLabel>
              <select
                id={`${id}-gtin`}
                aria-describedby={`${id}-gtin-hint`}
                className={styles.select}
                value={gtin}
                onChange={event => setGtin(event.target.value)}
              >
                <option value="">{t('channels.linkNone')}</option>
                {(attributes.data ?? [])
                  .filter(
                    attribute =>
                      attribute.type === 'text' && !attribute.scopable && !attribute.localizable
                  )
                  .map(attribute => (
                    <option key={attribute.id} value={attribute.code}>
                      {attribute.label}
                    </option>
                  ))}
              </select>
              <FieldDescription id={`${id}-gtin-hint`}>
                {t('channels.digitalLinkHint')}
              </FieldDescription>
            </Field>
            {previewed && (
              <section
                ref={showPreview}
                className={styles.releases}
                aria-label={t('common.preview')}
              >
                {apply.data && !apply.data.applied && (
                  <p className={dialogStyles.error} role="alert">
                    {t('modelTransfer.nothingWasImportedAsThe')}
                  </p>
                )}
                <ModelReport
                  report={{
                    ...previewed.report,
                    // What else the workspace has is not affected
                    changes: previewed.report.changes.filter(change => change.action !== 'remove')
                  }}
                  problemsTitle={t('channels.batteryPassportProblems')}
                />
              </section>
            )}
            {failure && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(failure)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                pending || categories.length === 0 || code === '' || input.entity_type === ''
              }
            >
              {ready ? t('common.create') : t('common.preview')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
