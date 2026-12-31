import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { ChoiceSelect } from '../channels/ChoiceSelect';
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
    <ChoiceSelect
      label={t('conditions.match')}
      className={styles.short}
      value={match}
      items={[
        { value: 'all', label: t('conditions.matchAll') },
        { value: 'any', label: t('conditions.matchAny') }
      ]}
      onChange={next => onChange(next as RecordFilter['match'])}
    />
    <span>{t('conditions.matchOf')}</span>
  </>
);
