import { t } from '../../i18n/i18n';
import type { BulkSkipReason } from '@hyllahq/api-types/bulkActionsContract';

export const SKIP_LABELS: Record<BulkSkipReason, string> = {
  get owned_upstream() {
    return t('catalog.skipOwnedUpstream');
  },
  get not_in_family() {
    return t('catalog.skipNotInFamily');
  },
  get other_level() {
    return t('catalog.skipOtherLevel');
  },
  get overridden() {
    return t('catalog.skipOverridden');
  },
  get axis() {
    return t('catalog.skipAxis');
  },
  get forbidden() {
    return t('catalog.skipForbidden');
  },
  get has_value() {
    return t('catalog.skipHasValue');
  },
  get unchanged() {
    return t('catalog.skipUnchanged');
  },
  get changed_since() {
    return t('catalog.skipChangedSince');
  },
  get missing() {
    return t('catalog.skipMissing');
  },
  get must_propose() {
    return t('catalog.skipMustPropose');
  }
};

/** What a preview says will happen. */
export const changeText = ({
  values,
  records,
  proposed_values: proposed,
  failed
}: {
  values: number;
  /** With either, once each */
  records: number;
  proposed_values: number;
  failed: number;
}) => {
  const places = { records: t('catalog.recordCount', { count: records }) };
  const change =
    proposed === 0
      ? t('catalog.willChange', { ...places, values: t('catalog.valueCount', { count: values }) })
      : values === 0
        ? t('catalog.willPropose', {
            ...places,
            values: t('catalog.valueCount', { count: proposed })
          })
        : t('catalog.willChangeAndPropose', {
            ...places,
            values: t('catalog.valueCount', { count: values }),
            proposed: t('catalog.valueCount', { count: proposed })
          });
  return failed === 0 ? change : `${change} ${t('catalog.willBeRefused', { count: failed })}`;
};

/** What the dialog says it works on, when records have been ticked or filtered. */
export const selectedText = (n: number) => t('catalog.recordsAndVariantsSelected', { count: n });
