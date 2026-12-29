import { t } from '../i18n/i18n';
import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import {
  CHANNEL_TREE_ROLES,
  type Channel,
  type ChannelTreeRole,
  type SettingSource
} from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { LocaleChecks } from '../locales/LocaleChecks';
import { catalogCriteriaOf, draftsOf } from '../catalogs/catalogDraft';
import { isFinished } from '../categories/ruleDraft';
import { type ChannelConditionsDraft, ChannelConditionsField } from './ChannelConditions';
import { SettingSourceField } from './SettingSourceField';
import { ChannelFieldMappings, type MappingRow } from './ChannelFieldMappings';
import { ChannelContentGeneration, emptyContentGeneration } from './ChannelContentGeneration';
import { ChannelTemplates, type TemplateRow } from './ChannelTemplates';
import {
  cleanMappings,
  cleanTemplates,
  eligibleTrees,
  mappingDraft,
  mappingProblem,
  templateDraft,
  nextTreeLink,
  parseCurrencies,
  parseSyndicationLevel,
  TREE_ROLE_LABELS
} from './channelDraft';
import { passportQuery } from './passportQueries';
import styles from './ChannelsPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Creates a channel, or changes the name, locales and syndicated level of an existing one. */
export const ChannelDialog = ({
  channel,
  initialCatalog = null,
  locales,
  catalogs,
  trees,
  onClose
}: {
  /** Null to create a new channel */
  channel: Channel | null;
  /** The catalog a new channel starts in */
  initialCatalog?: string | null;
  locales: Locale[];
  catalogs: Catalog[];
  trees: CategoryTree[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [contentGeneration, setContentGeneration] = useState(
    channel?.content_generation ?? emptyContentGeneration
  );
  const generationChanged =
    contentGeneration !== (channel?.content_generation ?? emptyContentGeneration);
  const [label, setLabel] = useState(channel?.label ?? '');
  const [selected, setSelected] = useState<string[]>(channel?.locale_codes ?? []);
  const [catalogCode, setCatalogCode] = useState(
    (channel ? channel.catalog_code : initialCatalog) ?? ''
  );
  // A new channel follows its catalog until it is given its own
  const [localesFrom, setLocalesFrom] = useState<SettingSource>(channel?.locales_from ?? 'catalog');
  const [currenciesFrom, setCurrenciesFrom] = useState<SettingSource>(
    channel?.currencies_from ?? 'catalog'
  );
  const catalog = catalogs.find(candidate => candidate.code === catalogCode);
  const followsLocales = catalog !== undefined && localesFrom === 'catalog';
  const followsCurrencies = catalog !== undefined && currenciesFrom === 'catalog';
  // Rows get an id so that React can tell them apart while they are edited
  const [rows, setRows] = useState(() =>
    (channel?.category_trees ?? []).map(link => ({
      ...link,
      id: crypto.randomUUID()
    }))
  );
  const links = rows.map(({ tree_code, role }) => ({ tree_code, role }));
  // Null until they are edited, so that saving something else leaves the conditions alone
  const [changedConditions, setConditions] = useState<ChannelConditionsDraft | null>(null);
  const [savedConditions] = useState<ChannelConditionsDraft>(() => ({
    narrowed: Boolean(channel?.criteria),
    drafts: channel?.criteria ? draftsOf(channel.criteria) : null
  }));
  const conditions = changedConditions ?? savedConditions;
  const [requiresCategory, setRequiresCategory] = useState(channel?.requires_category ?? false);
  const [levelText, setLevelText] = useState(String(channel?.syndication_level ?? ''));
  const [currencyText, setCurrencyText] = useState((channel?.currency_codes ?? []).join(', '));
  const [mappingRows, setMappingRows] = useState<MappingRow[]>(() =>
    (channel?.attribute_mappings ?? []).map(mapping => ({
      ...mappingDraft(mapping),
      id: crypto.randomUUID()
    }))
  );
  const [templateRows, setTemplateRows] = useState<TemplateRow[]>(() =>
    (channel?.templates ?? []).map(template => ({
      ...templateDraft(template),
      id: crypto.randomUUID()
    }))
  );
  const attributes = useQuery(attributesQuery(workspace));
  const passport = useQuery({
    ...passportQuery(workspace, channel?.code ?? ''),
    enabled: channel !== null
  });
  const requiresHintId = useId();
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, channel?.code);
  const criteria = conditions.narrowed
    ? catalogCriteriaOf(conditions.drafts ?? [], attributes.data ?? [])
    : null;
  // Leaving out an unfinished condition would send more than was meant
  const conditionsReady =
    changedConditions === null ||
    criteria === null ||
    (criteria.length > 0 &&
      (conditions.drafts ?? []).every(draft => isFinished(draft, attributes.data ?? [])));
  const levelResult = parseSyndicationLevel(levelText);
  const level = levelResult.level;
  const currencies = parseCurrencies(followsCurrencies ? '' : currencyText);
  const localeCodes = new Set(locales.map(locale => locale.code));
  const mappings = cleanMappings(mappingRows, attributes.data ?? [], localeCodes);
  const templates = cleanTemplates(templateRows, localeCodes);
  const problem =
    levelResult.problem ??
    currencies.problem ??
    (attributes.data ? mappingProblem(mappingRows, templateRows, attributes.data) : null);
  // The locales of the channel, and any other that already has an override
  const overridden = new Set([
    ...(followsLocales ? catalog.locale_codes : selected),
    ...mappingRows.flatMap(row => Object.keys(row.maps)),
    ...templateRows.flatMap(row => Object.keys(row.texts))
  ]);
  const overrideLocales = locales.filter(locale => overridden.has(locale.code));
  const available = eligibleTrees(trees, catalogCode === '' ? null : catalogCode);
  const nextLink = nextTreeLink(
    links,
    available.map(tree => tree.code)
  );
  const changeRow = (id: string, change: Partial<(typeof links)[number]>) =>
    setRows(rows.map(row => (row.id === id ? { ...row, ...change } : row)));

  const save = useMutation({
    mutationFn: async () => {
      if (channel) {
        await api.channels.update({
          workspace,
          channel: channel.code,
          label,
          catalog_code: catalogCode === '' ? null : catalogCode,
          locale_codes: followsLocales ? null : selected,
          ...(changedConditions && { criteria }),
          category_trees: links,
          requires_category: requiresCategory,
          syndication_level: level,
          currency_codes: followsCurrencies ? null : currencies.codes,
          attribute_mappings: mappings,
          templates,
          ...(generationChanged && { content_generation: contentGeneration })
        });
        return;
      }
      await api.channels.create({
        workspace,
        code,
        label,
        catalog_code: catalogCode === '' ? null : catalogCode,
        locale_codes: followsLocales ? null : selected,
        criteria,
        category_trees: links,
        requires_category: requiresCategory,
        syndication_level: level,
        currency_codes: followsCurrencies ? null : currencies.codes,
        attribute_mappings: mappings,
        templates,
        content_generation: generationChanged ? contentGeneration : null
      });
    },
    onSuccess: async () => {
      // What a channel sends also decides its figures and what is asked of a record
      await Promise.all(
        [
          ['channels'],
          ['catalogs'],
          ['entities', 'search'],
          ['completeness'],
          ['home', workspace],
          ['channelIssues', workspace],
          ['values', workspace, 'readiness']
        ].map(queryKey => queryClient.invalidateQueries({ queryKey }))
      );
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{channel ? channel.label : t('channels.newChannel')}</DialogTitle>
          <DialogDescription>{t('channels.aChannelIsAPlace')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            {catalogs.length > 0 && (
              <Field>
                <FieldLabel>{t('common.catalog')}</FieldLabel>
                <select
                  aria-label={t('common.catalog')}
                  className={styles.select}
                  value={catalogCode}
                  onChange={event => setCatalogCode(event.target.value)}
                >
                  <option value="">{t('channels.nonePublishesTheWholeWorkspace')}</option>
                  {catalogs.map(catalog => (
                    <option key={catalog.code} value={catalog.code}>
                      {catalog.label} ({catalog.code})
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <ChannelConditionsField value={conditions} catalog={catalog} onChange={setConditions} />
            <Fieldset>
              <FieldsetLegend>{t('common.locales')}</FieldsetLegend>
              {catalog && (
                <SettingSourceField
                  label={t('common.locales')}
                  value={localesFrom}
                  ofCatalog={
                    catalog.locale_codes.length === 0
                      ? t('catalogs.notSet')
                      : catalog.locale_codes
                          .map(code => locales.find(locale => locale.code === code)?.label ?? code)
                          .join(', ')
                  }
                  onChange={source => {
                    setLocalesFrom(source);
                    if (selected.length === 0) setSelected(catalog.locale_codes);
                  }}
                />
              )}
              {!followsLocales && (
                <LocaleChecks
                  locales={locales}
                  selected={selected}
                  onChange={codes => {
                    setSelected(codes);
                    setLocalesFrom('channel');
                  }}
                />
              )}
            </Fieldset>
            <Fieldset>
              <FieldsetLegend>{t('common.categoryTrees')}</FieldsetLegend>
              <div className={styles.links}>
                {rows.length === 0 && (
                  <span className={styles.muted}>{t('channels.noCategoryTrees')}</span>
                )}
                {rows.map(link => (
                  <div key={link.id} className={styles.link}>
                    <select
                      aria-label={t('common.categoryTree')}
                      className={styles.select}
                      value={link.tree_code}
                      onChange={event => changeRow(link.id, { tree_code: event.target.value })}
                    >
                      {[
                        ...available,
                        ...trees.filter(
                          tree => tree.code === link.tree_code && !available.includes(tree)
                        )
                      ].map(tree => (
                        <option key={tree.code} value={tree.code}>
                          {tree.label}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={t('common.role')}
                      className={styles.select}
                      value={link.role}
                      onChange={event =>
                        changeRow(link.id, {
                          role: event.target.value as ChannelTreeRole
                        })
                      }
                    >
                      {CHANNEL_TREE_ROLES.map(role => (
                        <option key={role} value={role}>
                          {TREE_ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setRows(rows.filter(row => row.id !== link.id))}
                    >
                      {t('common.remove')}
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    disabled={nextLink === null}
                    onClick={() =>
                      nextLink && setRows([...rows, { ...nextLink, id: crypto.randomUUID() }])
                    }
                  >
                    {t('channels.addCategoryTree')}
                  </Button>
                </div>
                <label className={styles.inline}>
                  <input
                    type="checkbox"
                    aria-describedby={requiresHintId}
                    checked={requiresCategory}
                    onChange={event => setRequiresCategory(event.target.checked)}
                  />
                  {t('channels.requiresCategory')}
                </label>
                <span id={requiresHintId} className={styles.muted}>
                  {t('channels.requiresCategoryHint')}
                </span>
              </div>
            </Fieldset>
            <Field>
              <FieldLabel>{t('channels.variantLevelPublishedBlankFor')}</FieldLabel>
              <Input value={levelText} onChange={event => setLevelText(event.target.value)} />
            </Field>
            {catalog && (
              <Fieldset>
                <FieldsetLegend>{t('channels.currencies')}</FieldsetLegend>
                <SettingSourceField
                  label={t('channels.currencies')}
                  value={currenciesFrom}
                  ofCatalog={
                    catalog.currency_codes.length === 0
                      ? t('channels.any')
                      : catalog.currency_codes.join(', ')
                  }
                  onChange={source => {
                    setCurrenciesFrom(source);
                    if (currencyText.trim() === '') {
                      setCurrencyText(catalog.currency_codes.join(', '));
                    }
                  }}
                />
              </Fieldset>
            )}
            {!followsCurrencies && (
              <Field>
                <FieldLabel>{t('channels.currenciesThreeLetterCodesBlank')}</FieldLabel>
                <Input
                  value={currencyText}
                  placeholder={t('channels.sekEur')}
                  onChange={event => {
                    setCurrencyText(event.target.value);
                    setCurrenciesFrom('channel');
                  }}
                />
              </Field>
            )}
            <ChannelFieldMappings
              rows={mappingRows}
              attributes={attributes.data ?? []}
              locales={overrideLocales}
              passport={passport.data?.enabled === true}
              onChange={setMappingRows}
            />
            <ChannelTemplates
              rows={templateRows}
              locales={overrideLocales}
              onChange={setTemplateRows}
            />
            <ChannelContentGeneration
              value={contentGeneration}
              attributes={attributes.data ?? []}
              onChange={setContentGeneration}
            />
            {(problem ?? error) !== null && (
              <p className={dialogStyles.error} role="alert">
                {problem ?? errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                save.isPending ||
                // Settings are judged by the types of their attributes
                !attributes.data ||
                label.trim() === '' ||
                !conditionsReady ||
                (!channel && code === '') ||
                problem !== null
              }
            >
              {channel ? t('common.save') : t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
