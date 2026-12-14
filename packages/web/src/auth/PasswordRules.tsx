import { passwordRuleLabel } from '../i18n/labels';
import { passwordRules, unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import styles from './PasswordRules.module.css';

/** The rules of a new password, ticked off as it is typed. */
export const PasswordRules = ({
  password,
  personal
}: {
  password: string;
  /** Names and addresses the password must not contain */
  personal?: readonly (string | null | undefined)[];
}) => {
  const unmet = unmetPasswordRules(password, personal);
  return (
    <ul className={styles.rules}>
      {passwordRules.map(rule => {
        const met = password !== '' && !unmet.includes(rule);
        return (
          <li key={rule} data-met={met || undefined}>
            <span aria-hidden="true">{met ? '✓' : '·'}</span>
            {passwordRuleLabel(rule)}
          </li>
        );
      })}
    </ul>
  );
};
