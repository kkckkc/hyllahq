import {
  type DeliveryFormat,
  type DeliverySend,
  type DeliveryTarget,
  isFeedFormat,
  type RollbackSetup,
  supportsReleases
} from '@hyllahq/api-types/deliveriesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { errorMessage } from '../attributes/attributeQueries';
import channelStyles from '../channels/ChannelsPage.module.css';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { deliveryReason } from '../channels/deliveryRunText';
import { CriteriaField } from '../criteria/CriteriaField';
import { format as formatting, t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { RecurrenceFields } from '../recurring/RecurrenceFields';
import { Modes } from './Modes';
import styles from './Targets.module.css';
import { TargetUpdates } from './TargetUpdates';
import { type Updates, withoutPlace } from './targetText';
import type { UpdatesDraft } from './useUpdatesDraft';

const MODES: Record<Updates, { label: () => string; text: () => string }> = {
  automatic: { label: () => t('targets.automatic'), text: () => t('targets.automaticText') },
  manual: { label: () => t('targets.manual'), text: () => t('targets.manualText') },
  releases: { label: () => t('targets.releases'), text: () => t('channels.followsReleasesText') }
};

/** Whether everything is sent each time, or only what changed. */
export const SENDS: Record<DeliverySend, () => string> = {
  everything: () => t('targets.sendEverything'),
  changes: () => t('targets.sendChanges')
};

/** Which products are sent by itself, and what becomes of those that no longer match. */
const ProductsFields = ({ draft, format }: { draft: UpdatesDraft; format: DeliveryFormat }) => {
  const { criteria, preview, products, typeId, view, viewId, viewName } = draft;
  const discontinues =
    format === 'gdsn_xml' && products === 'criteria' && draft.whenUnmatched === 'remove';
  return (
    <>
      <Modes
        legend={t('common.products')}
        value={products}
        modes={[
          {
            value: 'everything',
            label: t('targets.everything'),
            text: t('targets.everythingText')
          },
          { value: 'criteria', label: t('targets.matching'), text: t('targets.matchingText') }
        ]}
        onChange={draft.setProducts}
      />
      {products === 'criteria' && (
        <>
          <div className={channelStyles.pair}>
            <Field>
              <FieldLabel>{t('common.entityType')}</FieldLabel>
              <ChoiceSelect
                label={t('common.entityType')}
                value={typeId}
                items={(draft.types.data ?? []).map(({ id, label }) => ({ value: id, label }))}
                onChange={draft.chooseType}
              />
            </Field>
            <Field>
              <FieldLabel>{t('channels.releaseCriteriaFrom')}</FieldLabel>
              <ChoiceSelect
                label={t('channels.releaseCriteriaFrom')}
                value={viewId}
                items={[
                  { value: '', label: t('targets.ownCriteria') },
                  ...(draft.views.data ?? []).map(({ id, name: label }) => ({
                    value: id,
                    label: t('channels.releaseSavedView', { view: label })
                  })),
                  ...(viewId !== '' && draft.views.data && !view
                    ? [
                        {
                          value: viewId,
                          label:
                            viewName === null
                              ? t('targets.viewGone')
                              : t('channels.releaseSavedView', { view: viewName })
                        }
                      ]
                    : [])
                ]}
                onChange={draft.setViewId}
              />
            </Field>
          </div>
          {typeId !== '' && (
            <CriteriaField
              entityTypeId={typeId}
              criteria={criteria}
              shown={withoutPlace(criteria.filter)}
              view={viewId === '' ? null : viewName}
              own={draft.own}
            />
          )}
          <div role="status">
            {preview.data && !preview.error && (
              <p className={preview.data.problem === null ? styles.count : styles.error}>
                {preview.data.problem === null
                  ? t('targets.matches', {
                      matched: preview.data.matched ?? 0,
                      count: preview.data.total
                    })
                  : deliveryReason(preview.data.problem)}
              </p>
            )}
          </div>
          {preview.error && <p role="alert">{errorMessage(preview.error)}</p>}
          <p className={styles.muted}>{t('targets.scoredHere')}</p>
          <Modes
            legend={t('targets.whenUnmatched')}
            value={draft.whenUnmatched}
            modes={[
              { value: 'remove', label: t('targets.remove'), text: t('targets.removeText') },
              { value: 'keep', label: t('targets.keep'), text: t('targets.keepText') }
            ]}
            onChange={draft.setWhenUnmatched}
          >
            {discontinues && <p role="status">{t('targets.gdsnWarning')}</p>}
          </Modes>
        </>
      )}
    </>
  );
};

/** When a target is sent something, and what. Live data or releases is chosen once. */
export const UpdatesFields = ({
  target,
  format,
  draft,
  offersChanges,
  dropsFastPath,
  missing,
  rollback,
  onRollbackChange
}: {
  /** Null for a new one */
  target: DeliveryTarget | null;
  format: DeliveryFormat;
  draft: UpdatesDraft;
  /** Whether it can be sent only changes */
  offersChanges: boolean;
  /** Whether its price and stock updates go with what is chosen */
  dropsFastPath: boolean;
  /** The attributes its format requires that have no source, without which nothing is delivered */
  missing: readonly string[];
  /** Null when there is nothing to choose for the format, or for the user */
  rollback: RollbackSetup | null;
  onRollbackChange: (rollback: RollbackSetup) => void;
}) => {
  const { mode, canPublish } = draft;
  const decided = target?.follows ?? null;
  const undecided = target !== null && decided === null;
  // What someone else chose is not told in full, so it cannot be changed without losing it
  const isShownOnly = !canPublish && target !== null && target.live !== null;
  const modes: Updates[] = [
    ...(decided === 'releases' ? [] : (['automatic', 'manual'] as const)),
    ...(decided === 'live' || !supportsReleases(format) ? [] : (['releases'] as const))
  ];
  return (
    <>
      {isShownOnly ? (
        <p>
          <TargetUpdates target={target} />
        </p>
      ) : decided === 'releases' ? (
        <p>
          <strong>{t('targets.releases')}</strong>
          {' · '}
          {t('channels.followsReleasesText')}
        </p>
      ) : (
        <Modes
          legend={t('targets.how')}
          value={mode}
          // An undecided target can be edited without choosing
          required={!undecided}
          modes={modes.map(value => ({
            value,
            label: MODES[value].label(),
            text: MODES[value].text(),
            disabled: value === 'automatic' && (!canPublish || draft.holdsAutomatic)
          }))}
          onChange={draft.setMode}
        >
          {draft.holdsAutomatic && (
            <Note tone="warn">
              {t(target === null ? 'targets.automaticHeldNew' : 'targets.automaticHeld')}{' '}
              {t('targets.requiredNames', { attributes: formatting().list([...missing]) })}
            </Note>
          )}
        </Modes>
      )}
      <div className={styles.group} aria-live="polite">
        {!supportsReleases(format) ? (
          <p className={styles.muted}>{t('channels.followsOnlyLive')}</p>
        ) : undecided ? (
          <p className={styles.muted}>
            {mode === null
              ? t('channels.followsUndecidedText')
              : mode === 'releases'
                ? t('channels.followsNextReleases')
                : t('channels.followsNextLive')}
          </p>
        ) : (
          <Note tone={target === null ? 'warn' : 'info'}>{t('targets.fixed')}</Note>
        )}
        {mode === 'releases' && isFeedFormat(format) && (
          <>
            <p className={styles.muted}>{t('channels.followsFeedText')}</p>
            <p className={styles.muted}>{t('channels.rollbackAlways')}</p>
          </>
        )}
      </div>
      {offersChanges && (
        <Modes
          legend={t('targets.whatIsSent')}
          value={draft.send}
          modes={[
            {
              value: 'everything',
              label: SENDS.everything(),
              text: t('targets.sendEverythingText')
            },
            { value: 'changes', label: SENDS.changes(), text: t('targets.sendChangesText') }
          ]}
          onChange={draft.setSend}
        >
          <div role="status">
            {dropsFastPath && <Note tone="warn">{t('targets.sendChangesNoFastPath')}</Note>}
          </div>
        </Modes>
      )}
      {mode === 'automatic' && !isShownOnly && (
        <>
          <RecurrenceFields
            recurrence={draft.recurrence}
            runUnchanged={draft.runUnchanged}
            onChange={draft.setRecurrence}
            // Without changes there would be nothing in the file
            onRunUnchangedChange={
              offersChanges && draft.send === 'changes' ? undefined : draft.setRunUnchanged
            }
          />
          {draft.offersFull && (
            <div>
              <Checkbox checked={draft.sendsFull} onCheckedChange={draft.setSendsFull}>
                {t('targets.alsoFull')}
              </Checkbox>
              <p className={styles.muted}>{t('targets.alsoFullText')}</p>
            </div>
          )}
          {draft.offersFull && draft.sendsFull && (
            <fieldset className={styles.group}>
              <legend>{t('targets.fullDeliveries')}</legend>
              <RecurrenceFields
                recurrence={draft.fullRecurrence}
                onChange={draft.setFullRecurrence}
              />
            </fieldset>
          )}
          <ProductsFields draft={draft} format={format} />
          <p className={styles.muted}>{t('targets.actsAsYou')}</p>
        </>
      )}
      {rollback !== null && mode !== 'automatic' && mode !== 'manual' && (
        <Field>
          <FieldLabel>{t('channels.rollbackTracking')}</FieldLabel>
          <ChoiceSelect
            label={t('channels.rollbackTracking')}
            value={rollback}
            items={[
              { value: 'off', label: t('channels.rollbackTrackingOff') },
              { value: 'track', label: t('channels.rollbackTrackingOn') },
              { value: 'empty', label: t('channels.rollbackTrackingEmpty') }
            ]}
            onChange={value => onRollbackChange(value as RollbackSetup)}
          />
        </Field>
      )}
    </>
  );
};
