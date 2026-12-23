import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { useQueries, useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { facetAttributesOf, facetLabel, Options, Range } from '../catalog/FacetPanel';
import { withAttributeFilter } from '../catalog/facetFilters';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoryQuery } from './categoryQueries';
import { cleanRule, type RuleNames, ruleWords } from './ruleWords';
import styles from './CategoryTreesPage.module.css';

/** How ids in a rule read, once what they name is loaded. */
const useRuleNames = (entityTypeId: string, categoryIds: readonly string[] = []): RuleNames => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families =
    useQuery({
      ...familiesQuery(workspace, entityTypeId),
      enabled: entityTypeId !== ''
    }).data ?? [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const categories = useQueries({
    queries: categoryIds.map(id => categoryQuery(workspace, id)),
    combine: results => results.flatMap(({ data }) => (data ? [data] : []))
  });
  return {
    category: id => categories.find(category => category.id === id)?.label ?? id,
    channel: code => channels.find(channel => channel.code === code)?.label ?? code,
    locale: code => locales.find(locale => locale.code === code)?.label ?? code,
    attribute: id => attributes.find(attribute => attribute.id === id)?.label ?? id,
    value: (id, value) => {
      const attribute = attributes.find(candidate => candidate.id === id);
      return attribute ? facetLabel(attribute, value) : value;
    },
    entityType: id => types.find(type => type.id === id)?.label ?? id,
    family: id => families.find(family => family.id === id)?.label ?? id,
    catalog: code => catalogs.find(catalog => catalog.code === code)?.label ?? code
  };
};

/** Search criteria in words: those of a smart category or a release. */
export const RuleSummary = ({
  rule
}: {
  rule: EntitySearchFilterInput & { entity_type_id: string };
}) => <>{ruleWords(rule, useRuleNames(rule.entity_type_id, rule.category_ids)).join(' · ')}</>;

