import { Button } from '@hyllahq/components/Button';
import { useId } from 'react';
import { CriteriaEditor } from '../criteria/CriteriaEditor';
import { t } from '../i18n/i18n';
import styles from './FacetPanel.module.css';
import type { FilterDraft } from './filterDraft';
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
  return (
    <section className={styles.panel} aria-label={t('conditions.title')}>
      <CriteriaEditor
        entityTypeId={entityTypeId}
        draft={draft}
        noneText={t('catalog.conditionsNone')}
        onChange={onChange}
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
