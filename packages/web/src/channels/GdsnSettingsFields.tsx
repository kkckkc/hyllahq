import type { Channel } from '@hyllahq/api-types/channelsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { t } from '../i18n/i18n';
import { relationTypesQuery } from '../relations/relationQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import type { GdsnDraft } from './gdsnDraft';

/** What a GDSN target sends besides where its files go. */
export const GdsnSettingsFields = ({
  channel,
  locale,
  sftp,
  draft,
  onChange
}: {
  channel: Channel;
  /** The locale of the target, which is always sent. */
  locale: string;
  sftp: boolean;
  draft: GdsnDraft;
  onChange: (draft: GdsnDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(relationTypesQuery(workspace));
  // A packaging hierarchy needs a count on its relations
  const packaging = (types.data ?? []).filter(type =>
    type.fields.some(field => field.kind === 'integer')
  );
  const quantities =
    packaging
      .find(type => type.code === draft.relationType)
      ?.fields.filter(field => field.kind === 'integer') ?? [];
  const locales = channel.locale_codes.filter(code => code !== locale);

  const text = (
    key: 'informationProviderGln' | 'informationProviderName' | 'dataPoolGln' | 'targetMarket',
    label: string,
    pattern?: string
  ) => (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Input
        required
        pattern={pattern}
        value={draft[key]}
        onChange={event => onChange({ ...draft, [key]: event.target.value })}
      />
    </Field>
  );

  return (
    <Fieldset>
      <FieldsetLegend>{t('channels.gdsnSettings')}</FieldsetLegend>
      <div className={styles.links}>
        {text('informationProviderGln', t('channels.gdsnProviderGln'), '[0-9]{13}')}
        {text('informationProviderName', t('channels.gdsnProviderName'))}
        {text('dataPoolGln', t('channels.gdsnPoolGln'), '[0-9]{13}')}
        {text('targetMarket', t('channels.gdsnTargetMarket'), '[0-9]{3}')}
        <Field>
          <FieldLabel>{t('channels.gdsnRecipients')}</FieldLabel>
          <Input
            value={draft.recipients}
            onChange={event => onChange({ ...draft, recipients: event.target.value })}
          />
        </Field>
        {locales.length > 0 && (
          <Fieldset>
            <FieldsetLegend>{t('channels.gdsnAdditionalLocales')}</FieldsetLegend>
            {locales.map(code => (
              <label key={code} className={styles.inline}>
                <input
                  type="checkbox"
                  checked={draft.additionalLocales.includes(code)}
                  onChange={event =>
                    onChange({
                      ...draft,
                      additionalLocales: event.target.checked
                        ? [...draft.additionalLocales, code]
                        : draft.additionalLocales.filter(item => item !== code)
                    })
                  }
                />
                {code}
              </label>
            ))}
          </Fieldset>
        )}
        <Field>
          <FieldLabel>{t('channels.gdsnHierarchy')}</FieldLabel>
          <select
            aria-label={t('channels.gdsnHierarchy')}
            className={styles.select}
            value={draft.relationType}
            onChange={event => {
              const type = packaging.find(item => item.code === event.target.value);
              onChange({
                ...draft,
                relationType: event.target.value,
                quantityField: type?.fields.find(field => field.kind === 'integer')?.key ?? ''
              });
            }}
          >
            <option value="">{t('channels.gdsnNoHierarchy')}</option>
            {packaging.map(type => (
              <option key={type.code} value={type.code}>
                {type.label}
              </option>
            ))}
          </select>
        </Field>
        {quantities.length > 1 && (
          <Field>
            <FieldLabel>{t('channels.gdsnQuantityField')}</FieldLabel>
            <select
              aria-label={t('channels.gdsnQuantityField')}
              className={styles.select}
              value={draft.quantityField}
              onChange={event => onChange({ ...draft, quantityField: event.target.value })}
            >
              {quantities.map(field => (
                <option key={field.key} value={field.key}>
                  {field.key}
                </option>
              ))}
            </select>
          </Field>
        )}
        {sftp && (
          <Field>
            <FieldLabel>{t('channels.gdsnResponsePath')}</FieldLabel>
            <Input
              value={draft.responsePath}
              onChange={event => onChange({ ...draft, responsePath: event.target.value })}
            />
          </Field>
        )}
      </div>
    </Fieldset>
  );
};
