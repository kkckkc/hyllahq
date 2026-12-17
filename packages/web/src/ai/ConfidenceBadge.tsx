import type { AiConfidenceLevel } from '@hyllahq/api-types/aiContract';
import { format, t } from '../i18n/i18n';
import styles from './Ai.module.css';

const levelLabel = (level: AiConfidenceLevel) =>
  level === 'high'
    ? t('ai.confidenceHigh')
    : level === 'medium'
      ? t('ai.confidenceMedium')
      : t('ai.confidenceLow');

/** How sure the provider is: its level, and its score as a percentage. */
export const ConfidenceBadge = ({
  level,
  score
}: {
  level: AiConfidenceLevel;
  /** From 0 to 1 */
  score: number;
}) => (
  <span className={styles.confidence} data-level={level}>
    {t('ai.confidence', {
      level: levelLabel(level),
      percent: format().percent(Math.round(score * 100))
    })}
  </span>
);
