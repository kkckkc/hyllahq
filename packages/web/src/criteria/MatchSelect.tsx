import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { t } from '../i18n/i18n';
import styles from './ConditionEditor.module.css';

/** Whether all conditions must hold or any, in the middle of a sentence about them. */
export const MatchSelect = ({
  match,
  onChange
}: {
  match: RecordFilter['match'];
  onChange: (match: RecordFilter['match']) => void;
}) => (
  <>
    <select
      className={styles.select}
      aria-label={t('conditions.match')}
      value={match}
      onChange={event => onChange(event.target.value as RecordFilter['match'])}
    >
      <option value="all">{t('conditions.matchAll')}</option>
      <option value="any">{t('conditions.matchAny')}</option>
    </select>
    <span>{t('conditions.matchOf')}</span>
  </>
);