/** The values an attribute must hold, for the attributes of the record type. */
const AttributeCriteria = ({
  rule,
  onChange
}: {
  rule: CategoryRule;
  onChange: (change: Partial<CategoryRule>) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families = useQuery({
    ...familiesQuery(workspace, rule.entity_type_id),
    enabled: rule.entity_type_id !== ''
  }).data;
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const type = types.find(candidate => candidate.id === rule.entity_type_id);
  if (!type || !families) return null;
  const candidates = facetAttributesOf(attributes, type, families, rule.family_ids);
  const filters = rule.attribute_filters ?? [];
  const chosen = filters.flatMap(filter => {
    const attribute = attributes.find(candidate => candidate.id === filter.attribute_id);
    return attribute ? [{ filter, attribute }] : [];
  });
  const facet = {
    entityTypeId: rule.entity_type_id,
    filter: (({ entity_type_id: _, ...rest }) => rest)(cleanRule(rule))
  };
  const replace = (attributeId: string, next: Parameters<typeof withAttributeFilter>[2]) =>
    onChange({ attribute_filters: withAttributeFilter(filters, attributeId, next) });
  const remove = (attributeId: string) =>
    onChange({ attribute_filters: filters.filter(one => one.attribute_id !== attributeId) });
  const unused = candidates.filter(
    candidate => !filters.some(filter => filter.attribute_id === candidate.id)
  );

  return (
    <Field>
      <FieldLabel>{t('categories.ruleAttributes')}</FieldLabel>
      {chosen.map(({ filter, attribute }) => (
        <div key={attribute.id}>
          <label className={styles.inline}>
            <strong>{attribute.label}</strong>
            <button
              type="button"
              aria-label={t('categories.ruleRemoveAttribute', { attribute: attribute.label })}
              onClick={() => remove(attribute.id)}
            >
              ×
            </button>
          </label>
          {candidates.find(candidate => candidate.id === attribute.id) &&
          findAttributeType(attribute.type)?.filter === 'range' ? (
            <Range
              attribute={attribute}
              min={filter.min}
              max={filter.max}
              onChange={range => replace(attribute.id, range)}
            />
          ) : (
            <Options
              {...facet}
              attribute={attribute}
              chosen={filter.values ?? []}
              onChange={values => replace(attribute.id, { values })}
            />
          )}
        </div>
      ))}
      {unused.length > 0 && (
        <select
          className={styles.select}
          value=""
          onChange={event => {
            const attribute = candidates.find(candidate => candidate.id === event.target.value);
            if (!attribute) return;
            // A criterion without values yet is kept until they are given, as a placeholder
            onChange({
              attribute_filters: [
                ...filters,
                findAttributeType(attribute.type)?.filter === 'range'
                  ? { attribute_id: attribute.id, min: '' }
                  : { attribute_id: attribute.id, values: [] }
              ] as CategoryRule['attribute_filters']
            });
          }}
        >
          <option value="">{t('categories.ruleAddAttribute')}</option>
          {unused.map(candidate => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
};

/** The criteria of a smart category, with them in words, how many records match, and some. */
export const RuleEditor = ({
  rule,
  onChange
}: {
  rule: CategoryRule;
  onChange: (rule: CategoryRule) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families = useQuery(familiesQuery(workspace, rule.entity_type_id)).data ?? [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const cleaned = cleanRule(rule);
  const preview = useQuery({
    queryKey: ['categories', 'rulePreview', workspace, cleaned],
    queryFn: () => api.categories.previewRule({ workspace, rule: cleaned }),
    enabled: rule.entity_type_id !== ''
  });
  const set = (change: Partial<CategoryRule>) => onChange({ ...rule, ...change });

  const words = ruleWords(cleaned, useRuleNames(rule.entity_type_id));

  return (
    <>
      <Field>
        <FieldLabel>{t('categories.ruleRecordType')}</FieldLabel>
        <select
          className={styles.select}
          value={rule.entity_type_id}
          onChange={event => set({ entity_type_id: event.target.value, family_ids: undefined })}
        >
          {types
            // A type that can no longer be categorised still shows in the rule that holds it
            .filter(type => type.can_be_categorized || type.id === rule.entity_type_id)
            .map(type => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
        </select>
      </Field>
      <Field>
        <FieldLabel>{t('common.status')}</FieldLabel>
        <select
          className={styles.select}
          value={rule.status ?? ''}
          onChange={event =>
            set({ status: (event.target.value || undefined) as CategoryRule['status'] })
          }
        >
          <option value="">{t('categories.ruleAny')}</option>
          <option value="draft">{t('categories.ruleStatusDraft')}</option>
          <option value="active">{t('categories.ruleStatusActive')}</option>
          <option value="archived">{t('categories.ruleStatusArchived')}</option>
        </select>
      </Field>
      {families.length > 1 && (
        <Field>
          <FieldLabel>{t('categories.ruleFamiliesLabel')}</FieldLabel>
          {families.map(family => (
            <label key={family.id} className={styles.inline}>
              <input
                type="checkbox"
                checked={rule.family_ids?.includes(family.id) ?? false}
                onChange={event => {
                  const rest = (rule.family_ids ?? []).filter(id => id !== family.id);
                  set({ family_ids: event.target.checked ? [...rest, family.id] : rest });
                }}
              />
              {family.label}
            </label>
          ))}
        </Field>
      )}
      {catalogs.length > 0 && (
        <Field>
          <FieldLabel>{t('common.catalog')}</FieldLabel>
          <select
            className={styles.select}
            value={rule.catalog ?? ''}
            onChange={event => set({ catalog: event.target.value || undefined })}
          >
            <option value="">{t('categories.ruleAny')}</option>
            {catalogs.map(catalog => (
              <option key={catalog.code} value={catalog.code}>
                {catalog.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field>
        <FieldLabel>{t('categories.ruleTextLabel')}</FieldLabel>
        <Input value={rule.q ?? ''} onChange={event => set({ q: event.target.value })} />
      </Field>
      <AttributeCriteria rule={rule} onChange={set} />
      <p className={styles.muted}>{words.join(' · ')}</p>
      {preview.data && (
        <p className={styles.muted} role="status">
          {t('categories.ruleMatches', { count: preview.data.total })}
        </p>
      )}
      {preview.data && preview.data.sample.length > 0 && (
        <>
          <p className={styles.muted}>{t('categories.ruleMatchesSample')}</p>
          <ul className={styles.children}>
            {preview.data.sample.map(item => (
              <li key={item.id}>
                {item.title ?? item.id} <span className={styles.muted}>{item.family_label}</span>
              </li>
            ))}
          </ul>
          {preview.data.total > preview.data.sample.length && (
            <p className={styles.muted}>
              {t('categories.ruleMoreMatches', {
                count: preview.data.total - preview.data.sample.length
              })}
            </p>
          )}
        </>
      )}
      {preview.error && <p role="alert">{String(preview.error)}</p>}
    </>
  );
};
