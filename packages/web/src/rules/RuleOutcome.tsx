import { MAX_CHECK_MESSAGE, ruleSeverities } from '@hyllahq/api-types/rulesContract';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Textarea } from '@hyllahq/components/Textarea';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { RuleDraft } from './ruleDraft';
import styles from './RuleEditorPage.module.css';
import { severityLabel } from './ruleLabels';
import { Segments } from './Segments';

type Outcome = Pick<RuleDraft, 'severity' | 'message'>;

/** What happens to a record that fails a check, and what is said about it. */
export const RuleOutcome = ({
  severity,
  message,
  onChange
}: Outcome & { onChange: (next: Partial<Outcome>) => void }) => {
  const workspace = useWorkspaceId();
  // A text area does not find the label and hint of its field by itself, as an input does
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <>
      <Segments
        label={t('rules.rowOtherwise')}
        options={ruleSeverities.map(value => ({ value, label: severityLabel(value) }))}
        value={severity}
        onChange={next => onChange({ severity: next })}
      />
      <p className={styles.note}>
        {severity === 'blocking' ? t('rules.severityBlockingHint') : t('rules.severityWarningHint')}
      </p>
      <Field>
        <FieldLabel htmlFor={id}>{t('rules.checkMessage')}</FieldLabel>
        <Textarea
          id={id}
          aria-describedby={hintId}
          required
          rows={2}
          maxLength={MAX_CHECK_MESSAGE}
          value={message}
          onChange={event => onChange({ message: event.target.value })}
        />
        <FieldDescription id={hintId}>{t('rules.checkMessageHint')}</FieldDescription>
      </Field>
      <p className={styles.note}>
        {t('rules.assetRulesElsewhere')}{' '}
        <Link to="/$workspace/channels" params={{ workspace }}>
          {t('rules.assetRulesShow')}
        </Link>
      </p>
    </>
  );
};
