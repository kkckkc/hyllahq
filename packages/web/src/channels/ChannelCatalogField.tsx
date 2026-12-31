import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { t } from '../i18n/i18n';
import { ChoiceSelect } from './ChoiceSelect';

/** The catalog a channel sends from; blank for the whole workspace. */
export const ChannelCatalogField = ({
  value,
  catalogs,
  onChange
}: {
  value: string;
  catalogs: Catalog[];
  onChange: (code: string) => void;
}) =>
  catalogs.length > 0 && (
    <Field>
      <FieldLabel>{t('common.catalog')}</FieldLabel>
      <ChoiceSelect
        label={t('common.catalog')}
        value={value}
        items={[
          { value: '', label: t('channels.nonePublishesTheWholeWorkspace') },
          ...catalogs.map(({ code, label }) => ({ value: code, label: `${label} (${code})` }))
        ]}
        onChange={onChange}
      />
    </Field>
  );
