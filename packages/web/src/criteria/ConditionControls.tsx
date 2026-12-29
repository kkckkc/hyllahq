import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { type Condition, MAX_CONTAINED_LENGTH } from '@hyllahq/api-types/recordFilter';
import type { Family } from '@hyllahq/api-types/entityTypesContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { LISTING_STATUSES, SIGNAL_KINDS } from '@hyllahq/api-types/signalsContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { NumberField } from '@hyllahq/components/NumberField';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useAccess } from '../auth/workspaceAccess';
import { AtLeast, Options, Range } from '../catalog/FacetPanel';
import type { ListFilter } from '../catalog/entitySearchQueries';
import { SignalBounds } from '../catalog/SignalBounds';
import { scoringOptions } from '../catalog/scoringOptions';
import { kindLabel, statusLabel } from '../catalog/signalFormat';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { CategoryPicker } from '../categories/CategoryPicker';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { channelsQuery } from '../channels/channelQueries';
import { identifierTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { draftFromValue, type ValueDraft } from '../catalog/valueDraft';
import { ValueInput } from '../catalog/ValueInput';
import {
  type Asked,
  type ConditionField,
  type ConditionRow,
  goneCondition,
  type OwnScope
} from './conditionRows';
import { conditionWords } from './criteriaWords';
import styles from './ConditionEditor.module.css';
import { useCriteriaNames } from './useCriteriaNames';

type Change = (change: Asked) => void;
type Option = { value: string; label: string };

/** Not a locale code: '' already stands for a signal about the whole channel. */
const ANY_LOCALE = '*';

/** What a condition is about; an attribute goes by its own name. */
export const fieldLabel = (field: Exclude<ConditionField, 'attribute'>) =>
  ({
    status: t('common.status'),
    family: t('conditions.familiesLabel'),
    catalog: t('common.catalog'),
    category: t('catalog.category'),
    uncategorized: t('conditions.uncategorizedLabel'),
    readiness: t('readiness.tab'),
    text: t('conditions.textLabel'),
    channel: t('conditions.channelLabel'),
    identifier: t('conditions.identifierLabel'),
    completeness: t('catalog.completenessFor'),
    outdated: t('catalog.translation'),
    signal: t('conditions.signalChannelLabel')
  })[field];

const Choose = ({
  label,
  labelled = false,
  none = { value: '', label: t('conditions.choose') },
  value,
  options,
  onChange
}: {
  label: string;
  /** Whether the label shows, for a control that is not what the row is named after */
  labelled?: boolean;
  /** What choosing nothing is called */
  none?: Option;
  value: string | undefined;
  options: readonly Option[];
  onChange: (value: string | undefined) => void;
}) => {
  const id = useId();
  // What is no longer offered still shows in the condition that holds it
  const kept =
    value === undefined || options.some(option => option.value === value)
      ? []
      : [{ value, label: value.replace('|', ' · ') }];
  return (
    <div className={styles.field}>
      {labelled && (
        <label htmlFor={id} className={styles.muted}>
          {label}
        </label>
      )}
      <select
        id={id}
        className={styles.select}
        aria-label={labelled ? undefined : label}
        value={value ?? none.value}
        onChange={event =>
          onChange(event.target.value === none.value ? undefined : event.target.value)
        }
      >
        {[none, ...kept, ...options].map(option => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
};

/** The locales the user may ask about. */
const useLocales = () => {
  const workspace = useWorkspaceId();
  const access = useAccess();
  const readable = access ? localesAnywhere(access, 'data.view') : 'all';
  const locales = (useQuery(localesQuery(workspace)).data ?? [])
    .filter(locale => readable === 'all' || readable.includes(locale.code))
    .map(({ code, label }) => ({ value: code, label }));
  return { readable, locales };
};

/** Any number of a short list. */
const Several = ({
  options,
  chosen = [],
  onChange
}: {
  options: readonly Option[];
  chosen?: readonly string[] | undefined;
  onChange: (values: string[]) => void;
}) => {
  // What is no longer offered still shows in the condition that holds it
  const gone = chosen.filter(value => !options.some(option => option.value === value));
  return [...options, ...gone.map(value => ({ value, label: value }))].map(({ value, label }) => (
    <label key={value} className={styles.inline}>
      <input
        type="checkbox"
        checked={chosen.includes(value)}
        onChange={event => {
          const rest = chosen.filter(one => one !== value);
          onChange(event.target.checked ? [...rest, value] : rest);
        }}
      />
      {label}
    </label>
  ));
};

/** Where the values of an attribute are read, for one that has several. */
const Place = ({
  attribute,
  asked,
  onChange
}: {
  attribute: Attribute;
  asked: Asked;
  onChange: Change;
}) => {
  const { locales } = useLocales();
  const channels = useQuery(channelsQuery(useWorkspaceId())).data ?? [];
  return (
    <>
      {((attribute.localizable && locales.length > 0) || asked.locale !== undefined) && (
        <Choose
          label={t('conditions.localeLabel')}
          labelled
          none={{ value: '', label: t('conditions.anyLocale') }}
          value={asked.locale}
          options={locales}
          onChange={locale => onChange({ locale })}
        />
      )}
      {((attribute.scopable && channels.length > 0) || asked.channel !== undefined) && (
        <Choose
          label={t('conditions.attributeChannelLabel')}
          labelled
          none={{ value: '', label: t('conditions.anyChannel') }}
          value={asked.channel}
          options={channels.map(({ code, label }) => ({ value: code, label }))}
          onChange={channel => onChange({ channel })}
        />
      )}
    </>
  );
};

/** What the value of an attribute is tested against. */
const AttributeValues = ({
  row,
  attribute,
  context: { entityTypeId, facetFilter, countValues },
  onChange,
  onValue
}: {
  row: ConditionRow;
  attribute: Attribute;
  context: ControlContext;
  onChange: Change;
  onValue: (value: ValueDraft) => void;
}) => {
  const { asked, test } = row;
  switch (test) {
    case 'any_of':
    case 'none_of':
      return (
        <Options
          entityTypeId={entityTypeId}
          filter={facetFilter}
          counted={countValues}
          attribute={attribute}
          chosen={asked.values ?? []}
          onChange={values => onChange({ values })}
        />
      );
    case 'range':
      return (
        <Range
          attribute={attribute}
          min={asked.min === undefined ? undefined : String(asked.min)}
          max={asked.max === undefined ? undefined : String(asked.max)}
          onChange={({ min, max }) =>
            onChange({ min: min === '' ? undefined : min, max: max === '' ? undefined : max })
          }
        />
      );
    case 'equals':
    case 'not_equals':
      return (
        <Field>
          <FieldLabel className={styles.valueLabel}>{t('conditions.value')}</FieldLabel>
          <ValueInput
            attribute={attribute}
            draft={row.value ?? draftFromValue(attribute, row.kept)}
            disabled={false}
            onChange={onValue}
          />
        </Field>
      );
    case 'contains':
    case 'not_contains':
      return (
        <Field>
          <FieldLabel className={styles.valueLabel}>{t('conditions.partOfText')}</FieldLabel>
          <Input
            value={asked.text ?? ''}
            maxLength={MAX_CONTAINED_LENGTH}
            placeholder={t('conditions.partOfTextHint')}
            onChange={event => onChange({ text: event.target.value })}
          />
        </Field>
      );
    case 'at_least':
    case 'at_most':
      return (
        <Field>
          <FieldLabel className={styles.valueLabel}>{t('conditions.numberOfValues')}</FieldLabel>
          <NumberField
            min={test === 'at_least' ? 1 : 0}
            step={1}
            format={{ maximumFractionDigits: 0 }}
            value={asked.count ?? null}
            onValueChange={count => onChange({ count: count ?? undefined })}
          />
        </Field>
      );
    default:
      return null;
  }
};

const numberOf = (value: string | number | undefined) =>
  value === undefined ? undefined : Number(value);

/** The most a record that is not complete can have. */
const INCOMPLETE = 99;

type Scored = {
  asked: Asked;
  own: OwnScope | undefined;
  onChange: Change;
};

const Completeness = ({ asked, own, onChange }: Scored) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const { readable } = useLocales();
  const scoring =
    asked.channel === undefined || asked.locale === undefined
      ? undefined
      : `${asked.channel}|${asked.locale}`;
  const max = numberOf(asked.max);
  return (
    <>
      {own === undefined && (
        <Choose
          label={fieldLabel('completeness')}
          value={scoring}
          options={scoringOptions(channels, readable)}
          onChange={value => {
            const [channel, locale] = value?.split('|') ?? [];
            onChange({ channel, locale });
          }}
        />
      )}
      {scoring !== undefined && (
        <>
          <label className={styles.inline}>
            <input
              type="checkbox"
              checked={max === INCOMPLETE}
              onChange={event => onChange({ max: event.target.checked ? INCOMPLETE : undefined })}
            />
            {t('catalog.incompleteOnly')}
          </label>
          <AtLeast value={numberOf(asked.min)} onChange={min => onChange({ min })} />
          {max !== undefined && max !== INCOMPLETE && (
            <span className={styles.inline}>
              {t('conditions.atMost', { max })}
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                size="sm"
                aria-label={t('conditions.removeAtMost', { max })}
                onClick={() => onChange({ max: undefined })}
              >
                <CloseIcon />
              </Button>
            </span>
          )}
        </>
      )}
    </>
  );
};

const Readiness = ({ asked, own, onChange }: Scored) => {
  const channels = useQuery(channelsQuery(useWorkspaceId())).data ?? [];
  const { readable } = useLocales();
  return (
    <>
      {own === undefined && (
        <Choose
          label={t('conditions.readinessFor')}
          value={
            asked.channel === undefined || asked.locale === undefined
              ? undefined
              : `${asked.channel}|${asked.locale}`
          }
          options={scoringOptions(channels, readable)}
          onChange={value => {
            const [channel, locale] = value?.split('|') ?? [];
            onChange({ channel, locale });
          }}
        />
      )}
      <Choose
        label={fieldLabel('readiness')}
        value={asked.value}
        options={[
          { value: 'ready', label: t('catalog.readyRecords') },
          // What has a scope itself only holds what is ready
          ...(own === undefined || asked.value === 'not_ready'
            ? [{ value: 'not_ready', label: t('catalog.notReadyRecords') }]
            : [])
        ]}
        onChange={value => onChange({ value: value as Asked['value'] })}
      />
    </>
  );
};

const useTrees = () =>
  (useQuery(categoryTreesQuery(useWorkspaceId())).data ?? []).map(({ code, label }) => ({
    value: code,
    label
  }));

const Uncategorized = ({ asked, onChange }: { asked: Asked; onChange: Change }) => (
  <Choose
    label={fieldLabel('uncategorized')}
    value={asked.tree}
    options={useTrees()}
    onChange={tree => onChange({ tree })}
  />
);

/** The categories chosen, and a search in one tree at a time to add more. */
const Categories = ({
  entityTypeId,
  asked: { values = [] },
  onChange
}: {
  entityTypeId: string;
  asked: Asked;
  onChange: Change;
}) => {
  const trees = useTrees();
  const [picked, setPicked] = useState<string>();
  const tree = picked ?? trees[0]?.value;
  const names = useCriteriaNames({
    entity_type_id: entityTypeId,
    record_filter: {
      match: 'all',
      conditions: [{ field: 'category', op: 'any_of', values: [...values] }]
    }
  });
  return (
    <>
      {values.map(id => (
        <span key={id} className={styles.inline}>
          {names.category(id)}
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label={t('conditions.removeCategory', { category: names.category(id) })}
            onClick={() => onChange({ values: values.filter(one => one !== id) })}
          >
            <CloseIcon />
          </Button>
        </span>
      ))}
      {trees.length > 1 && (
        <select
          className={styles.select}
          aria-label={t('catalog.categoryTree')}
          value={tree}
          onChange={event => setPicked(event.target.value)}
        >
          {trees.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
      {tree !== undefined && (
        <CategoryPicker
          key={tree}
          tree={tree}
          label={t('conditions.addCategory')}
          onPick={({ id }) => values.includes(id) || onChange({ values: [...values, id] })}
        />
      )}
    </>
  );
};

const Signal = ({ asked, onChange }: { asked: Asked; onChange: Change }) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const { locales } = useLocales();
  const channel = channels.find(one => one.code === asked.channel);
  const noBounds = { statuses: undefined, min: undefined, max: undefined };
  return (
    <>
      <Choose
        label={fieldLabel('signal')}
        value={asked.channel}
        options={channels.map(({ code, label }) => ({ value: code, label }))}
        onChange={next =>
          onChange({
            channel: next,
            locale: undefined,
            ...(next === undefined ? { kind: undefined, ...noBounds } : {})
          })
        }
      />
      {asked.channel !== undefined && (
        <Choose
          label={t('signals.filterKind')}
          labelled
          value={asked.kind}
          options={SIGNAL_KINDS.map(kind => ({ value: kind, label: kindLabel(kind) }))}
          onChange={kind => onChange({ kind: kind as Asked['kind'], ...noBounds })}
        />
      )}
      {asked.kind === 'listing_status' && (
        <Several
          options={LISTING_STATUSES.map(status => ({ value: status, label: statusLabel(status) }))}
          chosen={asked.statuses}
          onChange={statuses => onChange({ statuses: statuses.length > 0 ? statuses : undefined })}
        />
      )}
      {asked.kind !== undefined && asked.kind !== 'listing_status' && (
        <SignalBounds
          kind={asked.kind}
          min={numberOf(asked.min)}
          max={numberOf(asked.max)}
          onChange={({ min, max }) => onChange({ min, max })}
        />
      )}
      {asked.kind !== undefined && (
        <Choose
          label={t('conditions.signalLocaleLabel')}
          labelled
          none={{ value: ANY_LOCALE, label: t('conditions.anyLocale') }}
          value={asked.locale}
          options={[
            { value: '', label: t('conditions.signalWholeChannel') },
            ...locales.filter(({ value }) => channel?.locale_codes.includes(value))
          ]}
          onChange={locale => onChange({ locale })}
        />
      )}
    </>
  );
};

const Channel = ({ asked, onChange }: { asked: Asked; onChange: Change }) => {
  const channels = useQuery(channelsQuery(useWorkspaceId())).data ?? [];
  return (
    <Choose
      label={fieldLabel('channel')}
      value={asked.channel}
      options={channels.map(({ code, label }) => ({ value: code, label }))}
      onChange={channel => onChange({ channel })}
    />
  );
};

const Catalog = ({ asked, onChange }: { asked: Asked; onChange: Change }) => {
  const catalogs = useQuery(catalogsQuery(useWorkspaceId())).data ?? [];
  return (
    <Several
      options={catalogs.map(({ code, label }) => ({ value: code, label }))}
      chosen={asked.values}
      onChange={values => onChange({ values })}
    />
  );
};

const Identifier = ({
  entityTypeId,
  asked,
  onChange
}: {
  entityTypeId: string;
  asked: Asked;
  onChange: Change;
}) => {
  const types = useQuery(identifierTypesQuery(useWorkspaceId(), entityTypeId)).data ?? [];
  return (
    <Choose
      label={fieldLabel('identifier')}
      value={asked.system}
      options={types.map(({ code, label }) => ({ value: code, label }))}
      onChange={system => onChange({ system })}
    />
  );
};

const Outdated = ({ asked, onChange }: { asked: Asked; onChange: Change }) => {
  const { locales } = useLocales();
  return (
    <Choose
      label={fieldLabel('outdated')}
      value={asked.locale}
      options={locales.map(({ value, label }) => ({
        value,
        label: t('catalog.outdatedIn', { locale: label })
      }))}
      onChange={locale => onChange({ locale })}
    />
  );
};

/** A condition that can only be read here, in words. */
const Words = ({ entityTypeId, condition }: { entityTypeId: string; condition: Condition }) => {
  const names = useCriteriaNames({
    entity_type_id: entityTypeId,
    record_filter: { match: 'all', conditions: [condition] }
  });
  return <p>{conditionWords(condition, names)}</p>;
};

export type ControlContext = {
  entityTypeId: string;
  families: readonly Pick<Family, 'id' | 'label'>[];
  /** What narrows the values an attribute offers */
  facetFilter: ListFilter;
  /** Whether those show how many records have them */
  countValues: boolean;
  /** Whether values can be asked for in one locale or channel */
  placed: boolean;
  /** Where completeness and readiness are always read, if that cannot be chosen */
  own?: OwnScope | undefined;
};

/** What has to match, for what the condition is about and how that is tested. */
export const ConditionControls = ({
  row,
  attribute,
  context,
  onChange,
  onValue
}: {
  row: ConditionRow;
  /** What an attribute row is about; undefined until loaded, or when it is gone */
  attribute: Attribute | undefined;
  context: ControlContext;
  onChange: Change;
  onValue: (value: ValueDraft) => void;
}) => {
  const { asked, field } = row;
  switch (field) {
    case 'status':
      return (
        <Several
          options={[
            { value: 'draft', label: t('conditions.statusDraft') },
            { value: 'active', label: t('conditions.statusActive') },
            { value: 'archived', label: t('conditions.statusArchived') }
          ]}
          chosen={asked.values}
          onChange={values => onChange({ values })}
        />
      );
    case 'family':
      return (
        <Several
          options={context.families.map(({ id, label }) => ({ value: id, label }))}
          chosen={asked.values}
          onChange={values => onChange({ values })}
        />
      );
    case 'catalog':
      return <Catalog asked={asked} onChange={onChange} />;
    case 'text':
      return (
        <Input
          aria-label={fieldLabel(field)}
          value={asked.text ?? ''}
          onChange={event => onChange({ text: event.target.value })}
        />
      );
    case 'channel':
      return <Channel asked={asked} onChange={onChange} />;
    case 'identifier':
      return <Identifier entityTypeId={context.entityTypeId} asked={asked} onChange={onChange} />;
    case 'category':
      return <Categories entityTypeId={context.entityTypeId} asked={asked} onChange={onChange} />;
    case 'uncategorized':
      return <Uncategorized asked={asked} onChange={onChange} />;
    case 'readiness':
      return <Readiness asked={asked} own={context.own} onChange={onChange} />;
    case 'completeness':
      return <Completeness asked={asked} own={context.own} onChange={onChange} />;
    case 'outdated':
      return <Outdated asked={asked} onChange={onChange} />;
    case 'signal':
      return <Signal asked={asked} onChange={onChange} />;
    case 'attribute':
      return attribute ? (
        <>
          <AttributeValues
            key={attribute.id}
            row={row}
            attribute={attribute}
            context={context}
            onChange={onChange}
            onValue={onValue}
          />
          {context.placed && <Place attribute={attribute} asked={asked} onChange={onChange} />}
        </>
      ) : (
        <Words entityTypeId={context.entityTypeId} condition={goneCondition(row)} />
      );
    case null:
      return null;
  }
};
