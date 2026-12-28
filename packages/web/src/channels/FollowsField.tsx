import {
  type DeliveryFollows,
  type DeliveryFormat,
  type DeliveryTarget,
  isFeedFormat,
  supportsReleases
} from '@hyllahq/api-types/deliveriesContract';
import { useId } from 'react';
import { t } from '../i18n/i18n';
import { followsLabel } from './deliveryFollows';
import styles from './ChannelsPage.module.css';

const CHOICES = [
  { value: 'live', text: () => t('channels.followsLiveText') },
  { value: 'releases', text: () => t('channels.followsReleasesText') }
] as const;

/** What decides the content of a target. It is chosen once, and only shown after that. */
export const FollowsField = ({
  target,
  format,
  value,
  missing,
  onChange
}: {
  target: DeliveryTarget | null;
  format: DeliveryFormat;
  value: DeliveryFollows | null;
  /** Whether saving was tried without a choice */
  missing: boolean;
  onChange: (follows: DeliveryFollows) => void;
}) => {
  const id = useId();
  const decided = target !== null && target.follows !== null;
  const undecided = target !== null && target.follows === null;
  const fixed = decided || !supportsReleases(format);
  return (
    <fieldset className={styles.follows} aria-describedby={`${id}-error ${id}-hint`}>
      <legend>{t('channels.follows')}</legend>
      {fixed ? (
        <p>{followsLabel(value)}</p>
      ) : (
        <div className={styles.modes}>
          {CHOICES.map(choice => (
            <label key={choice.value} className={styles.mode}>
              <input
                type="radio"
                name={id}
                value={choice.value}
                // An undecided target can be edited without choosing
                required={!undecided}
                checked={value === choice.value}
                onChange={() => onChange(choice.value)}
              />
              <span>
                <strong>{followsLabel(choice.value)}</strong>
                <span className={styles.muted}>{choice.text()}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      <div id={`${id}-error`} role="alert" className={styles.followsError}>
        {missing && t('channels.followsMissing')}
      </div>
      <div id={`${id}-hint`} className={styles.muted} aria-live="polite">
        {!supportsReleases(format) ? (
          <p>{t('channels.followsOnlyLive')}</p>
        ) : undecided ? (
          <p>
            {value === null
              ? t('channels.followsUndecidedText')
              : value === 'live'
                ? t('channels.followsNextLive')
                : t('channels.followsNextReleases')}
          </p>
        ) : (
          <p>{t('channels.followsFixed')}</p>
        )}
        {value === 'releases' && isFeedFormat(format) && <p>{t('channels.followsFeedWarning')}</p>}
      </div>
    </fieldset>
  );
};
