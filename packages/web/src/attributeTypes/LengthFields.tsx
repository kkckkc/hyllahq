import { t } from '../i18n/i18n';
import { NumberField } from '@hyllahq/components/NumberField';
import { SettingRow } from './SettingsGrid';
import type { SettingsProps } from './widget';

/** The fewest and most characters of a text. */
export const LengthFields = ({
  draft,
  change,
  maximumLabel = t('attributeTypes.maximumLength')
}: SettingsProps & { maximumLabel?: string }) => (
  <>
    <SettingRow label={t('attributeTypes.minimumLength')}>
      <NumberField
        min={1}
        step={1}
        value={draft.minLength}
        onValueChange={minLength => change({ minLength })}
      />
    </SettingRow>
    <SettingRow label={maximumLabel}>
      <NumberField
        min={1}
        step={1}
        value={draft.maxLength}
        onValueChange={maxLength => change({ maxLength })}
      />
    </SettingRow>
  </>
);
