import {
  DELIVERY_FORMATS,
  DELIVERY_METHODS,
  type DeliveryFormat,
  isFeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { AmazonSettingsFields } from '../channels/AmazonSettingsFields';
import styles from '../channels/ChannelsPage.module.css';
import { deliveryMethodsQuery } from '../channels/deliveryQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { GdsnSettingsFields } from '../channels/GdsnSettingsFields';
import { MerchantSettingsFields } from '../channels/MerchantSettingsFields';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  FEED_HINTS,
  FORMAT_NAMES,
  METHOD_LABELS,
  METHOD_TEXTS,
  SECRET_LABELS
} from './deliveryLabels';
import { Modes } from './Modes';
import targetStyles from './Targets.module.css';
import type { TargetDraft } from './useTargetDraft';

const TextField = ({
  label,
  value,
  onChange,
  required,
  type
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
}) => (
  <Field>
    <FieldLabel>{label}</FieldLabel>
    <Input
      required={required}
      type={type}
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  </Field>
);

/** The languages a target is sent, of which every format takes one for now. */
const LanguagesField = ({ draft: { channel, locale, setLocale } }: { draft: TargetDraft }) => {
  const locales = useQuery(localesQuery(useWorkspaceId()));
  const labelOf = (code: string) => locales.data?.find(one => one.code === code)?.label ?? code;
  // A language the channel no longer has stays until another is chosen
  const codes = [...new Set([...channel.locale_codes, ...(locale === '' ? [] : [locale])])];
  return (
    <Field>
      <FieldLabel>{t('channels.language')}</FieldLabel>
      <ChoiceSelect
        label={t('channels.language')}
        value={locale}
        items={[
          ...codes.map(code => ({ value: code, label: labelOf(code) })),
          { value: '', label: t('targets.noLanguage') }
        ]}
        onChange={setLocale}
      />
      <FieldDescription>{t('targets.languagesHint')}</FieldDescription>
    </Field>
  );
};

/** Where a target is, what it takes and in which language. */
export const DestinationFields = ({ draft }: { draft: TargetDraft }) => {
  const {
    channel,
    target,
    method,
    changeMethod,
    format,
    changeFormat,
    locale,
    field,
    setField,
    secret,
    setSecret,
    refreshToken,
    setRefreshToken,
    keepsSecret,
    gdsn,
    setGdsn,
    amazon,
    setAmazon,
    merchant,
    setMerchant
  } = draft;
  const offered = useQuery(deliveryMethodsQuery(useWorkspaceId()));
  // Only development installations have the local one, but a target from there keeps showing it
  const methods = DELIVERY_METHODS.filter(
    value => value !== 'local' || value === target?.method || offered.data?.includes(value)
  );
  const isAmazon = format === 'amazon_listings';
  const isMerchant = format === 'google_merchant';
  return (
    <>
      <Modes
        legend={t('targets.whereTo')}
        value={method}
        modes={methods.map(value => ({
          value,
          label: METHOD_LABELS[value](),
          text: METHOD_TEXTS[value]()
        }))}
        onChange={changeMethod}
      />
      <div className={targetStyles.trio}>
        <Field>
          <FieldLabel>{t('common.format')}</FieldLabel>
          <ChoiceSelect
            label={t('common.format')}
            value={format}
            items={DELIVERY_FORMATS.map(value => ({ value, label: FORMAT_NAMES[value]() }))}
            onChange={value => changeFormat(value as DeliveryFormat)}
          />
        </Field>
        <LanguagesField draft={draft} />
        <TextField label={t('common.name')} required value={draft.name} onChange={draft.setName} />
      </div>
      {isFeedFormat(format) && <p className={styles.muted}>{FEED_HINTS[format]()}</p>}
      {format === 'gdsn_xml' && <p className={styles.muted}>{t('channels.deliveryGdsnHint')}</p>}
      {isAmazon && <p className={styles.muted}>{t('channels.deliveryAmazonHint')}</p>}
      {isMerchant && <p className={styles.muted}>{t('channels.deliveryMerchantHint')}</p>}
      {method === 'http' && (
        <TextField
          label={t('channels.url')}
          required
          type="url"
          value={field('url')}
          onChange={setField('url')}
        />
      )}
      {method === 's3' && (
        <>
          <TextField
            label={t('channels.bucket')}
            required
            value={field('bucket')}
            onChange={setField('bucket')}
          />
          <TextField
            label={t('channels.region')}
            required
            value={field('region')}
            onChange={setField('region')}
          />
          <TextField
            label={t('channels.pathPrefix')}
            value={field('prefix')}
            onChange={setField('prefix')}
          />
          <TextField
            label={t('channels.customEndpoint')}
            type="url"
            value={field('endpoint')}
            onChange={setField('endpoint')}
          />
          <TextField
            label={t('channels.accessKeyId')}
            required
            value={field('access_key_id')}
            onChange={setField('access_key_id')}
          />
        </>
      )}
      {method === 'sftp' && (
        <>
          <TextField
            label={t('channels.host')}
            required
            value={field('host')}
            onChange={setField('host')}
          />
          <TextField
            label={t('channels.port')}
            type="number"
            value={field('port')}
            onChange={setField('port')}
          />
          <TextField
            label={t('channels.directory')}
            value={field('path')}
            onChange={setField('path')}
          />
          <TextField
            label={t('channels.username')}
            required
            value={field('username')}
            onChange={setField('username')}
          />
          <TextField
            label={t('channels.hostKeyFingerprint')}
            required
            value={field('host_key_sha256')}
            onChange={setField('host_key_sha256')}
          />
        </>
      )}
      {method === 'local' && (
        <Field>
          <FieldLabel>{t('targets.subfolder')}</FieldLabel>
          <Input value={field('path')} onChange={event => setField('path')(event.target.value)} />
          <FieldDescription>{t('targets.subfolderHint')}</FieldDescription>
        </Field>
      )}
      {format === 'gdsn_xml' && (
        <GdsnSettingsFields
          channel={channel}
          locale={locale}
          sftp={method === 'sftp'}
          draft={gdsn}
          onChange={setGdsn}
        />
      )}
      {isAmazon && (
        <AmazonSettingsFields
          channel={channel}
          targetId={target?.format === 'amazon_listings' ? target.id : null}
          draft={amazon}
          onChange={setAmazon}
        />
      )}
      {isMerchant && <MerchantSettingsFields draft={merchant} onChange={setMerchant} />}
      {method !== 'file' && method !== 'local' && (
        <Field>
          <FieldLabel>{SECRET_LABELS[method]()}</FieldLabel>
          <Input
            type="password"
            autoComplete="new-password"
            required={!keepsSecret || refreshToken !== ''}
            placeholder={keepsSecret ? t('channels.secretKept') : undefined}
            value={secret}
            onChange={event => setSecret(event.target.value)}
          />
        </Field>
      )}
      {isAmazon && (
        <Field>
          <FieldLabel>{t('channels.amazonRefreshToken')}</FieldLabel>
          <Input
            type="password"
            autoComplete="new-password"
            required={!keepsSecret || secret !== ''}
            placeholder={keepsSecret ? t('channels.secretKept') : undefined}
            value={refreshToken}
            onChange={event => setRefreshToken(event.target.value)}
          />
        </Field>
      )}
    </>
  );
};
