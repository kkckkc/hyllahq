import { MAX_FILTER_CONDITIONS } from '@hyllahq/api-types/recordFilter';
import { Button } from '@hyllahq/components/Button';
import { useId } from 'react';
import { ConditionEditor } from '../criteria/ConditionEditor';
import {
  type ConditionRow,
  replaceRow,
  rowAbout,
  withEmptyRow,
  withoutRow,
  withTest
} from '../criteria/conditionRows';
import { MatchSelect } from '../criteria/MatchSelect';
import { useConditionFields } from '../criteria/useConditionFields';
import { t } from '../i18n/i18n';
import styles from './FacetPanel.module.css';
import { filterOfDraft, type FilterDraft, finishedRows } from './filterDraft';
import { type TakesFocus, useSwitchFocus } from './useSwitchFocus';

/** The filter of the list as conditions, which can say what the filter panel cannot. */
export const FilterEditor = ({
  entityTypeId,
  draft,
  onChange,
  onPanel,
  takesFocus
}: {
  entityTypeId: string;
  draft: FilterDraft;
  /** `typing` tells that more is likely to follow */
  onChange: (change: Partial<FilterDraft>, typing?: boolean) => void;
  /** Goes back to the filter panel; null when that cannot show the conditions */
  onPanel: (() => void) | null;
  takesFocus: TakesFocus;
}) => {
  const reasonId = useId();
  const button = useSwitchFocus(takesFocus);
  // Untouched rows need no attributes, and what is offered only depends on families
  const { attributes, groups, contextOf } = useConditionFields({
    entityTypeId,
    filter: filterOfDraft(draft, [])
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
    <section className={styles.panel} aria-label={t('conditions.title')}>
      <div className={styles.sentence}>
        <span>{t('catalog.recordsThatMatch')}</span>
        <MatchSelect match={draft.match} onChange={match => onChange({ match })} />
      </div>
      <ConditionEditor
        rows={rows}
        judged={t('catalog.conditionsJudged')}
        noneText={t('catalog.conditionsNone')}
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
      <Button
        ref={button}
        variant="outline"
        tone="neutral"
        size="sm"
        disabled={onPanel === null}
        aria-describedby={onPanel === null ? reasonId : undefined}
        onClick={() => {
          takesFocus.current = true;
          onPanel?.();
        }}
      >
        {t('catalog.usePanel')}
      </Button>
      {onPanel === null && (
        <p id={reasonId} className={styles.note}>
          {t('catalog.panelCannotShow')}
        </p>
      )}
    </section>
  );
};
