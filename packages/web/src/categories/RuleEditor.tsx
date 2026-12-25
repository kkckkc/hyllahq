import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { facetAttributesOf, Options, Range } from '../catalog/FacetPanel';
import { withAttributeFilter } from '../catalog/facetFilters';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { cleanRule } from './cleanRule';
import { rulePreviewQuery } from './categoryQueries';
import { RuleQualityCriteria } from './RuleQualityCriteria';
import styles from './CategoryTreesPage.module.css';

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

/** How many of the matches are listed below the criteria. */
const SHOWN_MATCHES = 10;

/** The criteria of a smart category, with them in words, how many records match, and some. */
export const RuleEditor = ({
  rule,
  onChange,
  showPreview = true
}: {
  rule: CategoryRule;
  onChange: (rule: CategoryRule) => void;
  /** Whether the words and matches are shown below the criteria, rather than where the caller shows them */
  showPreview?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families = useQuery(familiesQuery(workspace, rule.entity_type_id)).data ?? [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const cleaned = cleanRule(rule);
  const preview = useQuery({
    ...rulePreviewQuery(workspace, cleaned),
    enabled: showPreview && cleaned.entity_type_id !== ''
  });
  const set = (change: Partial<CategoryRule>) => onChange({ ...rule, ...change });

  const shown = preview.data?.sample.slice(0, SHOWN_MATCHES) ?? [];
  const words = criteriaWords(cleaned, useCriteriaNames(cleaned));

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
      <RuleQualityCriteria rule={rule} onChange={set} />
      {showPreview && <p className={styles.muted}>{words.join(' · ')}</p>}
      {showPreview && preview.data && (
        <p className={styles.muted} role="status">
          {t('categories.ruleMatches', { count: preview.data.total })}
        </p>
      )}
      {showPreview && preview.data && shown.length > 0 && (
        <>
          <p className={styles.muted}>{t('categories.ruleMatchesSample')}</p>
          <ul className={styles.children}>
            {shown.map(item => (
              <li key={item.id}>
                {item.title ?? item.id} <span className={styles.muted}>{item.family_label}</span>
              </li>
            ))}
          </ul>
          {preview.data.total > shown.length && (
            <p className={styles.muted}>
              {t('categories.ruleMoreMatches', {
                count: preview.data.total - shown.length
              })}
            </p>
          )}
        </>
      )}
      {showPreview && preview.error && <p role="alert">{String(preview.error)}</p>}
    </>
  );
};
