import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { LISTING_STATUSES, SIGNAL_KINDS } from '@hyllahq/api-types/signalsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useId } from 'react';
import { useAccess } from '../auth/workspaceAccess';
import { AtLeast } from '../catalog/FacetPanel';
import { SignalBounds } from '../catalog/SignalBounds';
import { scoringOptions } from '../catalog/scoringOptions';
import { kindLabel, statusLabel } from '../catalog/signalFormat';
import { channelsQuery } from '../channels/channelQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoryTreesPage.module.css';
import { cleanRule } from './cleanRule';

type Option = { value: string; label: string };

/** Not a locale code: '' already stands for a signal about the whole channel. */
const ANY_LOCALE = '*';

const Choose = ({
  label,
  none,
  value,
  options,
  onChange,
  children
}: {
  label: string;
  /** What choosing nothing is called */
  none: Option;
  value: string | undefined;
  options: readonly Option[];
  onChange: (value: string | undefined) => void;
  children?: ReactNode;
}) => {
  const id = useId();
  // What is no longer offered still shows in the rule that holds it
  const kept =
    value === undefined || options.some(option => option.value === value)
      ? []
      : [{ value, label: value.replace('|', ' · ') }];
  return (
    <div className={styles.criterion}>
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <select
          id={id}
          className={styles.select}
          value={value ?? none.value}
          onChange={event =>
            onChange(event.target.value === none.value ? undefined : event.target.value)
          }
        >
          {[none, ...kept, ...options].map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      {/* Outside the field, whose label would otherwise name these controls too */}
      {children}
    </div>
  );
};

/** The criteria about channels, translations, completeness and what channels report. */
export const RuleQualityCriteria = ({
  rule,
  onChange
}: {
  rule: CategoryRule;
  onChange: (change: Partial<CategoryRule>) => void;
}) => {
  const workspace = useWorkspaceId();
  const access = useAccess();
  const readable = access ? localesAnywhere(access, 'data.view') : 'all';
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = (useQuery(localesQuery(workspace)).data ?? [])
    .filter(locale => readable === 'all' || readable.includes(locale.code))
    .map(({ code, label }) => ({ value: code, label }));
  const channelOptions = channels.map(({ code, label }) => ({ value: code, label }));
  const cleaned = cleanRule(rule);
  const scoring =
    rule.completeness_channel === undefined || rule.completeness_locale === undefined
      ? undefined
      : `${rule.completeness_channel}|${rule.completeness_locale}`;
  const signalChannel = channels.find(channel => channel.code === rule.signal_channel);
  const notFiltered = { value: '', label: t('categories.ruleNotFiltered') };
  const needsLimit = <p className={styles.muted}>{t('categories.ruleNeedsLimit')}</p>;
  const noBounds = { signal_statuses: undefined, signal_min: undefined, signal_max: undefined };

  return (
    <>
      {(channels.length > 0 || rule.channel !== undefined) && (
        <Choose
          label={t('categories.ruleChannelLabel')}
          none={{ value: '', label: t('categories.ruleAny') }}
          value={rule.channel}
          options={channelOptions}
          onChange={channel => onChange({ channel })}
        />
      )}
      {(rule.attribute_filters?.length ?? 0) > 0 &&
        (locales.length > 0 || rule.locale !== undefined) && (
          <Choose
            label={t('categories.ruleLocaleLabel')}
            none={{ value: '', label: t('categories.ruleAnyLocale') }}
            value={rule.locale}
            options={locales}
            onChange={locale => onChange({ locale })}
          />
        )}
      {(channels.length > 0 || scoring !== undefined) && (
        <Choose
          label={t('catalog.completenessFor')}
          none={notFiltered}
          value={scoring}
          options={scoringOptions(channels, readable)}
          onChange={value => {
            const [channel, locale] = value?.split('|') ?? [];
            onChange({
              completeness_channel: channel,
              completeness_locale: locale,
              ...(value === undefined
                ? { completeness_min: undefined, completeness_max: undefined }
                : {})
            });
          }}
        >
          {scoring !== undefined && (
            <>
              <label className={styles.inline}>
                <input
                  type="checkbox"
                  checked={rule.completeness_max !== undefined}
                  onChange={event =>
                    onChange({ completeness_max: event.target.checked ? 99 : undefined })
                  }
                />
                {t('catalog.incompleteOnly')}
              </label>
              <AtLeast
                value={rule.completeness_min}
                onChange={completeness_min => onChange({ completeness_min })}
              />
              {cleaned.completeness_channel === undefined && needsLimit}
            </>
          )}
        </Choose>
      )}
      {(locales.length > 0 || rule.outdated_locale !== undefined) && (
        <Choose
          label={t('catalog.translation')}
          none={{ value: '', label: t('catalog.anyTranslationState') }}
          value={rule.outdated_locale}
          options={locales.map(({ value, label }) => ({
            value,
            label: t('catalog.outdatedIn', { locale: label })
          }))}
          onChange={outdated_locale => onChange({ outdated_locale })}
        />
      )}
      {(channels.length > 0 || rule.signal_channel !== undefined) && (
        <Choose
          label={t('categories.ruleSignalChannelLabel')}
          none={notFiltered}
          value={rule.signal_channel}
          options={channelOptions}
          onChange={signal_channel =>
            onChange({
              signal_channel,
              signal_locale: undefined,
              ...(signal_channel === undefined ? { signal_kind: undefined, ...noBounds } : {})
            })
          }
        />
      )}
      {rule.signal_channel !== undefined && (
        <>
          <Choose
            label={t('signals.filterKind')}
            none={notFiltered}
            value={rule.signal_kind}
            options={SIGNAL_KINDS.map(kind => ({ value: kind, label: kindLabel(kind) }))}
            onChange={kind =>
              onChange({ signal_kind: kind as CategoryRule['signal_kind'], ...noBounds })
            }
          >
            {rule.signal_kind !== undefined && (
              <>
                {rule.signal_kind === 'listing_status' ? (
                  LISTING_STATUSES.map(status => (
                    <label key={status} className={styles.inline}>
                      <input
                        type="checkbox"
                        checked={rule.signal_statuses?.includes(status) ?? false}
                        onChange={event => {
                          const rest = (rule.signal_statuses ?? []).filter(one => one !== status);
                          const next = event.target.checked ? [...rest, status] : rest;
                          onChange({ signal_statuses: next.length > 0 ? next : undefined });
                        }}
                      />
                      {statusLabel(status)}
                    </label>
                  ))
                ) : (
                  <SignalBounds
                    kind={rule.signal_kind}
                    min={rule.signal_min}
                    max={rule.signal_max}
                    onChange={({ min, max }) => onChange({ signal_min: min, signal_max: max })}
                  />
                )}
                {cleaned.signal_kind === undefined && needsLimit}
              </>
            )}
          </Choose>
          {rule.signal_kind !== undefined && (
            <Choose
              label={t('categories.ruleSignalLocaleLabel')}
              none={{ value: ANY_LOCALE, label: t('categories.ruleAnyLocale') }}
              value={rule.signal_locale}
              options={[
                { value: '', label: t('categories.ruleSignalWholeChannel') },
                ...locales.filter(({ value }) => signalChannel?.locale_codes.includes(value))
              ]}
              onChange={signal_locale => onChange({ signal_locale })}
            />
          )}
        </>
      )}
    </>
  );
};
