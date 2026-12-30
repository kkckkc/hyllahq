import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { VALUE_MAPPED_TYPES } from '@hyllahq/api-types/channelMappings';
import {
  PASSPORT_ACCESS_LEVELS,
  type PassportAccessLevel
} from '@hyllahq/api-types/passportAccess';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { isMeasurementFamily, unitsInFamily } from '@hyllahq/api-types/measurementUnits';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useId } from 'react';
import { t } from '../i18n/i18n';
import { DEFAULT, emptyMapping, type MappingDraft, type ValueEntry } from './channelDraft';
import styles from './ChannelsPage.module.css';
import { accessLevelLabel } from './passportLabels';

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
  row: MappingDraft;
  attribute: Attribute;
  locales: Locale[];
  onChange: (change: Partial<MappingDraft>) => void;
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

/** The channel's name for one attribute, and how its values are reshaped for it. */
export const ChannelMappingFields = ({
  draft,
  attributes,
  locales,
  passport,
  onChange
}: {
  draft: MappingDraft;
  /** Those to choose from, with the one that is mapped */
  attributes: Attribute[];
  /** The locales a value map can be overridden in */
  locales: Locale[];
  /** Whether the channel publishes a passport, which can keep attributes from the public */
  passport: boolean;
  onChange: (draft: MappingDraft) => void;
}) => {
  const attributeLabelId = useId();
  const accessLabelId = useId();
  const attribute = attributes.find(candidate => candidate.id === draft.attribute_id);
  const change = (next: Partial<MappingDraft>) => onChange({ ...draft, ...next });
  return (
    <>
      <div className={styles.pair}>
        <Field>
          <FieldLabel>{t('channels.fieldNameInTheChannel')}</FieldLabel>
          <Input
            // Otherwise the browser suggests what was typed in other forms
            autoComplete="off"
            value={draft.target_field}
            onChange={event => change({ target_field: event.target.value })}
          />
          <FieldDescription>{t('channels.fieldNameHint')}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel id={attributeLabelId}>{t('common.attribute')}</FieldLabel>
          <select
            aria-labelledby={attributeLabelId}
            className={styles.select}
            value={draft.attribute_id}
            onChange={event =>
              // Settings belong to the attribute they were made for
              onChange({
                ...emptyMapping(),
                attribute_id: event.target.value,
                target_field: draft.target_field
              })
            }
          >
            <option value="">{t('channels.chooseAttribute')}</option>
            {attributes.map(choice => (
              <option key={choice.id} value={choice.id}>
                {choice.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {attribute && (passport || draft.passport_access !== 'public') && (
        <Field>
          <FieldLabel id={accessLabelId}>{t('channels.passportAccess')}</FieldLabel>
          <select
            aria-labelledby={accessLabelId}
            className={styles.select}
            value={draft.passport_access}
            onChange={event =>
              change({ passport_access: event.target.value as PassportAccessLevel })
            }
          >
            {PASSPORT_ACCESS_LEVELS.map(level => (
              <option key={level} value={level}>
                {accessLevelLabel(level)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {attribute && (
        <MappingSettings row={draft} attribute={attribute} locales={locales} onChange={change} />
      )}
    </>
  );
};
