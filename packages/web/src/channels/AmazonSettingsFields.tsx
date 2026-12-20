import { AMAZON_MARKETPLACES } from '@hyllahq/api-types/amazon';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { AmazonDraft, AmazonProductTypeDraft } from './amazonDraft';
import styles from './ChannelsPage.module.css';
import { amazonProductTypeQuery } from './deliveryQueries';
import {
  columnRow,
  type ColumnRow,
  type ColumnType,
  type ExportField,
  exportFieldsOf
} from './deliveryTemplateDraft';

const SOURCE_LABELS: Partial<Record<ColumnType, () => string>> = {
  field: () => t('channels.deliveryExportedField'),
  text: () => t('channels.deliverySourceText'),
  entity_id: () => t('channels.deliverySourceEntityId'),
  category_path: () => t('channels.deliverySourceCategoryPath')
};

const FieldSelect = ({
  label,
  value,
  fields,
  emptyLabel,
  required,
  onChange
}: {
  label: string;
  value: string;
  fields: ExportField[];
  emptyLabel: string;
  required?: boolean;
  onChange: (value: string) => void;
}) => (
  <Field>
    <FieldLabel>{label}</FieldLabel>
    <select
      aria-label={label}
      required={required}
      className={styles.select}
      value={value}
      onChange={event => onChange(event.target.value)}
    >
      <option value="">{emptyLabel}</option>
      {fields.map(field => (
        <option key={field.key} value={field.key}>
          {field.label}
        </option>
      ))}
      {/* A field saved earlier that the channel no longer offers */}
      {value !== '' && !fields.some(field => field.key === value) && (
        <option value={value}>{value}</option>
      )}
    </select>
  </Field>
);

