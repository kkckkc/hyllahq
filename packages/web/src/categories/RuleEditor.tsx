import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { facetAttributesOf } from '../catalog/FacetPanel';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { fieldLabel } from '../criteria/ConditionControls';
import { ConditionEditor } from '../criteria/ConditionEditor';
import { type ConditionField, withoutRow } from '../criteria/conditionRows';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  canAsk,
  canMatchAll,
  finishedRows,
  MAX_RULE_ROWS,
  mergeCriteria,
  type RuleDraft,
  withCriteria,
  withEmptyRow,
  withEntityType,
  withField
} from './ruleDraft';
import styles from './RuleEditor.module.css';
import type { RuleExceptions } from './categoryQueries';
import { useRulePreview } from './useRulePreview';

/** The rule of a smart category: what it includes, and the conditions that must match. */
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
  const hintId = useId();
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
  const finished = finishedRows(draft);
  const available: Partial<Record<ConditionField, boolean>> = {
    families: families.length > 1,
    catalog: catalogs.length > 0,
    channel: channels.length > 0,
    completeness: channels.length > 0,
    outdated: locales.length > 0,
    signal: channels.length > 0
  };
  const groupsOf = (key: number) => {
    const offer = (...fields: Exclude<ConditionField, 'attribute'>[]) =>
      fields
        .filter(field => (available[field] ?? true) && canAsk(draft, key, field))
        .map(field => ({ field, label: fieldLabel(field) }));
    // The families asked for only narrow the attributes when every condition must match
    const familyIds = all ? finished.flatMap(one => one.criterion.family_ids ?? []) : [];
    return [
      {
        label: t('conditions.groupProduct'),
        choices: offer('status', 'families', 'catalog', 'text', 'channel')
      },
      {
        label: t('conditions.groupAttributes'),
        choices: (type ? facetAttributesOf(attributes, type, families, familyIds) : [])
          .filter(attribute => canAsk(draft, key, 'attribute', attribute.id))
          .map(({ id, label }) => ({ field: 'attribute' as const, attributeId: id, label }))
      },
      {
        label: t('conditions.groupReadiness'),
        choices: offer('completeness', 'outdated', 'signal')
      }
    ];
  };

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
          aria-describedby={canMatchAll(draft) ? undefined : hintId}
          value={draft.match}
          onChange={event =>
            onChange({ ...draft, match: event.target.value as RuleDraft['match'] })
          }
        >
          <option value="all" disabled={!canMatchAll(draft)}>
            {t('categories.ruleMatchAll')}
          </option>
          <option value="any">{t('categories.ruleMatchAny')}</option>
        </select>
        <span>{t('categories.ruleOfThese')}</span>
      </div>
      {!canMatchAll(draft) && (
        <p id={hintId} className={styles.muted}>
          {t('categories.ruleOnlyAny')}
        </p>
      )}

      <ConditionEditor
        rows={draft.rows}
        judged={t(variants ? 'categories.ruleVariantsHint' : 'categories.ruleRecordsHint')}
        noneText={t('categories.ruleNone')}
        maxRows={MAX_RULE_ROWS}
        attributes={attributes}
        groupsOf={groupsOf}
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
            facetFilter: all && !variants ? mergeCriteria(others.map(one => one.criterion)) : {},
            countValues: !variants
          };
        }}
        onAdd={() => onChange(withEmptyRow(draft))}
        onRemove={key => onChange({ ...draft, rows: withoutRow(draft.rows, key) })}
        onField={(key, { field, attributeId }) =>
          onChange(withField(draft, key, field, attributeId))
        }
        onCriteria={(key, change) => onChange(withCriteria(draft, key, change))}
      />
    </>
  );
};
