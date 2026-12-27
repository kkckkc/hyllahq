import type { SkipReason } from '@hyllahq/api-types/rulesContract';
import { t } from '../i18n/i18n';

/** Why a rule leaves a value as it is. */
export const skipLabel = (reason: SkipReason) =>
  ({
    has_value: t('rules.skipHasValue'),
    already_filled: t('rules.skipAlreadyFilled'),
    outranked: t('rules.skipOutranked'),
    inherited: t('rules.skipInherited'),
    not_in_family: t('rules.skipNotInFamily'),
    no_result: t('rules.skipNoResult'),
    not_accepted: t('rules.skipNotAccepted')
  })[reason];
