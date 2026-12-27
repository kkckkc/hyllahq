import type { RuleKind, RuleStatus } from '@hyllahq/api-types/rulesContract';
import { t } from '../i18n/i18n';

export const kindLabel = (kind: RuleKind) =>
  ({
    default: t('rules.kindDefault'),
    copy: t('rules.kindCopy'),
    derive: t('rules.kindDerive'),
    calculate: t('rules.kindCalculate')
  })[kind];

/** Why a rule could not write a value. */
export const errorLabel = (code: string) =>
  ({
    missing_input: t('rules.errorMissingInput'),
    division_by_zero: t('rules.errorDivisionByZero'),
    invalid_result: t('rules.errorInvalidResult'),
    refused: t('rules.errorRefused')
  })[code] ?? code;

export const statusLabel = (status: RuleStatus) =>
  ({
    draft: t('rules.statusDraft'),
    active: t('rules.statusActive'),
    paused: t('rules.statusPaused')
  })[status];
