import type { RuleStatus } from '@hyllahq/api-types/rulesContract';
import { statusLabel } from './ruleLabels';
import styles from './RuleStatus.module.css';

/** Where a rule is in its life. */
export const RuleStatusBadge = ({ status }: { status: RuleStatus }) => (
  <span className={`${styles.badge} ${status === 'draft' ? '' : styles[status]}`}>
    {statusLabel(status)}
  </span>
);
