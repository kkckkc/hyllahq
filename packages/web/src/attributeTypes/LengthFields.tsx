import { t } from '../i18n/i18n';
import { NumberField } from '@hyllahq/components/NumberField';
import styles from '../attributes/AttributeDialog.module.css';
import type { SettingsProps } from './widget';

/** The fewest and most characters of a text. */
export const LengthFields = ({
  draft,
  change,
  maximumLabel = t('attributeTypes.maximumLength')
}: SettingsProps & { maximumLabel?: string }) => (
  <div className={styles.row}>
    <NumberField
      label={t('attributeTypes.minimumLength')}
      min={1}
      step={1}
      value={draft.minLength}
      onValueChange={minLength => change({ minLength })}
    />
    <NumberField
      label={maximumLabel}
      min={1}
      step={1}
      value={draft.maxLength}
      onValueChange={maxLength => change({ maxLength })}
    />
  </div>
);
