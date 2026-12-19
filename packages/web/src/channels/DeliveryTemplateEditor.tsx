import type { Channel } from '@hyllahq/api-types/channelsContract';
import { type FeedFormat, MAX_DELIVERY_COLUMNS } from '@hyllahq/api-types/deliveriesContract';
import { BMECAT_FEED_ATTRIBUTES } from '@hyllahq/api-types/bmecatFeed';
import { GDSN_ATTRIBUTES } from '@hyllahq/api-types/gdsn';
import { GOOGLE_FEED_ATTRIBUTES } from '@hyllahq/api-types/googleFeed';
import { OPENAI_FEED_ATTRIBUTES } from '@hyllahq/api-types/openaiFeed';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import {
  columnRow,
  type ColumnRow,
  type ColumnType,
  exportFieldsOf,
  withAllFields
} from './deliveryTemplateDraft';

const FEED_ATTRIBUTES: Record<FeedFormat | 'gdsn_xml', readonly string[]> = {
  google_xml: GOOGLE_FEED_ATTRIBUTES,
  openai_jsonl: OPENAI_FEED_ATTRIBUTES,
  bmecat_xml: BMECAT_FEED_ATTRIBUTES,
  gdsn_xml: GDSN_ATTRIBUTES
};

const SOURCE_LABELS: Record<ColumnType, () => string> = {
  field: () => t('channels.deliveryExportedField'),
  entity_id: () => t('channels.deliverySourceEntityId'),
  level: () => t('channels.deliverySourceLevel'),
  category_id: () => t('channels.deliverySourceCategoryId'),
  category_path: () => t('channels.deliverySourceCategoryPath'),
  text: () => t('channels.deliverySourceText')
};
const SOURCES = Object.keys(SOURCE_LABELS) as ColumnType[];

/** The columns or fields of a delivery's file, in order; null for the whole export. */
export const DeliveryTemplateEditor = ({
  channel,
  rows,
  onChange,
  feed
}: {
  channel: Channel;
  rows: ColumnRow[] | null;
  onChange: (rows: ColumnRow[] | null) => void;
  /** The format of a feed, whose columns have set names; null for other files. */
  feed: FeedFormat | 'gdsn_xml' | null;
}) => {
  const workspace = useWorkspaceId();
  const feedNamesId = useId();
  const attributes = useQuery(attributesQuery(workspace));
  const fields = exportFieldsOf(channel, attributes.data ?? []);

  const change = (id: string, patch: Partial<ColumnRow>) =>
    onChange((rows ?? []).map(row => (row.id === id ? { ...row, ...patch } : row)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...(rows ?? [])];
    next.splice(index + by, 0, ...next.splice(index, 1));
    onChange(next);
  };

  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.deliveryLayout')}</FieldsetLegend>
      <div className={styles.links}>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={rows !== null}
            onChange={event =>
              onChange(event.target.checked ? [columnRow({ name: 'id', type: 'entity_id' })] : null)
            }
          />
          {t('channels.deliveryCustomLayout')}
        </label>
        {rows !== null && (
          <>
            <p className={styles.muted}>{t('channels.deliveryLayoutHint')}</p>
            {feed !== null && (
              <datalist id={feedNamesId}>
                {FEED_ATTRIBUTES[feed].map(name => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            )}
            {rows.map((row, index) => (
              <Fieldset key={row.id}>
                <Field>
                  <FieldLabel>{t('channels.deliveryColumnName')}</FieldLabel>
                  <Input
                    required
                    maxLength={100}
                    list={feed === null ? undefined : feedNamesId}
                    value={row.name}
                    onChange={event => change(row.id, { name: event.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('channels.deliveryColumnSource')}</FieldLabel>
                  <select
                    className={styles.select}
                    value={row.type}
                    onChange={event => change(row.id, { type: event.target.value as ColumnType })}
                  >
                    {SOURCES.map(source => (
                      <option key={source} value={source}>
                        {SOURCE_LABELS[source]()}
                      </option>
                    ))}
                  </select>
                </Field>
                {row.type === 'field' && (
                  <Field>
                    <FieldLabel>{t('channels.deliveryColumnField')}</FieldLabel>
                    <select
                      required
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
                      {/* A field saved earlier that the channel no longer offers */}
                      {row.field !== '' && !fields.some(field => field.key === row.field) && (
                        <option value={row.field}>{row.field}</option>
                      )}
                    </select>
                  </Field>
                )}
                {row.type === 'text' && (
                  <Field>
                    <FieldLabel>{t('channels.deliverySourceText')}</FieldLabel>
                    <Input
                      maxLength={500}
                      value={row.value}
                      onChange={event => change(row.id, { value: event.target.value })}
                    />
                  </Field>
                )}
                <div className={styles.link}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    {t('channels.deliveryMoveUp')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    {t('channels.deliveryMoveDown')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={rows.length === 1}
                    onClick={() => onChange(rows.filter(other => other.id !== row.id))}
                  >
                    {t('channels.deliveryRemoveColumn')}
                  </Button>
                </div>
              </Fieldset>
            ))}
            <div className={styles.link}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={rows.length >= MAX_DELIVERY_COLUMNS}
                onClick={() => onChange([...rows, columnRow()])}
              >
                {t('channels.deliveryAddColumn')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!attributes.data}
                onClick={() => onChange(withAllFields(rows, fields))}
              >
                {t('channels.deliveryAddAllFields')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Fieldset>
  );
};
