import { useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { attributesOfType } from '../catalog/FacetPanel';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { fieldLabel } from '../criteria/ConditionControls';
import { ConditionEditor } from '../criteria/ConditionEditor';
import { type ConditionField, withoutRow, withTest } from '../criteria/conditionRows';
import {
  entityTypesQuery,
  familiesQuery,
  identifierTypesQuery
} from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  finishedRows,
  MAX_RULE_ROWS,
  type RuleDraft,
  withAsked,
  withEmptyRow,
  withEntityType,
  withField,
  withRow
} from './ruleDraft';
import styles from './RuleEditor.module.css';
import type { RuleExceptions } from './categoryQueries';
import { useRulePreview } from './useRulePreview';

/** The criteria of a smart category: what it includes, and the conditions that must match. */
export const RuleEditor = ({
  draft,
  exceptions,
  onChange
}: {
  draft: RuleDraft;
  /** The exceptions that a preview shown by the caller counts, so that both ask for the same */
  exceptions?: RuleExceptions;
  onChange: (draft: RuleDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families =
    useQuery({
      ...familiesQuery(workspace, draft.entityTypeId),
      enabled: draft.entityTypeId !== ''
    }).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const { counts } = useRulePreview(draft, exceptions);

  const type = types.find(candidate => candidate.id === draft.entityTypeId);
  const variants = draft.appliesTo === 'variants';
  const all = draft.match === 'all';
  const finished = finishedRows(draft, attributes);
  const identifiers =
    useQuery({
      ...identifierTypesQuery(workspace, draft.entityTypeId),
      enabled: draft.entityTypeId !== ''
    }).data ?? [];
  const available: Partial<Record<ConditionField, boolean>> = {
    family: families.length > 1,
    catalog: catalogs.length > 0,
    channel: channels.length > 0,
    identifier: identifiers.length > 0,
    completeness: channels.length > 0,
    outdated: locales.length > 0,
    signal: channels.length > 0
  };
  const offer = (...fields: Exclude<ConditionField, 'attribute'>[]) =>
    fields
      .filter(field => available[field] ?? true)
      .map(field => ({ field, label: fieldLabel(field) }));
  // The families asked for only narrow the attributes when every condition must match
  const familyIds = all
    ? finished.flatMap(({ condition }) =>
        condition.field === 'family' && condition.op === 'any_of' ? condition.values : []
      )
    : [];
  const groups = [
    {
      label: t('conditions.groupProduct'),
      choices: offer('status', 'family', 'catalog', 'text', 'channel', 'identifier')
    },
    {
      label: t('conditions.groupAttributes'),
      choices: (type ? attributesOfType(attributes, type, families, familyIds) : []).map(
        ({ id, label }) => ({ field: 'attribute' as const, attributeId: id, label })
      )
    },
    {
      label: t('conditions.groupReadiness'),
      choices: offer('completeness', 'outdated', 'signal')
    }
  ];

  return (
    <>
      <div className={styles.sentence}>
        <span>{t('categories.ruleInclude')}</span>
        <select
          aria-label={t('categories.ruleRecordType')}
          value={draft.entityTypeId}
          onChange={event => onChange(withEntityType(draft, event.target.value))}
        >
          {types
            // A type that can no longer be categorised still shows in the rule that holds it
            .filter(one => one.can_be_categorized || one.id === draft.entityTypeId)
            .map(one => (
              <option key={one.id} value={one.id}>
                {one.label}
              </option>
            ))}
        </select>
        <select
          aria-label={t('categories.ruleLevel')}
          value={draft.appliesTo}
          onChange={event =>
            onChange({ ...draft, appliesTo: event.target.value as RuleDraft['appliesTo'] })
          }
        >
          <option value="records">{t('categories.ruleLevelRecords')}</option>
          <option value="variants">{t('categories.ruleLevelVariants')}</option>
        </select>
        <span>{t('categories.ruleThatMatch')}</span>
        <select
          aria-label={t('categories.ruleMatch')}
          value={draft.match}
          onChange={event =>
            onChange({ ...draft, match: event.target.value as RuleDraft['match'] })
          }
        >
          <option value="all">{t('categories.ruleMatchAll')}</option>
          <option value="any">{t('categories.ruleMatchAny')}</option>
        </select>
        <span>{t('categories.ruleOfThese')}</span>
      </div>
      <ConditionEditor
        rows={draft.rows}
        judged={t(variants ? 'categories.ruleVariantsHint' : 'categories.ruleRecordsHint')}
        noneText={t('categories.ruleNone')}
        maxRows={MAX_RULE_ROWS}
        attributes={attributes}
        groupsOf={() => groups}
        noteOf={({ key }) => {
          if (!finished.some(one => one.row.key === key)) return t('categories.ruleUnfinished');
          const count = counts.get(key);
          return count === undefined ? undefined : t('categories.ruleAlone', { count });
        }}
        contextOf={({ key }) => {
          const others = finished.filter(one => one.row.key !== key);
          return {
            entityTypeId: draft.entityTypeId,
            families,
            // Values are found on records, which need not match what is asked of their variants
            facetFilter:
              all && !variants && others.length > 0
                ? {
                    record_filter: JSON.stringify({
                      match: 'all',
                      conditions: others.map(one => one.condition)
                    })
                  }
                : {},
            countValues: !variants,
            placed: true
          };
        }}
        onAdd={() => onChange(withEmptyRow(draft))}
        onRemove={key => onChange({ ...draft, rows: withoutRow(draft.rows, key) })}
        onField={(key, { field, attributeId }) =>
          onChange(
            withField(
              draft,
              key,
              field,
              attributes.find(one => one.id === attributeId)
            )
          )
        }
        onTest={(key, test) => onChange(withRow(draft, key, row => withTest(row, test)))}
        onAsked={(key, change) => onChange(withAsked(draft, key, change))}
        onValue={(key, value) => onChange(withRow(draft, key, row => ({ ...row, value })))}
      />
    </>
  );
};
