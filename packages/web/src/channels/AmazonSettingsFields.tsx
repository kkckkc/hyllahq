import { AMAZON_MARKETPLACES } from '@hyllahq/api-types/amazon';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { SuggestInput } from '@hyllahq/components/SuggestInput';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { AmazonDraft, AmazonProductTypeDraft } from './amazonDraft';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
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

/** The fields to choose from, with one saved earlier that the channel no longer offers. */
const choicesOf = (fields: ExportField[], chosen: string) => [
  ...fields.map(({ key, label }) => ({ value: key, label })),
  ...(chosen !== '' && !fields.some(field => field.key === chosen)
    ? [{ value: chosen, label: chosen }]
    : [])
];

const FieldSelect = ({
  label,
  value,
  fields,
  emptyLabel,
  onChange
}: {
  label: string;
  value: string;
  fields: ExportField[];
  emptyLabel: string;
  onChange: (value: string) => void;
}) => (
  <Field>
    <FieldLabel>{label}</FieldLabel>
    <ChoiceSelect
      label={label}
      value={value}
      items={[{ value: '', label: emptyLabel }, ...choicesOf(fields, value)]}
      onChange={onChange}
    />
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
  const schema = useQuery(
    amazonProductTypeQuery(workspace, channel.code, targetId, entry.productType)
  );
  const attributes = schema.data?.attributes ?? [];
  const suggestions = attributes.flatMap(({ paths, title }) =>
    paths.map(value => ({ value, label: title }))
  );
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
          <ChoiceSelect
            label={t('channels.amazonVariationTheme')}
            value={entry.variationTheme}
            items={[
              { value: '', label: t('channels.amazonNoVariations') },
              ...[
                ...new Set([...themes, ...(entry.variationTheme ? [entry.variationTheme] : [])])
              ].map(theme => ({ value: theme, label: theme }))
            ]}
            onChange={variationTheme => onChange({ ...entry, variationTheme })}
          />
        </Field>
        {entry.columns.map(row => (
          <div key={row.id} className={styles.link}>
            <SuggestInput
              required
              aria-label={t('channels.amazonAttribute')}
              placeholder={t('channels.amazonAttribute')}
              suggestions={suggestions}
              value={row.name}
              onValueChange={name => change(row.id, { name })}
            />
            <ChoiceSelect
              label={t('channels.deliveryColumnSource')}
              className={styles.grow}
              value={row.type}
              items={Object.entries(SOURCE_LABELS).map(([source, label]) => ({
                value: source,
                label: label()
              }))}
              onChange={type => change(row.id, { type: type as ColumnType })}
            />
            {row.type === 'field' && (
              <ChoiceSelect
                label={t('channels.deliveryColumnField')}
                className={styles.grow}
                required={{
                  name: `${row.id}-field`,
                  placeholder: t('channels.deliveryChooseField')
                }}
                value={row.field}
                items={choicesOf(fields, row.field)}
                onChange={field => change(row.id, { field })}
              />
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
          <ChoiceSelect
            label={t('channels.amazonMarketplace')}
            required={{
              name: 'amazon-marketplace',
              placeholder: t('channels.amazonChooseMarketplace')
            }}
            value={draft.marketplaceId}
            items={AMAZON_MARKETPLACES.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={marketplaceId => onChange({ ...draft, marketplaceId })}
          />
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
