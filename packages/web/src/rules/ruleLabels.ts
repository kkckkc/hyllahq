import type {
  Rule,
  RuleKind,
  RuleRunTime,
  RuleSeverity,
  RuleStatus
} from '@hyllahq/api-types/rulesContract';
import { t } from '../i18n/i18n';

export const kindLabel = (kind: RuleKind) =>
  ({
    default: t('rules.kindDefault'),
    copy: t('rules.kindCopy'),
    derive: t('rules.kindDerive'),
    calculate: t('rules.kindCalculate'),
    map: t('rules.kindMap')
  })[kind];

/** Why a rule could not write a value. */
export const errorLabel = (code: string) =>
  ({
    missing_input: t('rules.errorMissingInput'),
    division_by_zero: t('rules.errorDivisionByZero'),
    invalid_result: t('rules.errorInvalidResult'),
    no_pair: t('rules.errorNoPair'),
    refused: t('rules.errorRefused')
  })[code] ?? code;

export const statusLabel = (status: RuleStatus) =>
  ({
    draft: t('rules.statusDraft'),
    active: t('rules.statusActive'),
    paused: t('rules.statusPaused')
  })[status];

/** When a rule runs. */
export const runsLabel = (runs: RuleRunTime) =>
  ({
    on_change: t('rules.runsOnChange'),
    nightly: t('rules.runsNightly'),
    manual: t('rules.runsManual')
  })[runs];

/** Whether a rule checks values, also while it is a draft. */
export const isCheck = ({ check, draft }: Pick<Rule, 'check' | 'draft'>) =>
  Boolean(draft ? draft.check : check);

export const severityLabel = (severity: RuleSeverity) =>
  ({ warning: t('rules.severityWarning'), blocking: t('rules.severityBlocking') })[severity];

/** What deleting a rule does, for the question before it. */
export const deleteWarning = (rule: Pick<Rule, 'check' | 'draft' | 'status'>) =>
  rule.status === 'draft'
    ? t('rules.deleteDraft')
    : isCheck(rule)
      ? t('rules.deleteCheckWarning')
      : t('rules.deleteWarning');
