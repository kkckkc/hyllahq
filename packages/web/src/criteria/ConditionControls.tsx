import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { CategoryCriteria } from '@hyllahq/api-types/categoriesContract';
import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { Family } from '@hyllahq/api-types/entityTypesContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { LISTING_STATUSES, SIGNAL_KINDS } from '@hyllahq/api-types/signalsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useAccess } from '../auth/workspaceAccess';
import { AtLeast, Options, Range } from '../catalog/FacetPanel';
import { withAttributeFilter } from '../catalog/facetFilters';
import { SignalBounds } from '../catalog/SignalBounds';
import { scoringOptions } from '../catalog/scoringOptions';
import { kindLabel, statusLabel } from '../catalog/signalFormat';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { draftFromValue, type ValueDraft } from '../catalog/valueDraft';
import { ValueInput } from '../catalog/ValueInput';
import type { ConditionField, ConditionRow } from './conditionRows';
import { type Criteria, criteriaWords } from './criteriaWords';
import styles from './ConditionEditor.module.css';
import { useCriteriaNames } from './useCriteriaNames';

type Change = (change: Partial<CategoryCriteria>) => void;
type Option = { value: string; label: string };

/** Not a locale code: '' already stands for a signal about the whole channel. */
const ANY_LOCALE = '*';

/** What a condition is about; an attribute goes by its own name. */
export const fieldLabel = (field: Exclude<ConditionField, 'attribute'>) =>
  ({
    status: t('common.status'),
    families: t('conditions.familiesLabel'),
    catalog: t('common.catalog'),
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

/** The values an attribute must have, and the locale they are read in. */
const AttributeValues = ({
  row,
  attribute,
  entityTypeId,
  facetFilter,
  counted,
  onChange
}: {
  row: ConditionRow;
  attribute: Attribute;
  entityTypeId: string;
  facetFilter: EntitySearchFilterInput;
  counted: boolean;
  onChange: Change;
}) => {
  const { locales } = useLocales();
  const [filter] = row.criteria.attribute_filters ?? [];
  const replace = (next: Parameters<typeof withAttributeFilter>[2]) =>
    onChange({ attribute_filters: withAttributeFilter([], attribute.id, next) });
  return (
    <>
      {findAttributeType(attribute.type)?.filter === 'range' ? (
        <Range attribute={attribute} min={filter?.min} max={filter?.max} onChange={replace} />
      ) : (
        <Options
          entityTypeId={entityTypeId}
          filter={facetFilter}
          counted={counted}
          attribute={attribute}
          chosen={filter?.values ?? []}
          onChange={values => replace({ values })}
        />
      )}
      {((attribute.localizable && locales.length > 0) || row.criteria.locale !== undefined) && (
        <Choose
          label={t('conditions.localeLabel')}
          labelled
          none={{ value: '', label: t('conditions.anyLocale') }}
          value={row.criteria.locale}
          options={locales}
          onChange={locale => onChange({ locale })}
        />
      )}
    </>
  );
};

const Completeness = ({ criteria, onChange }: { criteria: CategoryCriteria; onChange: Change }) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const { readable } = useLocales();
  const scoring =
    criteria.completeness_channel === undefined || criteria.completeness_locale === undefined
      ? undefined
      : `${criteria.completeness_channel}|${criteria.completeness_locale}`;
  return (
    <>
      <Choose
        label={fieldLabel('completeness')}
        value={scoring}
        options={scoringOptions(channels, readable)}
        onChange={value => {
          const [completeness_channel, completeness_locale] = value?.split('|') ?? [];
          onChange({ completeness_channel, completeness_locale });
        }}
      />
      {scoring !== undefined && (
        <>
          <label className={styles.inline}>
            <input
              type="checkbox"
              checked={criteria.completeness_max !== undefined}
              onChange={event =>
                onChange({ completeness_max: event.target.checked ? 99 : undefined })
              }
            />
            {t('catalog.incompleteOnly')}
          </label>
          <AtLeast
            value={criteria.completeness_min}
            onChange={completeness_min => onChange({ completeness_min })}
          />
        </>
      )}
    </>
  );
};

const Signal = ({ criteria, onChange }: { criteria: CategoryCriteria; onChange: Change }) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const { locales } = useLocales();
  const channel = channels.find(one => one.code === criteria.signal_channel);
  const noBounds = { signal_statuses: undefined, signal_min: undefined, signal_max: undefined };
  return (
    <>
      <Choose
        label={fieldLabel('signal')}
        value={criteria.signal_channel}
        options={channels.map(({ code, label }) => ({ value: code, label }))}
        onChange={signal_channel =>
          onChange({
            signal_channel,
            signal_locale: undefined,
            ...(signal_channel === undefined ? { signal_kind: undefined, ...noBounds } : {})
          })
        }
      />
      {criteria.signal_channel !== undefined && (
        <Choose
          label={t('signals.filterKind')}
          labelled
          value={criteria.signal_kind}
          options={SIGNAL_KINDS.map(kind => ({ value: kind, label: kindLabel(kind) }))}
          onChange={kind =>
            onChange({ signal_kind: kind as CategoryCriteria['signal_kind'], ...noBounds })
          }
        />
      )}
      {criteria.signal_kind === 'listing_status' &&
        LISTING_STATUSES.map(status => (
          <label key={status} className={styles.inline}>
            <input
              type="checkbox"
              checked={criteria.signal_statuses?.includes(status) ?? false}
              onChange={event => {
                const rest = (criteria.signal_statuses ?? []).filter(one => one !== status);
                const next = event.target.checked ? [...rest, status] : rest;
                onChange({ signal_statuses: next.length > 0 ? next : undefined });
              }}
            />
            {statusLabel(status)}
          </label>
        ))}
      {criteria.signal_kind !== undefined && criteria.signal_kind !== 'listing_status' && (
        <SignalBounds
          kind={criteria.signal_kind}
          min={criteria.signal_min}
          max={criteria.signal_max}
          onChange={({ min, max }) => onChange({ signal_min: min, signal_max: max })}
        />
      )}
      {criteria.signal_kind !== undefined && (
        <Choose
          label={t('conditions.signalLocaleLabel')}
          labelled
          none={{ value: ANY_LOCALE, label: t('conditions.anyLocale') }}
          value={criteria.signal_locale}
          options={[
            { value: '', label: t('conditions.signalWholeChannel') },
            ...locales.filter(({ value }) => channel?.locale_codes.includes(value))
          ]}
          onChange={signal_locale => onChange({ signal_locale })}
        />
      )}
    </>
  );
};

