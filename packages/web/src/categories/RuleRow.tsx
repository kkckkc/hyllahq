import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { CategoryCriteria } from '@hyllahq/api-types/categoriesContract';
import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { Family } from '@hyllahq/api-types/entityTypesContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { LISTING_STATUSES, SIGNAL_KINDS } from '@hyllahq/api-types/signalsContract';
import { Button } from '@hyllahq/components/Button';
import { TrashIcon } from '@hyllahq/components/icons';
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
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { criterionOf, type RowKind, type RuleRowDraft } from './ruleDraft';
import styles from './RuleEditor.module.css';

type Change = (change: Partial<CategoryCriteria>) => void;
type Option = { value: string; label: string };

/** Not a locale code: '' already stands for a signal about the whole channel. */
const ANY_LOCALE = '*';

/** What a row is about; an attribute goes by its own name. */
export const rowLabel = (kind: Exclude<RowKind, 'attribute'>) =>
  ({
    status: t('common.status'),
    families: t('categories.ruleFamiliesLabel'),
    catalog: t('common.catalog'),
    text: t('categories.ruleTextLabel'),
    channel: t('categories.ruleChannelLabel'),
    identifier: t('categories.ruleIdentifierLabel'),
    completeness: t('catalog.completenessFor'),
    outdated: t('catalog.translation'),
    signal: t('categories.ruleSignalChannelLabel')
  })[kind];

const Choose = ({
  label,
  labelled = false,
  none = { value: '', label: t('categories.ruleChoose') },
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
  // What is no longer offered still shows in the rule that holds it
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
  row: RuleRowDraft;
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
          label={t('categories.ruleLocaleLabel')}
          labelled
          none={{ value: '', label: t('categories.ruleAnyLocale') }}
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
        label={rowLabel('completeness')}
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
        label={rowLabel('signal')}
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
          label={t('categories.ruleSignalLocaleLabel')}
          labelled
          none={{ value: ANY_LOCALE, label: t('categories.ruleAnyLocale') }}
          value={criteria.signal_locale}
          options={[
            { value: '', label: t('categories.ruleSignalWholeChannel') },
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
      label={rowLabel('channel')}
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
      label={rowLabel('catalog')}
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
      label={rowLabel('outdated')}
      value={criteria.outdated_locale}
      options={locales.map(({ value, label }) => ({
        value,
        label: t('catalog.outdatedIn', { locale: label })
      }))}
      onChange={outdated_locale => onChange({ outdated_locale })}
    />
  );
};

/** A criterion that can only be read here, in words. */
const Words = ({
  entityTypeId,
  criteria
}: {
  entityTypeId: string;
  criteria: CategoryCriteria;
}) => {
  const asked = { entity_type_id: entityTypeId, ...criteria };
  return <p>{criteriaWords(asked, useCriteriaNames(asked)).slice(1).join(', ')}</p>;
};

/** One rule: what it is about, the values that match, how many records it matches alone. */
export const RuleRow = ({
  row,
  number,
  count,
  entityTypeId,
  families,
  attribute,
  facetFilter,
  countValues,
  onChange,
  onRemove
}: {
  row: RuleRowDraft;
  /** Its place in the list, from 1 */
  number: number;
  /** Undefined until it is known */
  count: string | undefined;
  entityTypeId: string;
  families: readonly Pick<Family, 'id' | 'label'>[];
  /** What an attribute row is about; undefined until loaded, or when it is gone */
  attribute: Attribute | undefined;
  /** What narrows the values an attribute offers */
  facetFilter: EntitySearchFilterInput;
  countValues: boolean;
  onChange: Change;
  onRemove: () => void;
}) => {
  const { criteria, kind } = row;
  const condition =
    kind === 'attribute'
      ? (attribute?.label ?? t('categories.ruleUnknownAttribute'))
      : rowLabel(kind);

  const controls = () => {
    switch (kind) {
      case 'status':
        return (
          <Choose
            label={condition}
            value={criteria.status}
            options={[
              { value: 'draft', label: t('categories.ruleStatusDraft') },
              { value: 'active', label: t('categories.ruleStatusActive') },
              { value: 'archived', label: t('categories.ruleStatusArchived') }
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
            aria-label={condition}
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
      case 'attribute':
        return attribute ? (
          <AttributeValues
            row={row}
            attribute={attribute}
            entityTypeId={entityTypeId}
            facetFilter={facetFilter}
            counted={countValues}
            onChange={onChange}
          />
        ) : (
          <Words entityTypeId={entityTypeId} criteria={criteria} />
        );
      case 'identifier':
        return <Words entityTypeId={entityTypeId} criteria={criteria} />;
    }
  };

  return (
    <fieldset
      className={styles.row}
      // Focused when it is added, unless it has a control to focus instead
      tabIndex={-1}
      data-row={row.key}
      aria-label={t('categories.ruleRow', { number, condition })}
    >
      <div className={styles.rowHead}>
        <strong>{condition}</strong>
        <span className={styles.rowCount}>
          {criterionOf(row) === null ? t('categories.ruleUnfinished') : count}
        </span>
      </div>
      <div className={styles.controls} data-controls>
        {controls()}
      </div>
      <Button
        type="button"
        variant="ghost"
        tone="neutral"
        size="sm"
        className={styles.remove}
        aria-label={t('categories.ruleRemove', { number, condition })}
        onClick={onRemove}
      >
        <TrashIcon />
      </Button>
    </fieldset>
  );
};
