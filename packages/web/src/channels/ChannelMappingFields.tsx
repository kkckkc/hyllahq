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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useId, useState } from 'react';
import { t } from '../i18n/i18n';
import { DEFAULT, emptyMapping, type MappingDraft, type ValueEntry } from './channelDraft';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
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

/** How many values are listed until all are asked for. */
const SHOWN = 10;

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
  const [all, setAll] = useState(false);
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
    const shown = all ? choices : choices.slice(0, SHOWN);
    return (
      <div className={styles.links}>
        <Table size="sm">
          <TableHeader>
            <TableRow>
              <TableHead>{t('channels.valueHere')}</TableHead>
              <TableHead>{t('channels.valueInChannel')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map(choice => (
              <TableRow key={choice.code}>
                <TableCell>{choice.label}</TableCell>
                <TableCell>
                  <Input
                    size="sm"
                    autoComplete="off"
                    aria-label={t('channels.sentAsFor', { value: choice.label })}
                    placeholder={choice.code}
                    value={entries.find(entry => entry.from === choice.code)?.to ?? ''}
                    onChange={event => setChoice(choice.code, event.target.value)}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length < choices.length && (
          <div>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              size="sm"
              onClick={() => setAll(true)}
            >
              {t('channels.showAllValues', { count: choices.length })}
            </Button>
          </div>
        )}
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
  const id = useId();
  if (attribute.type === 'measurement') {
    const { family = '' } = attribute.config as { family?: string };
    return (
      <div className={styles.settings}>
        <div className={styles.link}>
          <ChoiceSelect
            label={t('channels.unit')}
            value={row.unit}
            items={[
              { value: '', label: t('channels.unitAsEntered') },
              ...(isMeasurementFamily(family) ? unitsInFamily(family) : []).map(unit => ({
                value: unit,
                label: unit
              }))
            ]}
            onChange={unit => onChange({ unit })}
          />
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
    <section className={styles.links} aria-labelledby={id}>
      <span id={id}>{t('channels.valueNames')}</span>
      <ValueMapEditor
        attribute={attribute}
        entries={row.maps[DEFAULT] ?? []}
        onChange={entries => setMap(DEFAULT, entries)}
      />
      <span className={styles.code}>
        {t(attribute.type === 'text' ? 'channels.valueNamesText' : 'channels.valueNamesHint')}
      </span>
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
    </section>
  );
};

const attributeHint = ({ type }: Attribute) => {
  if (type === 'measurement') return t('channels.attributeMeasured');
  return VALUE_MAPPED_TYPES.includes(type)
    ? t('channels.attributeNamed')
    : t('channels.attributeAsIs');
};

/** The attribute a field takes its value from, and how its values are reshaped for the channel. */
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
  const attribute = attributes.find(candidate => candidate.id === draft.attribute_id);
  const change = (next: Partial<MappingDraft>) => onChange({ ...draft, ...next });
  return (
    <>
      <Field>
        <FieldLabel>{t('common.attribute')}</FieldLabel>
        <ChoiceSelect
          label={t('common.attribute')}
          value={draft.attribute_id}
          items={[
            { value: '', label: t('channels.chooseAttribute') },
            ...attributes.map(({ id, code, label }) => ({ value: id, label: `${code} · ${label}` }))
          ]}
          onChange={id =>
            // Settings belong to the attribute they were made for
            onChange({ ...emptyMapping(), attribute_id: id })
          }
        />
        {attribute && <FieldDescription>{attributeHint(attribute)}</FieldDescription>}
      </Field>
      {attribute && (passport || draft.passport_access !== 'public') && (
        <Field>
          <FieldLabel>{t('channels.passportAccess')}</FieldLabel>
          <ChoiceSelect
            label={t('channels.passportAccess')}
            value={draft.passport_access}
            items={PASSPORT_ACCESS_LEVELS.map(level => ({
              value: level,
              label: accessLevelLabel(level)
            }))}
            onChange={level => change({ passport_access: level as PassportAccessLevel })}
          />
        </Field>
      )}
      {attribute && (
        <MappingSettings
          key={attribute.id}
          row={draft}
          attribute={attribute}
          locales={locales}
          onChange={change}
        />
      )}
    </>
  );
};
