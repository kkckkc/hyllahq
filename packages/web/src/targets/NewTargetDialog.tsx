import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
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
import { CheckIcon } from '@hyllahq/components/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import overview from '../channels/ChannelOverview.module.css';
import { channelsQuery } from '../channels/channelQueries';
import { deliveriesQuery } from '../channels/deliveryQueries';
import { exportFieldsOf, suggestedColumns } from '../channels/deliveryTemplateDraft';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { Pill } from '../lib/Pill';
import { localesQuery } from '../locales/localeQueries';
import { recurrenceText } from '../recurring/recurrenceText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { FORMAT_NAMES, METHOD_LABELS } from './deliveryLabels';
import { DestinationFields } from './DestinationFields';
import { sourceOf } from './formatLayout';
import { MissingAttributes } from './MissingAttributes';
import styles from './Targets.module.css';
import { type Updates, withoutPlace } from './targetText';
import { SENDS, UpdatesFields } from './UpdatesFields';
import { useFormatLayout } from './useFormatLayout';
import { type TargetDraft, useTargetDraft } from './useTargetDraft';

const STEPS = [
  () => t('targets.destination'),
  () => t('targets.updates'),
  () => t('targets.review')
];

const FIRST_DELIVERY: Record<Updates, () => string> = {
  automatic: () => t('targets.firstAutomatic'),
  manual: () => t('targets.firstManual'),
  releases: () => t('targets.firstReleases')
};

/** What the channel has to send; undefined until it is known. */
const useExportFields = ({ channel }: TargetDraft) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  return attributes.data && exportFieldsOf(channel, attributes.data);
};

/** Which columns the file starts with, as far as the format and the channel tell. */
const Columns = ({ draft }: { draft: TargetDraft }) => {
  const { columns, format: kind } = draft;
  const fields = useExportFields(draft);
  const layout = useFormatLayout(draft, fields);
  if (kind === 'amazon_listings' || !fields) return null;
  const isSet = hasSetAttributes(kind);
  const found =
    columns?.map(({ name }) => name) ??
    (layout === null
      ? suggestedColumns([], fields, null)
      : layout.rows.filter(row => sourceOf(layout, row).type === 'field')
    ).map(({ name }) => name);
  return (
    <div className={styles.group}>
      <span>
        {t('targets.columns')} <span className={styles.muted}>{t('targets.columnsLater')}</span>
      </span>
      {found.length > 0 && (
        <span className={overview.pills}>
          {found.map(name => (
            <Pill key={name}>
              <code>{name}</code>
            </Pill>
          ))}
        </span>
      )}
      <span className={styles.muted}>
        {columns !== null
          ? t('targets.columnsCopied')
          : !isSet
            ? t('targets.columnsAll')
            : found.length === 0
              ? t('targets.columnsNone')
              : t('targets.columnsKnown')}
      </span>
    </div>
  );
};

/** What the target will do, in a line that follows what is chosen. */
const Sentence = ({ draft }: { draft: TargetDraft }) => {
  const { channel, locale, method, updates } = draft;
  const locales = useQuery(localesQuery(useWorkspaceId()));
  return (
    <p className={styles.sentence}>
      {[
        locale === ''
          ? channel.label
          : t('targets.sentence', {
              channel: channel.label,
              language: locales.data?.find(one => one.code === locale)?.label ?? locale
            }),
        FORMAT_NAMES[draft.format](),
        METHOD_LABELS[method](),
        ...(updates.mode === null
          ? []
          : [
              updates.mode === 'automatic' && !updates.incomplete
                ? recurrenceText(updates.chosenSettings().recurrence)
                : t(`targets.${updates.mode}`)
            ])
      ].join(' · ')}
    </p>
  );
};

/** A fact about the target, and a way back to where it was chosen. */
const Fact = ({
  label,
  onChange,
  children
}: {
  label: string;
  onChange: () => void;
  children: ReactNode;
}) => (
  <>
    <dt>{label}</dt>
    <dd className={styles.fact}>
      <span>{children}</span>
      <button
        type="button"
        className={styles.textButton}
        aria-label={t('targets.changeOf', { what: label })}
        onClick={onChange}
      >
        {t('targets.change')}
      </button>
    </dd>
  </>
);

/** What the format requires that nothing is sent for yet. */
const Requirements = ({ draft }: { draft: TargetDraft }) => {
  const layout = useFormatLayout(draft, useExportFields(draft));
  return layout && <MissingAttributes listed layout={layout} channel={draft.channel} />;
};

