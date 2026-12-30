import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import overview from '../channels/ChannelOverview.module.css';
import { ChannelBreadcrumb } from '../channels/ChannelBreadcrumb';
import { deliveriesQuery } from '../channels/deliveryQueries';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { recurrenceText } from '../recurring/recurrenceText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelOf } from './ChannelOf';
import { FORMAT_NAMES, METHOD_LABELS } from './deliveryLabels';
import { DestinationFields } from './DestinationFields';
import styles from './Targets.module.css';
import { withoutPlace } from './targetText';
import { UpdatesFields } from './UpdatesFields';
import { type TargetDraft, useTargetDraft } from './useTargetDraft';

const STEPS = [
  () => t('targets.destination'),
  () => t('targets.updates'),
  () => t('targets.review')
];

/** What is about to be made, before it is. */
const Review = ({ draft, copied }: { draft: TargetDraft; copied: DeliveryTarget | null }) => {
  const { locale, updates } = draft;
  const locales = useQuery(localesQuery(useWorkspaceId()));
  const settings = updates.chosenSettings();
  const view = updates.criteria.draft === null ? updates.viewName : null;
  return (
    <>
      <dl className={overview.facts}>
        <dt>{t('common.name')}</dt>
        <dd>{draft.name}</dd>
        <dt>{t('channels.deliveryMethod')}</dt>
        <dd>{METHOD_LABELS[draft.method]()}</dd>
        <dt>{t('common.format')}</dt>
        <dd>{FORMAT_NAMES[draft.format]()}</dd>
        <dt>{t('common.languages')}</dt>
        <dd>
          {locale === ''
            ? t('targets.noLanguage')
            : (locales.data?.find(one => one.code === locale)?.label ?? locale)}
        </dd>
        <dt>{t('targets.updates')}</dt>
        <dd>
          {updates.mode === 'automatic'
            ? recurrenceText(settings.recurrence)
            : t(updates.mode === 'releases' ? 'targets.releases' : 'targets.manual')}
        </dd>
        {updates.mode === 'automatic' && (
          <>
            <dt>{t('common.products')}</dt>
            <dd>
              {updates.products === 'everything' ? (
                t('targets.everything')
              ) : (
                <>
                  <CriteriaSummary
                    criteria={{
                      entity_type_id: updates.typeId,
                      record_filter: withoutPlace(updates.criteria.filter)
                    }}
                  />
                  {view !== null && ` · ${t('recurring.follows', { view })}`}
                  {updates.preview.data?.problem === null && (
                    <div className={styles.muted}>
                      {t('targets.matches', {
                        matched: updates.preview.data.matched ?? 0,
                        count: updates.preview.data.total
                      })}
                    </div>
                  )}
                </>
              )}
            </dd>
          </>
        )}
      </dl>
      <p className={styles.muted}>
        {copied === null
          ? t('targets.fileLater')
          : t('targets.fileCopied', { target: copied.name })}
      </p>
    </>
  );
};

const NewTarget = ({ channel, copied }: { channel: Channel; copied: DeliveryTarget | null }) => {
  const navigate = useNavigate();
  const workspace = useWorkspaceId();
  const draft = useTargetDraft({ channel, target: null, copied });
  const { save, updates } = draft;
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  // The fields that had the focus are gone, so it goes to what comes instead
  useEffect(() => {
    if (shown.current !== step) heading.current?.focus();
    shown.current = step;
  }, [step]);
  const isLast = step === STEPS.length - 1;
  const waits = step === 1 && updates.incomplete;
  const title = copied
    ? t('targets.copyTitle', { target: copied.name })
    : t('channels.newDeliveryTarget');
  return (
    <>
      <ChannelBreadcrumb channel={channel} page={title} />
      <PageHeader
        eyebrow={t('targets.deliveryTarget')}
        title={title}
        subtitle={copied ? t('targets.copyText') : t('targets.newText')}
      />
      <ol className={styles.steps} aria-label={t('targets.steps')}>
        {STEPS.map((label, index) => (
          <li key={label()} aria-current={index === step ? 'step' : undefined}>
            {index + 1}. {label()}
          </li>
        ))}
      </ol>
      <form
        aria-label={title}
        className={styles.form}
        // Each step has its own fields, which are checked before the next
        onSubmit={event => {
          event.preventDefault();
          if (waits) return;
          if (!isLast) {
            setStep(step + 1);
            return;
          }
          save.mutate(undefined, {
            onSuccess: ({ id }) =>
              void navigate({
                to: '/$workspace/channels/$channel/targets/$id',
                params: { workspace, channel: channel.code, id }
              })
          });
        }}
      >
        <section aria-labelledby="target-step" className={overview.panel}>
          <h2 id="target-step" ref={heading} tabIndex={-1}>
            {STEPS[step]!()}
          </h2>
          {step === 0 && <DestinationFields draft={draft} />}
          {step === 1 && (
            <UpdatesFields
              target={null}
              format={draft.format}
              draft={updates}
              rollback={draft.rollback}
              onRollbackChange={draft.setRollback}
            />
          )}
          {isLast && <Review draft={draft} copied={copied} />}
        </section>
        {save.error && (
          <p className={styles.error} role="alert">
            {errorMessage(save.error)}
          </p>
        )}
        {waits && <p className={styles.muted}>{t('targets.incomplete')}</p>}
        <div className={styles.target}>
          {step > 0 && (
            <Button
              variant="outline"
              tone="neutral"
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                setStep(step - 1);
              }}
            >
              {t('targets.back')}
            </Button>
          )}
          <Button type="submit" disabled={waits || save.isPending}>
            {t(isLast ? 'targets.create' : 'targets.continue')}
          </Button>
        </div>
      </form>
    </>
  );
};

/** Waits for the target that is copied, which the form starts from. */
const NewTargetOf = ({ channel, copy }: { channel: Channel; copy: string | undefined }) => {
  const targets = useQuery({
    ...deliveriesQuery(useWorkspaceId(), channel.code),
    enabled: copy !== undefined
  });
  if (copy === undefined) return <NewTarget channel={channel} copied={null} />;
  const copied = targets.data?.find(one => one.id === copy);
  if (copied) return <NewTarget channel={channel} copied={copied} />;
  return (
    <>
      {targets.error && <p role="alert">{errorMessage(targets.error)}</p>}
      {targets.data && <p>{t('common.notFound')}</p>}
    </>
  );
};

/** Makes a delivery target for a channel, from nothing or like another. */
export const NewTargetPage = ({
  channel: code,
  copy
}: {
  channel: string;
  /** The target it starts as */
  copy: string | undefined;
}) => <ChannelOf code={code}>{channel => <NewTargetOf channel={channel} copy={copy} />}</ChannelOf>;
