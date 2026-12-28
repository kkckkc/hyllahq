import { t } from '../i18n/i18n';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  DELIVERY_FORMATS,
  type DeliveryFormat,
  DELIVERY_METHODS,
  type DeliveryConfig,
  type DeliveryMethod,
  type DeliveryRecurrence,
  type DeliveryTarget,
  type FeedFormat,
  isFeedFormat,
  type RollbackSetup,
  supportsFastPath,
  supportsReleases,
  MIN_DELIVERY_INTERVAL_MINUTES
} from '@hyllahq/api-types/deliveriesContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { amazonDraftOf, amazonSettingsOf, fastPathWithin, offerFieldsOf } from './amazonDraft';
import { AmazonSettingsFields } from './AmazonSettingsFields';
import { merchantDraftOf, merchantSettingsOf } from './merchantDraft';
import { MerchantSettingsFields } from './MerchantSettingsFields';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { useCan } from '../auth/workspaceAccess';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { DeliveryRuleEditor, type DeliveryRuleRow, validationRulesOf } from './DeliveryRuleEditor';
import { DeliveryTemplateEditor } from './DeliveryTemplateEditor';
import { gdsnDraftOf, gdsnSettingsOf } from './gdsnDraft';
import { FastPathFields } from './FastPathFields';
import { FollowsField } from './FollowsField';
import { GdsnSettingsFields } from './GdsnSettingsFields';
import { columnRowsOf, templateOf } from './deliveryTemplateDraft';

export const METHOD_LABELS = {
  get file() {
    return t('channels.deliveryMethodFile');
  },
  get http() {
    return t('channels.deliveryMethodHttp');
  },
  get s3() {
    return t('channels.deliveryMethodS3');
  },
  get sftp() {
    return t('channels.deliveryMethodSftp');
  },
  get amazon() {
    return t('channels.deliveryMethodAmazon');
  },
  get google_merchant() {
    return t('channels.deliveryMethodMerchant');
  }
};

export const FORMAT_NAMES: Record<DeliveryFormat, () => string> = {
  json: () => 'JSON',
  csv: () => 'CSV',
  google_xml: () => t('channels.deliveryFormatGoogle'),
  openai_jsonl: () => t('channels.deliveryFormatOpenAi'),
  bmecat_xml: () => t('channels.deliveryFormatBmecat'),
  gdsn_xml: () => t('channels.deliveryFormatGdsn'),
  amazon_listings: () => t('channels.deliveryFormatAmazon'),
  google_merchant: () => t('channels.deliveryFormatMerchant')
};

const FEED_HINTS: Record<FeedFormat, () => string> = {
  google_xml: () => t('channels.deliveryFeedHint'),
  openai_jsonl: () => t('channels.deliveryOpenAiFeedHint'),
  bmecat_xml: () => t('channels.deliveryBmecatHint')
};

type RecurrenceType = 'none' | DeliveryRecurrence['type'];

const WEEKDAYS = [
  () => t('channels.sunday'),
  () => t('channels.monday'),
  () => t('channels.tuesday'),
  () => t('channels.wednesday'),
  () => t('channels.thursday'),
  () => t('channels.friday'),
  () => t('channels.saturday')
];

const recurrenceOf = (
  type: RecurrenceType,
  minutes: string,
  time: string,
  weekday: string
): DeliveryRecurrence | null => {
  if (type === 'interval') return { type, minutes: Number(minutes) };
  if (type === 'daily') return { type, timeUtc: time };
  if (type === 'weekly') return { type, timeUtc: time, weekdayUtc: Number(weekday) };
  return null;
};

