import type { LivePreview } from '@hyllahq/api-types/deliveriesContract';
import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import type { useChannelTargets } from '../targets/targetQueries';
import { Modes } from '../targets/Modes';
import styles from './Releases.module.css';
import { ReleaseTargetsField } from './ReleaseTargetsField';

const localTime = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Whether everything is chosen that a release needs before it can be checked. */
export const optionsComplete = ({ targets, timing }: PublicationOptions) =>
  targets.length > 0 && (timing.mode !== 'scheduled' || timing.at !== '');

/** What a release does, when, and for which targets. */
export const ReleaseOptionsFields = ({
  available,
  previews,
  stacked = false,
  options,
  onChange
}: {
  available: ReturnType<typeof useChannelTargets>;
  /** What the criteria match for each target, when they are being chosen */
  previews?: readonly LivePreview[] | undefined;
  /** On a page of its own rather than in a dialog */
  stacked?: boolean;
  options: PublicationOptions;
  onChange: (options: PublicationOptions) => void;
}) => {
  const sends = options.action === 'send';
  return (
    <>
      <ReleaseTargetsField
        available={available}
        previews={previews}
        selected={options.targets}
        changesOnly={sends && options.send === 'changes'}
        stacked={stacked}
        onChange={targets => onChange({ ...options, targets })}
      />
      <div className={styles.basics}>
        <Field>
          <FieldLabel>{t('channels.publicationAction')}</FieldLabel>
          <ChoiceSelect
            label={t('channels.publicationAction')}
            value={options.action}
            items={[
              { value: 'send', label: t('channels.publicationAction_send') },
              { value: 'remove', label: t('channels.publicationAction_remove') }
            ]}
            onChange={value =>
              onChange(
                value === 'send'
                  ? { ...options, action: 'send' }
                  : {
                      ...options,
                      action: 'remove',
                      // Products are taken off whatever reviews they wait for
                      timing:
                        options.timing.mode === 'after_reviews' ? { mode: 'now' } : options.timing
                    }
              )
            }
          />
        </Field>
        {sends && (
          <Field>
            <FieldLabel>{t('channels.publicationSend')}</FieldLabel>
            <ChoiceSelect
              label={t('channels.publicationSend')}
              value={options.send}
              items={[
                { value: 'everything', label: t('channels.publicationSend_everything') },
                { value: 'changes', label: t('channels.publicationSend_changes') }
              ]}
              onChange={value =>
                onChange({ ...options, send: value === 'changes' ? 'changes' : 'everything' })
              }
            />
          </Field>
        )}
      </div>
      {sends && (
        <Field>
          <Checkbox
            checked={options.first_release === 'everything'}
            onCheckedChange={fill =>
              onChange({ ...options, first_release: fill ? 'everything' : 'selection' })
            }
          >
            {t('channels.publicationFill')}
          </Checkbox>
          <FieldDescription>{t('channels.publicationFillText')}</FieldDescription>
        </Field>
      )}
      <Modes
        legend={t('channels.publicationTiming')}
        stacked={stacked}
        value={options.timing.mode}
        modes={[
          { value: 'now', label: t('channels.publicationNow'), text: t('releases.nowText') },
          { value: 'scheduled', label: t('channels.publicationAt'), text: t('releases.atText') },
          ...(sends
            ? [
                {
                  value: 'after_reviews' as const,
                  label: t('channels.publicationAfterReviews'),
                  text: t('releases.afterReviewsText')
                }
              ]
            : [])
        ]}
        onChange={mode =>
          onChange({ ...options, timing: mode === 'scheduled' ? { mode, at: '' } : { mode } })
        }
      >
        {options.timing.mode === 'scheduled' && (
          <Field className={styles.time}>
            <FieldLabel>{t('channels.publicationLocalTime')}</FieldLabel>
            <Input
              type="datetime-local"
              required
              value={options.timing.at === '' ? '' : localTime(options.timing.at)}
              onChange={event =>
                onChange({
                  ...options,
                  timing: {
                    mode: 'scheduled',
                    at: event.target.value === '' ? '' : new Date(event.target.value).toISOString()
                  }
                })
              }
            />
          </Field>
        )}
      </Modes>
    </>
  );
};
