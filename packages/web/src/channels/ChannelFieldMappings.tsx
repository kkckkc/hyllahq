import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { VALUE_MAPPED_TYPES } from '@hyllahq/api-types/channelMappings';
import {
  PASSPORT_ACCESS_LEVELS,
  type PassportAccessLevel
} from '@hyllahq/api-types/passportAccess';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { isMeasurementFamily, unitsInFamily } from '@hyllahq/api-types/measurementUnits';
import { Button } from '@hyllahq/components/Button';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { t } from '../i18n/i18n';
import { DEFAULT, emptyMapping, type MappingDraft, type ValueEntry } from './channelDraft';
import styles from './ChannelsPage.module.css';
import { accessLevelLabel } from './passportLabels';

export type MappingRow = MappingDraft & { id: string };

/** The values an attribute with a fixed set of them can have, or null for free text. */
const choicesOf = (attribute: Attribute) => {
  if (attribute.type === 'boolean') {
    return [
      { code: 'true', label: t('channels.yes') },
      { code: 'false', label: t('channels.no') }
    ];
  }
  const { options } = attribute.config as { options?: { code: string; label: string }[] };
  return attribute.type === 'text' ? null : (options ?? []);
};

/** What the channel calls each value of an attribute, in one locale or by default. */
const ValueMapEditor = ({
  attribute,
  entries,
  onChange
}: {
  attribute: Attribute;
  entries: ValueEntry[];
  onChange: (entries: ValueEntry[]) => void;
}) => {
  const choices = choicesOf(attribute);
  const change = (id: string, next: Partial<ValueEntry>) =>
    onChange(entries.map(entry => (entry.id === id ? { ...entry, ...next } : entry)));

  if (choices !== null) {
    const setChoice = (from: string, to: string) =>
      onChange(
        entries.some(entry => entry.from === from)
          ? entries.map(entry => (entry.from === from ? { ...entry, to } : entry))
          : [...entries, { id: crypto.randomUUID(), from, to }]
      );
    return (
      <div className={styles.links}>
        {choices.map(choice => (
          <div key={choice.code} className={styles.link}>
            <span className={styles.value}>{choice.label}</span>
            <Input
              aria-label={t('channels.sentAsFor', { value: choice.label })}
              placeholder={t('channels.sentAs')}
              value={entries.find(entry => entry.from === choice.code)?.to ?? ''}
              onChange={event => setChoice(choice.code, event.target.value)}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={styles.links}>
      {entries.map(entry => (
        <div key={entry.id} className={styles.link}>
          <Input
            aria-label={t('channels.value')}
            placeholder={t('channels.value')}
            value={entry.from}
            onChange={event => change(entry.id, { from: event.target.value })}
          />
          <Input
            aria-label={t('channels.sentAs')}
            placeholder={t('channels.sentAs')}
            value={entry.to}
            onChange={event => change(entry.id, { to: event.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            onClick={() => onChange(entries.filter(other => other.id !== entry.id))}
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
          onClick={() => onChange([...entries, { id: crypto.randomUUID(), from: '', to: '' }])}
        >
          {t('channels.addValue')}
        </Button>
      </div>
    </div>
  );
};

/** The settings the type of the mapped attribute allows: a unit, or its values. */
const MappingSettings = ({
  row,
  attribute,
  locales,
  onChange
}: {
  row: MappingRow;
  attribute: Attribute;
  locales: Locale[];
  onChange: (change: Partial<MappingRow>) => void;
}) => {
  if (attribute.type === 'measurement') {
    const { family = '' } = attribute.config as { family?: string };
    return (
      <div className={styles.settings}>
        <div className={styles.link}>
          <select
            aria-label={t('channels.unit')}
            className={styles.select}
            value={row.unit}
            onChange={event => onChange({ unit: event.target.value })}
          >
            <option value="">{t('channels.unitAsEntered')}</option>
            {(isMeasurementFamily(family) ? unitsInFamily(family) : []).map(unit => (
              <option key={unit} value={unit}>
                {unit}
              </option>
            ))}
          </select>
          {row.unit !== '' && (
            <Input
              aria-label={t('channels.decimals')}
              placeholder={t('channels.decimals')}
              inputMode="numeric"
              value={row.decimals}
              onChange={event => onChange({ decimals: event.target.value })}
            />
          )}
        </div>
      </div>
    );
  }
  if (!VALUE_MAPPED_TYPES.includes(attribute.type)) return null;

  const setMap = (locale: string, entries: ValueEntry[]) =>
    onChange({ maps: { ...row.maps, [locale]: entries } });
  return (
    <details className={styles.settings}>
      <summary>{t('channels.valueMapping')}</summary>
      <ValueMapEditor
        attribute={attribute}
        entries={row.maps[DEFAULT] ?? []}
        onChange={entries => setMap(DEFAULT, entries)}
      />
      {locales.map(locale => (
        <details key={locale.code} className={styles.settings}>
          <summary>{t('channels.overrideFor', { locale: locale.label })}</summary>
          <ValueMapEditor
            attribute={attribute}
            entries={row.maps[locale.code] ?? []}
            onChange={entries => setMap(locale.code, entries)}
          />
        </details>
      ))}
    </details>
  );
};

/** The channel's names for attributes, and how their values are reshaped for it. */
export const ChannelFieldMappings = ({
  rows,
  attributes,
  locales,
  passport,
  onChange
}: {
  rows: MappingRow[];
  attributes: Attribute[];
  /** The locales a value map can be overridden in */
  locales: Locale[];
  /** Whether the channel publishes a passport, which can keep attributes from the public */
  passport: boolean;
  onChange: (rows: MappingRow[]) => void;
}) => {
  const change = (id: string, next: Partial<MappingRow>) =>
    onChange(rows.map(row => (row.id === id ? { ...row, ...next } : row)));
  const choices = attributes.filter(
    attribute => !attribute.archived || rows.some(row => row.attribute_id === attribute.id)
  );

  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.attributeMapping')}</FieldsetLegend>
      <div className={styles.links}>
        {rows.length === 0 && (
          <span className={styles.muted}>{t('channels.attributesKeepTheirOwnIds')}</span>
        )}
        {rows.map(row => {
          const attribute = attributes.find(candidate => candidate.id === row.attribute_id);
          return (
            <div key={row.id} className={styles.links}>
              <div className={styles.link}>
                <select
                  aria-label={t('common.attribute')}
                  className={styles.select}
                  value={row.attribute_id}
                  onChange={event =>
                    // Settings belong to the attribute they were made for
                    change(row.id, {
                      ...emptyMapping(),
                      attribute_id: event.target.value,
                      target_field: row.target_field
                    })
                  }
                >
                  <option value="">{t('channels.chooseAttribute')}</option>
                  {choices.map(choice => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                </select>
                <Input
                  aria-label={t('channels.fieldNameInTheChannel')}
                  placeholder={t('channels.fieldName')}
                  value={row.target_field}
                  onChange={event => change(row.id, { target_field: event.target.value })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  onClick={() => onChange(rows.filter(other => other.id !== row.id))}
                >
                  {t('common.remove')}
                </Button>
              </div>
              {attribute && (passport || row.passport_access !== 'public') && (
                <label className={styles.settings}>
                  {t('channels.passportAccess')}
                  <select
                    className={styles.select}
                    value={row.passport_access}
                    onChange={event =>
                      change(row.id, {
                        passport_access: event.target.value as PassportAccessLevel
                      })
                    }
                  >
                    {PASSPORT_ACCESS_LEVELS.map(level => (
                      <option key={level} value={level}>
                        {accessLevelLabel(level)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {attribute && (
                <MappingSettings
                  row={row}
                  attribute={attribute}
                  locales={locales}
                  onChange={next => change(row.id, next)}
                />
              )}
            </div>
          );
        })}
        <div>
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            onClick={() => onChange([...rows, { ...emptyMapping(), id: crypto.randomUUID() }])}
          >
            {t('channels.addMapping')}
          </Button>
        </div>
      </div>
    </Fieldset>
  );
};