const configOf = (method: DeliveryMethod, config: Record<string, string>): DeliveryConfig => {
  const text = (key: string) => config[key]?.trim() || undefined;
  if (method === 'http') return { url: text('url') };
  if (method === 's3') {
    return {
      bucket: text('bucket'),
      prefix: text('prefix'),
      region: text('region'),
      endpoint: text('endpoint'),
      access_key_id: text('access_key_id')
    };
  }
  if (method === 'sftp') {
    return {
      host: text('host'),
      port: text('port') ? Number(text('port')) : undefined,
      path: text('path'),
      username: text('username'),
      host_key_sha256: text('host_key_sha256')
    };
  }
  return {};
};

const SECRET_LABELS = {
  get http() {
    return t('channels.signingSecret');
  },
  get s3() {
    return t('channels.secretAccessKey');
  },
  get sftp() {
    return t('channels.passwordOrPrivateKey');
  },
  get amazon() {
    return t('channels.amazonClientSecret');
  },
  get google_merchant() {
    return t('channels.merchantServiceAccountKey');
  }
};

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

/** Creates or edits where a channel's export is delivered, and when. */
export const DeliveryTargetDialog = ({
  channel,
  target,
  onClose
}: {
  channel: Channel;
  target: DeliveryTarget | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [name, setName] = useState(target?.name ?? '');
  const [method, setMethod] = useState<DeliveryMethod>(target?.method ?? 'file');
  const [format, setFormat] = useState<DeliveryFormat>(target?.format ?? 'json');
  const [locale, setLocale] = useState(target?.locale ?? '');
  const canConfigureRollback = useCan('data.view');
  const currentRollback = target?.rollback_enabled ? 'track' : 'off';
  const [rollback, setRollback] = useState<RollbackSetup>(currentRollback);
  const [enabled, setEnabled] = useState(target?.enabled ?? true);
  const [config, setConfig] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(target?.config ?? {}).map(([k, v]) => [k, String(v)]))
  );
  const [secret, setSecret] = useState('');
  const [gdsn, setGdsn] = useState(() => gdsnDraftOf(target?.gdsn ?? null));
  const [amazon, setAmazon] = useState(() => amazonDraftOf(target?.amazon ?? null));
  const [refreshToken, setRefreshToken] = useState('');
  const [merchant, setMerchant] = useState(() => merchantDraftOf(target?.merchant ?? null));
  const [chosenFollows, setFollows] = useState(target?.follows ?? null);
  const [followsMissing, setFollowsMissing] = useState(false);
  const follows = chosenFollows ?? (supportsReleases(format) ? null : 'live');
  const isAmazon = format === 'amazon_listings';
  const isMerchant = format === 'google_merchant';
  const [chosenFastPath, setFastPath] = useState(target?.fast_path ?? null);
  // An Amazon target updates its price and stock only
  const offerFields = isAmazon ? offerFieldsOf(amazon) : undefined;
  const canFastPath = supportsFastPath(method, format) && offerFields?.length !== 0;
  const fastPath = fastPathWithin(chosenFastPath, offerFields);
  // Neither a feed, a GDSN, an Amazon, a Merchant Center nor a fast path target can be rolled back
  const noRollback =
    isFeedFormat(format) ||
    format === 'gdsn_xml' ||
    isAmazon ||
    isMerchant ||
    (canFastPath && fastPath !== null);
  // The Amazon and the Merchant Center methods only go with their own formats
  const changeMethod = (next: DeliveryMethod) => {
    setMethod(next);
    if (next === 'amazon') setFormat('amazon_listings');
    else if (next === 'google_merchant') setFormat('google_merchant');
    else if (isAmazon || isMerchant) setFormat('json');
  };
  const changeFormat = (next: DeliveryFormat) => {
    setFormat(next);
    if (next === 'amazon_listings') setMethod('amazon');
    else if (next === 'google_merchant') setMethod('google_merchant');
    else if (method === 'amazon' || method === 'google_merchant') setMethod('file');
  };
  const [rules, setRules] = useState<DeliveryRuleRow[]>(() =>
    (target?.validation_rules ?? []).map(({ max_length, allowed_values, ...rule }) => ({
      ...rule,
      id: crypto.randomUUID(),
      maximum: max_length === undefined ? '' : String(max_length),
      values: (allowed_values ?? []).map(value => ({ id: crypto.randomUUID(), value }))
    }))
  );
  const [columns, setColumns] = useState(() =>
    target?.output_template ? columnRowsOf(target.output_template) : null
  );
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>(
    target?.recurrence?.type ?? 'none'
  );
  const recurrence = target?.recurrence;
  const [minutes, setMinutes] = useState(
    recurrence?.type === 'interval' ? String(recurrence.minutes) : '60'
  );
  const [time, setTime] = useState(
    recurrence && recurrence.type !== 'interval' ? recurrence.timeUtc : '06:00'
  );
  const [weekday, setWeekday] = useState(
    recurrence?.type === 'weekly' ? String(recurrence.weekdayUtc) : '1'
  );

  const setField = (key: string) => (value: string) => setConfig({ ...config, [key]: value });
  const field = (key: string) => config[key] ?? '';

  const save = useMutation({
    mutationFn: () => {
      const body = {
        workspace,
        channel: channel.code,
        name,
        method,
        format,
        locale,
        // Settled once, when the target is made or by someone who chooses for an undecided one
        ...(target?.follows == null && follows !== null ? { follows } : {}),
        enabled,
        config: configOf(method, config),
        validation_rules: validationRulesOf(rules),
        output_template: columns === null || isAmazon ? null : templateOf(columns),
        amazon: isAmazon ? amazonSettingsOf(amazon) : null,
        merchant: isMerchant ? merchantSettingsOf(merchant) : null,
        gdsn: format === 'gdsn_xml' ? gdsnSettingsOf(gdsn, method === 'sftp') : null,
        fast_path: canFastPath ? fastPath : null,
        // Tracking is turned off when a target becomes one that cannot be rolled back
        rollback: noRollback
          ? currentRollback === 'off'
            ? undefined
            : ('off' as const)
          : rollback === currentRollback || follows === 'live'
            ? undefined
            : rollback,
        recurrence:
          follows === 'releases' ? null : recurrenceOf(recurrenceType, minutes, time, weekday)
      };
      const secretValue =
        secret === ''
          ? undefined
          : isAmazon
            ? JSON.stringify({ client_secret: secret, refresh_token: refreshToken })
            : secret;
      return target
        ? api.deliveries.update({ ...body, id: target.id, secret: secretValue })
        : api.deliveries.create({ ...body, secret: secretValue });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['deliveries', workspace] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The form checks its own fields only, and these radio buttons are plain ones
    if (target === null && follows === null) {
      setFollowsMissing(true);
      event.currentTarget.querySelector<HTMLInputElement>('input[type=radio]:required')?.focus();
      return;
    }
    save.mutate();
  };

  const secretLabel = method === 'file' ? null : SECRET_LABELS[method];
  const keepsSecret = target !== null && target.method === method && target.has_secret;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{target ? target.name : t('channels.newDeliveryTarget')}</DialogTitle>
          <DialogDescription>{t('channels.deliveryTargetDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <TextField label={t('common.name')} required value={name} onChange={setName} />
            <Field>
              <FieldLabel>{t('channels.deliveryMethod')}</FieldLabel>
              <select
                className={styles.select}
                value={method}
                onChange={event => changeMethod(event.target.value as DeliveryMethod)}
              >
                {DELIVERY_METHODS.map(value => (
                  <option key={value} value={value}>
                    {METHOD_LABELS[value]}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('common.format')}</FieldLabel>
              <select
                aria-label={t('common.format')}
                className={styles.select}
                value={format}
                onChange={event => changeFormat(event.target.value as DeliveryFormat)}
              >
                {DELIVERY_FORMATS.map(value => (
                  <option key={value} value={value}>
                    {FORMAT_NAMES[value]()}
                  </option>
                ))}
              </select>
            </Field>
            {isFeedFormat(format) && <p className={styles.muted}>{FEED_HINTS[format]()}</p>}
            {format === 'gdsn_xml' && (
              <p className={styles.muted}>{t('channels.deliveryGdsnHint')}</p>
            )}
            {isAmazon && <p className={styles.muted}>{t('channels.deliveryAmazonHint')}</p>}
            {isMerchant && <p className={styles.muted}>{t('channels.deliveryMerchantHint')}</p>}
            <FollowsField
              target={target}
              format={format}
              value={follows}
              missing={followsMissing && follows === null}
              onChange={setFollows}
            />
            <TextField label={t('common.locale')} value={locale} onChange={setLocale} />
            {canConfigureRollback && !noRollback && follows !== 'live' && (
              <Field>
                <FieldLabel>{t('channels.rollbackTracking')}</FieldLabel>
                <select
                  aria-label={t('channels.rollbackTracking')}
                  className={styles.select}
                  value={rollback}
                  onChange={event => {
                    setRollback(event.target.value as RollbackSetup);
                  }}
                >
                  <option value="off">{t('channels.rollbackTrackingOff')}</option>
                  <option value="track">{t('channels.rollbackTrackingOn')}</option>
                  <option value="empty">{t('channels.rollbackTrackingEmpty')}</option>
                </select>
              </Field>
            )}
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
            {secretLabel !== null && (
              <Field>
                <FieldLabel>{secretLabel}</FieldLabel>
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
            {follows !== 'releases' && (
              <>
                <Field>
                  <FieldLabel>{t('channels.schedule')}</FieldLabel>
                  <select
                    className={styles.select}
                    value={recurrenceType}
                    onChange={event => setRecurrenceType(event.target.value as RecurrenceType)}
                  >
                    <option value="none">{t('channels.manualOnly')}</option>
                    <option value="interval">{t('channels.everyFewMinutes')}</option>
                    <option value="daily">{t('channels.everyDay')}</option>
                    <option value="weekly">{t('channels.everyWeek')}</option>
                  </select>
                </Field>
                {recurrenceType === 'interval' && (
                  <Field>
                    <FieldLabel>{t('channels.minutesBetween')}</FieldLabel>
                    <Input
                      type="number"
                      min={MIN_DELIVERY_INTERVAL_MINUTES}
                      required
                      value={minutes}
                      onChange={event => setMinutes(event.target.value)}
                    />
                  </Field>
                )}
                {recurrenceType === 'weekly' && (
                  <Field>
                    <FieldLabel>{t('channels.weekday')}</FieldLabel>
                    <select
                      className={styles.select}
                      value={weekday}
                      onChange={event => setWeekday(event.target.value)}
                    >
                      {WEEKDAYS.map((label, index) => (
                        <option key={label()} value={String(index)}>
                          {label()}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {(recurrenceType === 'daily' || recurrenceType === 'weekly') && (
                  <TextField
                    label={t('channels.timeUtc')}
                    required
                    value={time}
                    onChange={setTime}
                  />
                )}
              </>
            )}
            {canFastPath && (
              <FastPathFields
                channel={channel}
                only={offerFields}
                value={fastPath}
                onChange={setFastPath}
              />
            )}
            <label className={styles.inline}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={event => setEnabled(event.target.checked)}
              />
              {follows === 'releases'
                ? t('channels.deliveryEnabledReleases')
                : t('channels.deliveryEnabled')}
            </label>
            {format !== 'amazon_listings' && (
              <DeliveryTemplateEditor
                channel={channel}
                rows={columns}
                onChange={setColumns}
                feed={
                  isFeedFormat(format) || format === 'gdsn_xml'
                    ? format
                    : isMerchant
                      ? 'google_xml'
                      : null
                }
              />
            )}
            <DeliveryRuleEditor rows={rules} onChange={setRules} />
            {save.error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={save.isPending}>
              {t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
