import { MAX_FILTER_CONDITIONS } from '@hyllahq/api-types/recordFilter';
import { type FilterDraft, filterOfDraft, finishedRows } from '../catalog/filterDraft';
import { t } from '../i18n/i18n';
import styles from './ConditionEditor.module.css';
import { ConditionEditor } from './ConditionEditor';
import {
  type ConditionRow,
  type OwnScope,
  replaceRow,
  rowAbout,
  withEmptyRow,
  withoutRow,
  withTest
} from './conditionRows';
import { MatchSelect } from './MatchSelect';
import { useConditionFields } from './useConditionFields';

/** Which records match, as conditions of which all or any must hold. */
export const CriteriaEditor = ({
  entityTypeId,
  draft,
  noneText,
  own,
  onChange
}: {
  entityTypeId: string;
  draft: FilterDraft;
  /** Says what is included while there are no conditions */
  noneText: string;
  /** Where completeness and readiness are always read, for criteria that cannot choose it */
  own?: OwnScope | undefined;
  /** `typing` tells that more is likely to follow */
  onChange: (change: Partial<FilterDraft>, typing?: boolean) => void;
}) => {
  // Untouched rows need no attributes, and what is offered only depends on families
  const { attributes, groups, contextOf } = useConditionFields({
    entityTypeId,
    filter: filterOfDraft(draft, []),
    // What is ready is checked after the search, where other ways to match cannot be told
    without: own !== undefined && draft.match === 'any' ? ['readiness'] : [],
    own
  });
  const finished = finishedRows(draft, attributes);
  const { rows } = draft;
  const changeRow = (
    key: number,
    change: (row: ConditionRow) => ConditionRow,
    typing: boolean = false
  ) => {
    const row = rows.find(one => one.key === key);
    if (row) onChange({ rows: replaceRow(rows, change(row)) }, typing);
  };
  return (
    <>
      <div className={styles.sentence}>
        <span>{t('catalog.recordsThatMatch')}</span>
        <MatchSelect match={draft.match} onChange={match => onChange({ match })} />
      </div>
      <ConditionEditor
        rows={rows}
        judged={t('catalog.conditionsJudged')}
        noneText={noneText}
        maxRows={MAX_FILTER_CONDITIONS}
        attributes={attributes}
        groupsOf={() => groups}
        noteOf={({ key }) =>
          finished.some(one => one.row.key === key) ? undefined : t('catalog.conditionUnfinished')
        }
        contextOf={({ key }) =>
          contextOf(finished.filter(one => one.row.key !== key).map(one => one.condition))
        }
        onAdd={() => onChange({ rows: withEmptyRow(rows) })}
        onRemove={key => onChange({ rows: withoutRow(rows, key) })}
        onField={(key, { field, attributeId }) =>
          changeRow(key, () =>
            rowAbout(
              key,
              field,
              attributes.find(one => one.id === attributeId)
            )
          )
        }
        onTest={(key, test) => changeRow(key, row => withTest(row, test))}
        onAsked={(key, asked) =>
          changeRow(key, row => ({ ...row, asked: { ...row.asked, ...asked } }), 'text' in asked)
        }
        onValue={(key, value) => changeRow(key, row => ({ ...row, value }), true)}
      />
    </>
  );
};