const Channel = ({ criteria, onChange }: { criteria: CategoryCriteria; onChange: Change }) => {
  const channels = useQuery(channelsQuery(useWorkspaceId())).data ?? [];
  return (
    <Choose
      label={fieldLabel('channel')}
      value={criteria.channel}
      options={channels.map(({ code, label }) => ({ value: code, label }))}
      onChange={channel => onChange({ channel })}
    />
  );
};

const Catalog = ({ criteria, onChange }: { criteria: CategoryCriteria; onChange: Change }) => {
  const catalogs = useQuery(catalogsQuery(useWorkspaceId())).data ?? [];
  return (
    <Choose
      label={fieldLabel('catalog')}
      value={criteria.catalog}
      options={catalogs.map(({ code, label }) => ({ value: code, label }))}
      onChange={catalog => onChange({ catalog })}
    />
  );
};

const Outdated = ({ criteria, onChange }: { criteria: CategoryCriteria; onChange: Change }) => {
  const { locales } = useLocales();
  return (
    <Choose
      label={fieldLabel('outdated')}
      value={criteria.outdated_locale}
      options={locales.map(({ value, label }) => ({
        value,
        label: t('catalog.outdatedIn', { locale: label })
      }))}
      onChange={outdated_locale => onChange({ outdated_locale })}
    />
  );
};

/** A condition that can only be read here, in words. */
const Words = ({ criteria }: { criteria: Criteria }) => (
  <p>{criteriaWords(criteria, useCriteriaNames(criteria)).slice(1).join(', ')}</p>
);

export type ControlContext = {
  entityTypeId: string;
  families: readonly Pick<Family, 'id' | 'label'>[];
  /** What narrows the values an attribute offers */
  facetFilter: EntitySearchFilterInput;
  /** Whether those show how many records have them */
  countValues: boolean;
};

/** What has to match, for what the condition is about and how that is tested. */
export const ConditionControls = ({
  row,
  attribute,
  context: { entityTypeId, families, facetFilter, countValues },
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
  const { criteria, field, test } = row;
  switch (field) {
    case 'status':
      return (
        <Choose
          label={fieldLabel(field)}
          value={criteria.status}
          options={[
            { value: 'draft', label: t('conditions.statusDraft') },
            { value: 'active', label: t('conditions.statusActive') },
            { value: 'archived', label: t('conditions.statusArchived') }
          ]}
          onChange={status => onChange({ status: status as CategoryCriteria['status'] })}
        />
      );
    case 'families':
      return families.map(family => (
        <label key={family.id} className={styles.inline}>
          <input
            type="checkbox"
            checked={criteria.family_ids?.includes(family.id) ?? false}
            onChange={event => {
              const rest = (criteria.family_ids ?? []).filter(id => id !== family.id);
              onChange({ family_ids: event.target.checked ? [...rest, family.id] : rest });
            }}
          />
          {family.label}
        </label>
      ));
    case 'catalog':
      return <Catalog criteria={criteria} onChange={onChange} />;
    case 'text':
      return (
        <Input
          aria-label={fieldLabel(field)}
          value={criteria.q ?? ''}
          onChange={event => onChange({ q: event.target.value })}
        />
      );
    case 'channel':
      return <Channel criteria={criteria} onChange={onChange} />;
    case 'completeness':
      return <Completeness criteria={criteria} onChange={onChange} />;
    case 'outdated':
      return <Outdated criteria={criteria} onChange={onChange} />;
    case 'signal':
      return <Signal criteria={criteria} onChange={onChange} />;
    case 'attribute': {
      if (!attribute) {
        const id = row.attributeId ?? '';
        const asked =
          test === undefined
            ? criteria
            : {
                conditions: [
                  test === 'equals'
                    ? { operator: test, attribute_id: id, value: row.kept }
                    : { operator: test, attribute_id: id }
                ]
              };
        return <Words criteria={{ entity_type_id: entityTypeId, ...asked }} />;
      }
      if (test === undefined) {
        return (
          <AttributeValues
            key={attribute.id}
            row={row}
            attribute={attribute}
            entityTypeId={entityTypeId}
            facetFilter={facetFilter}
            counted={countValues}
            onChange={onChange}
          />
        );
      }
      return test === 'equals' ? (
        <Field>
          <FieldLabel>{t('conditions.value')}</FieldLabel>
          <ValueInput
            key={attribute.id}
            attribute={attribute}
            draft={row.value ?? draftFromValue(attribute, undefined)}
            disabled={false}
            onChange={onValue}
          />
        </Field>
      ) : null;
    }
    case 'identifier':
      return <Words criteria={{ entity_type_id: entityTypeId, ...criteria }} />;
    case null:
      return null;
  }
};
