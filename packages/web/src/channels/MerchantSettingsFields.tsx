import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { t } from '../i18n/i18n';
import type { MerchantDraft } from './merchantDraft';

/** Where a Merchant Center target puts its products. */
export const MerchantSettingsFields = ({
  draft,
  onChange
}: {
  draft: MerchantDraft;
  onChange: (draft: MerchantDraft) => void;
}) => {
  const text = (label: string, key: keyof MerchantDraft) => (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Input
        required
        value={draft[key]}
        onChange={event => onChange({ ...draft, [key]: event.target.value })}
      />
    </Field>
  );
  return (
    <>
      {text(t('channels.merchantId'), 'merchantId')}
      {text(t('channels.merchantDataSource'), 'dataSource')}
      {text(t('channels.merchantContentLanguage'), 'contentLanguage')}
      {text(t('channels.merchantFeedLabel'), 'feedLabel')}
    </>
  );
};