/** What is about to be made, before it is. */
const Review = ({
  draft,
  copied,
  onStep
}: {
  draft: TargetDraft;
  copied: DeliveryTarget | null;
  /** Goes back to where something was chosen */
  onStep: (step: number) => void;
}) => {
  const { locale, updates } = draft;
  const locales = useQuery(localesQuery(useWorkspaceId()));
  const settings = updates.chosenSettings();
  const view = updates.criteria.draft === null ? updates.viewName : null;
  return (
    <>
      <dl className={overview.facts}>
        <Fact label={t('common.name')} onChange={() => onStep(0)}>
          {draft.name}
        </Fact>
        <Fact label={t('channels.deliveryMethod')} onChange={() => onStep(0)}>
          {METHOD_LABELS[draft.method]()}
        </Fact>
        <Fact label={t('common.format')} onChange={() => onStep(0)}>
          {FORMAT_NAMES[draft.format]()}
        </Fact>
        <Fact label={t('channels.language')} onChange={() => onStep(0)}>
          {locale === ''
            ? t('targets.noLanguage')
            : (locales.data?.find(one => one.code === locale)?.label ?? locale)}
        </Fact>
        <Fact label={t('targets.updates')} onChange={() => onStep(1)}>
          {updates.mode === 'automatic'
            ? recurrenceText(settings.recurrence)
            : t(updates.mode === 'releases' ? 'targets.releases' : 'targets.manual')}
        </Fact>
        {draft.offersChanges && (
          <Fact label={t('targets.whatIsSent')} onChange={() => onStep(1)}>
            {SENDS[draft.send]()}
          </Fact>
        )}
        {settings.full_recurrence && (
          <Fact label={t('targets.fullDeliveries')} onChange={() => onStep(1)}>
            {recurrenceText(settings.full_recurrence)}
          </Fact>
        )}
        {updates.mode === 'automatic' && (
          <Fact label={t('common.products')} onChange={() => onStep(1)}>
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
          </Fact>
        )}
      </dl>
      <Requirements draft={draft} />
      {updates.mode !== null && <Note>{FIRST_DELIVERY[updates.mode]()}</Note>}
      <p className={styles.muted}>
        {copied === null
          ? t('targets.fileLater')
          : t('targets.fileCopied', { target: copied.name })}
      </p>
    </>
  );
};

const NewTarget = ({
  channel,
  copied,
  onClose
}: {
  channel: Channel;
  copied: DeliveryTarget | null;
  onClose: () => void;
}) => {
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
  const goTo = (next: number) => {
    save.reset();
    setStep(next);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {copied ? t('targets.copyText') : t('targets.newFor', { channel: channel.label })}
        </DialogDescription>
        <ol className={styles.steps} aria-label={t('targets.steps')}>
          {STEPS.map((label, index) => (
            <li key={label()} aria-current={index === step ? 'step' : undefined}>
              <button
                type="button"
                disabled={index >= step || save.isPending}
                data-done={index < step || undefined}
                onClick={() => goTo(index)}
              >
                <span aria-hidden="true">{index < step ? <CheckIcon /> : index + 1}</span>
                {label()}
              </button>
            </li>
          ))}
        </ol>
      </DialogHeader>
      <DialogForm
        aria-label={title}
        // Each step has its own fields, which are checked before the next
        onSubmit={event => {
          event.preventDefault();
          // The form itself only checks its own kind of fields
          if (waits || !event.currentTarget.reportValidity()) return;
          if (!isLast) {
            goTo(step + 1);
            return;
          }
          save.mutate('new', {
            onSuccess: ({ id }) =>
              void navigate({
                to: '/$workspace/channels/$channel/targets/$id',
                params: { workspace, channel: channel.code, id }
              })
          });
        }}
      >
        <DialogBody>
          <h2 ref={heading} tabIndex={-1} className={styles.visuallyHidden}>
            {STEPS[step]!()}
          </h2>
          {step === 0 && (
            <>
              <DestinationFields draft={draft} />
              <Columns draft={draft} />
            </>
          )}
          {step === 1 && (
            <UpdatesFields
              target={null}
              format={draft.format}
              draft={updates}
              offersChanges={draft.offersChanges}
              dropsFastPath={draft.dropsFastPath}
              missing={draft.missing}
              rollback={draft.rollback}
              onRollbackChange={draft.setRollback}
            />
          )}
          {isLast && <Review draft={draft} copied={copied} onStep={goTo} />}
          {save.error && (
            <Note tone="bad" role="alert">
              {errorMessage(save.error)}
            </Note>
          )}
          {waits && <p className={styles.muted}>{t('targets.incomplete')}</p>}
        </DialogBody>
        <DialogActions>
          <Sentence draft={draft} />
          {step === 0 ? (
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
          ) : (
            <DialogCancel disabled={save.isPending} onClick={() => goTo(step - 1)}>
              {t('targets.back')}
            </DialogCancel>
          )}
          <DialogConfirm type="submit" disabled={waits || save.isPending}>
            {t(isLast ? 'targets.create' : 'targets.continue')}
          </DialogConfirm>
        </DialogActions>
      </DialogForm>
    </>
  );
};

/** Makes a delivery target for a channel, from nothing or like another, over what is behind it. */
export const NewTargetDialog = ({
  channel: code,
  copy,
  onClose
}: {
  channel: string;
  /** The target it starts as */
  copy: string | undefined;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace));
  const channel = channels.data?.find(candidate => candidate.code === code);
  const targets = useQuery({ ...deliveriesQuery(workspace, code), enabled: copy !== undefined });
  const copied = copy === undefined ? null : targets.data?.find(({ id }) => id === copy);
  // Nothing is asked for before what it starts from is known
  if (!channel || (copied === undefined && !targets.data)) return null;
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={styles.wide}>
        {copied === undefined ? (
          <DialogHeader>
            <DialogTitle>{t('common.notFound')}</DialogTitle>
          </DialogHeader>
        ) : (
          <NewTarget channel={channel} copied={copied} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
};