/** How the records of one product type fill its attributes. */
const ProductType = ({
  channel,
  targetId,
  fields,
  entry,
  onChange,
  onRemove
}: {
  channel: Channel;
  /** Null until the target is saved, which asking Amazon needs. */
  targetId: string | null;
  fields: ExportField[];
  entry: AmazonProductTypeDraft;
  onChange: (entry: AmazonProductTypeDraft) => void;
  onRemove: () => void;
}) => {
  const workspace = useWorkspaceId();
  const listId = useId();
  const schema = useQuery(
    amazonProductTypeQuery(workspace, channel.code, targetId, entry.productType)
  );
  const attributes = schema.data?.attributes ?? [];
  const themes = schema.data?.variation_themes ?? [];
  const mapped = new Set(entry.columns.map(row => row.name.split('.')[0]));
  const missing = attributes.filter(item => item.required && !mapped.has(item.name));
  const change = (id: string, patch: Partial<ColumnRow>) =>
    onChange({
      ...entry,
      columns: entry.columns.map(row => (row.id === id ? { ...row, ...patch } : row))
    });

  return (
    <Fieldset>
      <FieldsetLegend>{entry.productType}</FieldsetLegend>
      <div className={styles.links}>
        {schema.error !== null && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(schema.error)}
          </p>
        )}
        <Field>
          <FieldLabel>{t('channels.amazonBrowseNodes')}</FieldLabel>
          <Input
            value={entry.browseNodes}
            onChange={event => onChange({ ...entry, browseNodes: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel>{t('channels.amazonVariationTheme')}</FieldLabel>
          <select
            aria-label={t('channels.amazonVariationTheme')}
            className={styles.select}
            value={entry.variationTheme}
            onChange={event => onChange({ ...entry, variationTheme: event.target.value })}
          >
            <option value="">{t('channels.amazonNoVariations')}</option>
            {themes.map(theme => (
              <option key={theme} value={theme}>
                {theme}
              </option>
            ))}
            {entry.variationTheme !== '' && !themes.includes(entry.variationTheme) && (
              <option value={entry.variationTheme}>{entry.variationTheme}</option>
            )}
          </select>
        </Field>
        <datalist id={listId}>
          {attributes.flatMap(item =>
            item.paths.map(path => (
              <option key={path} value={path}>
                {item.title}
              </option>
            ))
          )}
        </datalist>
        {entry.columns.map(row => (
          <div key={row.id} className={styles.link}>
            <Input
              required
              list={listId}
              aria-label={t('channels.amazonAttribute')}
              placeholder={t('channels.amazonAttribute')}
              value={row.name}
              onChange={event => change(row.id, { name: event.target.value })}
            />
            <select
              aria-label={t('channels.deliveryColumnSource')}
              className={styles.select}
              value={row.type}
              onChange={event => change(row.id, { type: event.target.value as ColumnType })}
            >
              {Object.entries(SOURCE_LABELS).map(([source, label]) => (
                <option key={source} value={source}>
                  {label()}
                </option>
              ))}
            </select>
            {row.type === 'field' && (
              <select
                required
                aria-label={t('channels.deliveryColumnField')}
                className={styles.select}
                value={row.field}
                onChange={event => change(row.id, { field: event.target.value })}
              >
                <option value="">{t('channels.deliveryChooseField')}</option>
                {fields.map(field => (
                  <option key={field.key} value={field.key}>
                    {field.label}
                  </option>
                ))}
                {row.field !== '' && !fields.some(field => field.key === row.field) && (
                  <option value={row.field}>{row.field}</option>
                )}
              </select>
            )}
            {row.type === 'text' && (
              <Input
                aria-label={t('channels.deliverySourceText')}
                maxLength={500}
                value={row.value}
                onChange={event => change(row.id, { value: event.target.value })}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                onChange({ ...entry, columns: entry.columns.filter(other => other.id !== row.id) })
              }
            >
              {t('channels.deliveryRemoveColumn')}
            </Button>
          </div>
        ))}
        {missing.length > 0 && (
          <p className={styles.muted}>
            {t('channels.amazonRequiredMissing', {
              attributes: missing.map(item => item.name).join(', ')
            })}
          </p>
        )}
        <div className={styles.link}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange({ ...entry, columns: [...entry.columns, columnRow()] })}
          >
            {t('channels.amazonAddAttribute')}
          </Button>
          {missing.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                onChange({
                  ...entry,
                  columns: [
                    ...entry.columns,
                    ...missing.map(item => columnRow({ name: item.paths[0]! }))
                  ]
                })
              }
            >
              {t('channels.amazonAddRequired')}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            {t('channels.amazonRemoveProductType')}
          </Button>
        </div>
      </div>
    </Fieldset>
  );
};

/** Where on Amazon a target lists, and how its records become listings. */
export const AmazonSettingsFields = ({
  channel,
  targetId,
  draft,
  onChange
}: {
  channel: Channel;
  targetId: string | null;
  draft: AmazonDraft;
  onChange: (draft: AmazonDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const fields = exportFieldsOf(channel, attributes.data ?? []);
  const [keywords, setKeywords] = useState('');
  const search = useMutation({
    mutationFn: () =>
      api.deliveries.amazonProductTypes({
        workspace,
        channel: channel.code,
        id: targetId!,
        keywords
      })
  });

  const setTypes = (productTypes: AmazonProductTypeDraft[]) => onChange({ ...draft, productTypes });
  const added = new Set(draft.productTypes.map(entry => entry.productType));

  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.amazonSettings')}</FieldsetLegend>
      <div className={styles.links}>
        <Field>
          <FieldLabel>{t('channels.amazonMarketplace')}</FieldLabel>
          <select
            required
            aria-label={t('channels.amazonMarketplace')}
            className={styles.select}
            value={draft.marketplaceId}
            onChange={event => onChange({ ...draft, marketplaceId: event.target.value })}
          >
            <option value="">{t('channels.amazonChooseMarketplace')}</option>
            {AMAZON_MARKETPLACES.map(item => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel>{t('channels.amazonSellerId')}</FieldLabel>
          <Input
            required
            pattern="[A-Za-z0-9]{1,30}"
            value={draft.sellerId}
            onChange={event => onChange({ ...draft, sellerId: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel>{t('channels.amazonClientId')}</FieldLabel>
          <Input
            required
            value={draft.clientId}
            onChange={event => onChange({ ...draft, clientId: event.target.value })}
          />
        </Field>
        <FieldSelect
          label={t('channels.amazonSkuField')}
          emptyLabel={t('channels.deliverySourceEntityId')}
          fields={fields}
          value={draft.skuField}
          onChange={skuField => onChange({ ...draft, skuField })}
        />
        <FieldSelect
          label={t('channels.amazonPriceField')}
          emptyLabel={t('channels.amazonNotSent')}
          fields={fields}
          value={draft.priceField}
          onChange={priceField => onChange({ ...draft, priceField })}
        />
        <FieldSelect
          label={t('channels.amazonStockField')}
          emptyLabel={t('channels.amazonNotSent')}
          fields={fields}
          value={draft.stockField}
          onChange={stockField => onChange({ ...draft, stockField })}
        />
        {draft.productTypes.map((entry, index) => (
          <ProductType
            key={entry.productType}
            channel={channel}
            targetId={targetId}
            fields={fields}
            entry={entry}
            onChange={next =>
              setTypes(draft.productTypes.map((other, at) => (at === index ? next : other)))
            }
            onRemove={() => setTypes(draft.productTypes.filter((_, at) => at !== index))}
          />
        ))}
        {targetId === null ? (
          <p className={styles.muted}>{t('channels.amazonSaveFirst')}</p>
        ) : (
          <>
            <div className={styles.link}>
              <Input
                aria-label={t('channels.amazonSearch')}
                placeholder={t('channels.amazonSearch')}
                value={keywords}
                onChange={event => setKeywords(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={keywords.trim() === '' || search.isPending}
                onClick={() => search.mutate()}
              >
                {t('channels.amazonFind')}
              </Button>
            </div>
            {search.error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(search.error)}
              </p>
            )}
            {search.data?.length === 0 && (
              <p className={styles.muted}>{t('channels.amazonNoProductTypes')}</p>
            )}
            <div className={styles.link}>
              {search.data
                ?.filter(item => !added.has(item.name))
                .map(item => (
                  <Button
                    key={item.name}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setTypes([
                        ...draft.productTypes,
                        {
                          productType: item.name,
                          browseNodes: '',
                          variationTheme: '',
                          columns: []
                        }
                      ])
                    }
                  >
                    {t('channels.amazonAdd', { name: item.display_name })}
                  </Button>
                ))}
            </div>
          </>
        )}
      </div>
    </Fieldset>
  );
};
