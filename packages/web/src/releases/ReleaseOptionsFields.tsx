import type { LivePreview } from '@hyllahq/api-types/liveDeliveriesContract';
import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import type { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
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
  options,
  onChange
}: {
  available: ReturnType<typeof useChannelTargets>;
  /** What the criteria match for each target, when they are being chosen */
  previews?: readonly LivePreview[] | undefined;
  options: PublicationOptions;
  onChange: (options: PublicationOptions) => void;
}) => {
  const sends = options.action === 'send';
  return (
    <>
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
        <>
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
        </>
      )}
      <Field>
        <FieldLabel>{t('channels.publicationTiming')}</FieldLabel>
        <ChoiceSelect
          label={t('channels.publicationTiming')}
          value={options.timing.mode}
          items={[
            { value: 'now', label: t('channels.publicationNow') },
            { value: 'scheduled', label: t('channels.publicationAt') },
            ...(sends
              ? [{ value: 'after_reviews', label: t('channels.publicationAfterReviews') }]
              : [])
          ]}
          onChange={mode => {
            const timing =
              mode === 'scheduled'
                ? ({ mode, at: '' } as const)
                : mode === 'after_reviews'
                  ? ({ mode } as const)
                  : ({ mode: 'now' } as const);
            onChange({ ...options, timing });
          }}
        />
      </Field>
      {options.timing.mode === 'scheduled' && (
        <Field>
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
      <ReleaseTargetsField
        available={available}
        previews={previews}
        selected={options.targets}
        changesOnly={sends && options.send === 'changes'}
        onChange={targets => onChange({ ...options, targets })}
      />
    </>
  );
};
