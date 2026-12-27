import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Family } from '@hyllahq/api-types/entityTypesContract';
import { MAX_FILTER_CONDITIONS } from '@hyllahq/api-types/recordFilter';
import type { ReactNode } from 'react';
import { ConditionEditor } from '../criteria/ConditionEditor';
import {
  type ConditionRow,
  replaceRow,
  rowAbout,
  testsFor,
  withEmptyRow,
  withoutRow,
  withTest
} from '../criteria/conditionRows';
import { fieldLabel } from '../criteria/ConditionControls';
import { t } from '../i18n/i18n';
import { type FilterDraft, testsOf, withAttribute } from './ruleDraft';
import styles from './RuleEditorPage.module.css';
import { Segments } from './Segments';

/** Conditions on a record as a sentence: which records a rule is for, or what must hold of them. */
export const RuleConditions = ({
  lead,
  filter,
  noneText,
  entityTypeId,
  families,
  attributes,
  onChange
}: {
  /** The start of the sentence, before whether all or any must hold */
  lead: ReactNode;
  filter: FilterDraft;
  /** Said while there are no conditions */
  noneText: string;
  /** Empty until one is chosen */
  entityTypeId: string;
  families: Family[];
  attributes: Attribute[];
  onChange: (next: Partial<FilterDraft>) => void;
}) => {
  const { match, conditions } = filter;
  const usable = attributes.filter(attribute => !attribute.archived);
  const fields = [
    {
      label: t('conditions.groupProduct'),
      choices:
        families.length > 1 ? [{ field: 'family' as const, label: fieldLabel('family') }] : []
    },
    {
      label: t('conditions.groupAttributes'),
      choices: usable.map(({ id, label }) => ({
        field: 'attribute' as const,
        attributeId: id,
        label
      }))
    }
  ];
  const changeRow = (key: number, next: (row: ConditionRow) => ConditionRow) => {
    const row = conditions.find(one => one.key === key);
    if (row) onChange({ conditions: replaceRow(conditions, next(row)) });
  };
  return (
    <>
      <div className={styles.sentence}>
        {lead}
        <Segments
          label={t('conditions.match')}
          options={[
            { value: 'all', label: t('conditions.matchAll') },
            { value: 'any', label: t('conditions.matchAny') }
          ]}
          value={match}
          onChange={next => onChange({ match: next })}
        />
        <span>{t('conditions.matchOf')}</span>
      </div>
      <ConditionEditor
        inline
        rows={conditions}
        noneText={noneText}
        maxRows={MAX_FILTER_CONDITIONS}
        attributes={attributes}
        // The values to choose from are those of the entity type
        groupsOf={() => (entityTypeId === '' ? [] : fields)}
        testsOf={(row, attribute) => (attribute ? testsOf(attribute) : testsFor(row.field))}
        contextOf={() => ({
          entityTypeId,
          families,
          facetFilter: {},
          countValues: false,
          placed: false
        })}
        onAdd={() => onChange({ conditions: withEmptyRow(conditions) })}
        onRemove={key => onChange({ conditions: withoutRow(conditions, key) })}
        onField={(key, { field, attributeId }) => {
          const attribute = attributes.find(({ id }) => id === attributeId);
          changeRow(key, row => (attribute ? withAttribute(row, attribute) : rowAbout(key, field)));
        }}
        onTest={(key, test) => changeRow(key, row => withTest(row, test))}
        onAsked={(key, asked) =>
          changeRow(key, row => ({ ...row, asked: { ...row.asked, ...asked } }))
        }
        onValue={(key, value) => changeRow(key, row => ({ ...row, value }))}
      />
    </>
  );
};
