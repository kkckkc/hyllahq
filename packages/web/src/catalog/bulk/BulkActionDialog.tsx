import { catalogsQuery } from '../../catalogs/catalogQueries';
import { type ContentScope, placeParts, scopeName } from '../contentScope';
import { rich } from '../../i18n/rich';
import { format, t } from '../../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { isUiEditable } from '@hyllahq/api-types/attributeOwnership';
import type {
  BulkActionInput,
  BulkChangeRow,
  BulkSelectionInput,
  BulkSkipReason
} from '@hyllahq/api-types/bulkActionsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm, DialogSecondary } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../../attributes/attributeQueries';
import { channelsQuery } from '../../channels/channelQueries';
import { localesQuery } from '../../locales/localeQueries';
import { api } from '../../lib/apiClient';
import { transfersKey } from '../../transfers/transferQueries';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import { useCanGenerateContent } from '../../ai/contentGeneration';
import { ValueInput } from '../ValueInput';
import { AiFillPanel } from './AiFillPanel';
import { Choice, isEmpty, textOf } from './BulkFields';
import {
  actionOf,
  appliesTo,
  type BulkActionType,
  type BulkDraft,
  emptyDraft,
  isTextAttribute,
  valueDraftOf
} from './bulkActionDraft';
import styles from './BulkActionDialog.module.css';
import { changeText, SKIP_LABELS } from './bulkText';

const EVERY = 'every';

type Tab = BulkActionType | 'ai_fill';

const TABS: { type: Tab; label: string }[] = [
  {
    type: 'set',
    get label() {
      return t('catalog.setValue');
    }
  },
  {
    type: 'find_replace',
    get label() {
      return t('catalog.findReplace');
    }
  },
  {
    type: 'ai_fill',
    get label() {
      return t('ai.fillEmpty');
    }
  }
];

export type BulkActionDialogProps = {
  entityTypeId: string;
  selection: BulkSelectionInput;
  /** What is selected, as the user reads it */
  selectionLabel: string;
  /** The locale and scope chosen in the header, which the action is run for; none: every one */
  locale?: string | undefined;
  scope?: ContentScope | undefined;
  onClose: () => void;
};

/** One change to every selected record: chosen, previewed and then run as a job. */
export const BulkActionDialog = ({
  entityTypeId,
  selection,
  selectionLabel,
  locale,
  scope,
  onClose
}: BulkActionDialogProps) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributesResult = useQuery(attributesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const [draft, setDraft] = useState<BulkDraft>(emptyDraft);
  const [aiFill, setAiFill] = useState(false);
  const [started, setStarted] = useState<{ id: string; name: string }>();
  const canGenerate = useCanGenerateContent();

  const attributes = (attributesResult.data ?? []).filter(attribute =>
    appliesTo(attribute, entityTypeId)
  );
  const attribute = attributes.find(candidate => candidate.id === draft.attributeId);
  const localeList = locales.data ?? [];
  const context = { locale, scope };
  const action = actionOf(draft, attributes, context);
  const change = (patch: Partial<BulkDraft>) => setDraft(current => ({ ...current, ...patch }));

  // A preview belongs to the action it was made for; changing the form sets it aside
  const preview = useMutation({
    mutationFn: async (previewed: BulkActionInput) => ({
      of: JSON.stringify(previewed),
      result: await api.bulkActions.preview({ workspace, selection, action: previewed })
    })
  });
  const start = useMutation({
    mutationFn: (started: BulkActionInput) =>
      api.bulkActions.start({ workspace, selection, action: started }),
    onSuccess: run => {
      setStarted(run);
      return queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
    }
  });
  const shown =
    preview.data && preview.data.of === JSON.stringify(action) ? preview.data.result : null;

  const attributeChoices = (list: Attribute[]) =>
    list.map(candidate => ({
      value: candidate.id,
      label: isUiEditable(candidate.sources ?? [])
        ? candidate.label
        : t('catalog.ownedUpstream', { attribute: candidate.label })
    }));
  const textChoices = [
    { value: EVERY, label: t('catalog.allTextAttributes') },
    ...attributeChoices(attributes.filter(isTextAttribute))
  ];
  const needsLocale = draft.type === 'set' && attribute?.localizable === true && !locale;
  const placeText = [
    scope === undefined ? t('catalog.everyScope') : scopeName(scope, catalogs.data, channels.data),
    locale === undefined || locale === ''
      ? t('common.allLocales')
      : (localeList.find(candidate => candidate.code === locale)?.label ?? locale)
  ].join(' · ');

  const labelOf = (id: string) => attributes.find(candidate => candidate.id === id)?.label ?? id;
  const addressOf = (row: Pick<BulkChangeRow, 'attribute_id' | 'locale' | 'catalog' | 'channel'>) =>
    [labelOf(row.attribute_id), ...placeParts(row, catalogs.data ?? [], channels.data ?? [])].join(
      ' · '
    );
  const error = preview.error ?? start.error;

  const tabs = (
    <fieldset className={styles.tabs} aria-label={t('common.action')}>
      {TABS.filter(tab => tab.type !== 'ai_fill' || canGenerate).map(({ type, label }) => (
        <button
          key={type}
          type="button"
          className={styles.tab}
          aria-pressed={aiFill ? type === 'ai_fill' : draft.type === type}
          onClick={() => {
            setAiFill(type === 'ai_fill');
            if (type !== 'ai_fill') change({ type });
          }}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg" className={styles.wide}>
        <DialogHeader>
          <DialogTitle>{t('catalog.bulkAction')}</DialogTitle>
          <span className={styles.muted}>
            {aiFill
              ? selectionLabel
              : t('catalog.bulkActionContext', { selection: selectionLabel, place: placeText })}
          </span>
        </DialogHeader>
        {started ? (
          <>
            <DialogBody>
              <p role="status">
                {rich(t('catalog.runsInBackground'), { name: <strong>{started.name}</strong> })}
              </p>
            </DialogBody>
            <DialogActions>
              <DialogCancel onClick={onClose}>{t('common.close')}</DialogCancel>
              <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: started.id }}>
                <DialogConfirm>{t('catalog.openInJobs')}</DialogConfirm>
              </Link>
            </DialogActions>
          </>
        ) : aiFill ? (
          <AiFillPanel
            tabs={tabs}
            selection={selection}
            initialChannel={scope?.channel}
            initialLocale={locale}
            onStarted={setStarted}
            onClose={onClose}
          />
        ) : (
          <>
            <DialogBody className={styles.body}>
              {tabs}

              <div className={styles.fields}>
                {draft.type === 'find_replace' ? (
                  <>
                    <div className={styles.field}>
                      <span>{t('catalog.find')}</span>
                      <Input
                        aria-label={t('catalog.find')}
                        value={draft.find}
                        onChange={event => change({ find: event.target.value })}
                      />
                    </div>
                    <div className={styles.field}>
                      <span>{t('catalog.replaceWith')}</span>
                      <Input
                        aria-label={t('catalog.replaceWith')}
                        value={draft.replace}
                        onChange={event => change({ replace: event.target.value })}
                      />
                    </div>
                    <Choice
                      label={t('catalog.in')}
                      value={draft.findIn || EVERY}
                      items={textChoices}
                      onChange={findIn => change({ findIn: findIn === EVERY ? '' : findIn })}
                    />
                  </>
                ) : (
                  <Choice
                    label={t('common.attribute')}
                    value={draft.attributeId}
                    items={attributeChoices(attributes)}
                    onChange={attributeId => change({ attributeId, value: null })}
                  />
                )}
                {draft.type !== 'find_replace' && (
                  <div className={styles.field}>
                    <span>{t('catalog.value')}</span>
                    {attribute ? (
                      <ValueInput
                        attribute={attribute}
                        draft={valueDraftOf(attribute, draft)}
                        disabled={false}
                        onChange={value => change({ value })}
                      />
                    ) : (
                      <Input
                        aria-label={t('catalog.value')}
                        disabled
                        placeholder={t('catalog.chooseAttributeFirst')}
                      />
                    )}
                  </div>
                )}
                {draft.type === 'set' && attribute?.overridable && !draft.onlyEmpty && (
                  <Choice
                    label={t('catalog.setOn2')}
                    value={draft.includeOverrides ? 'variants' : 'record'}
                    items={[
                      { value: 'record', label: t('catalog.thisLevel') },
                      { value: 'variants', label: t('catalog.everyVariantReplacing') }
                    ]}
                    onChange={next => change({ includeOverrides: next === 'variants' })}
                  />
                )}
              </div>

              {draft.type === 'find_replace' && (
                <div className={styles.options}>
                  <Checkbox
                    checked={draft.matchCase}
                    onCheckedChange={checked => change({ matchCase: checked === true })}
                  >
                    {t('catalog.matchCase')}
                  </Checkbox>
                  <Checkbox
                    checked={draft.wholeValue}
                    onCheckedChange={checked => change({ wholeValue: checked === true })}
                  >
                    {t('catalog.wholeValue')}
                  </Checkbox>
                </div>
              )}
              {draft.type === 'set' && (
                <fieldset aria-label={t('catalog.whichValues')} className={styles.modes}>
                  {[false, true].map(onlyEmpty => (
                    <label key={String(onlyEmpty)} className={styles.mode}>
                      <input
                        type="radio"
                        name="bulk-which-values"
                        checked={draft.onlyEmpty === onlyEmpty}
                        onChange={() => change({ onlyEmpty })}
                      />
                      <span>
                        <strong>
                          {onlyEmpty ? t('catalog.onlyWhereEmpty') : t('catalog.replaceExisting')}
                        </strong>
                        <span className={styles.muted}>
                          {onlyEmpty
                            ? t('catalog.onlyWhereEmptyText')
                            : t('catalog.replaceExistingText')}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              {needsLocale && (
                <p className={styles.muted} role="status">
                  {t('catalog.pickLocaleInHeader')}
                </p>
              )}

              <section aria-label={t('common.preview')} className={styles.preview}>
                <p className={styles.previewHead} role="status">
                  <span className={styles.label}>{t('common.preview')}</span>
                  <span className={styles.muted}>
                    {shown
                      ? `· ${changeText(shown)}${
                          shown.examined < shown.selected
                            ? t('catalog.countedOverTheFirstOf', {
                                examined: format().number(shown.examined),
                                selected: format().number(shown.selected)
                              })
                            : ''
                        }`
                      : `· ${t('catalog.previewHint')}`}
                  </span>
                </p>
                <div className={styles.card}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t('common.record')}</th>
                        <th>{t('common.now')}</th>
                        <th>{t('catalog.after')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown?.samples.map(row => (
                        <tr key={`${row.entity_id}:${addressOf(row)}`}>
                          <td>
                            {row.title}
                            <span className={styles.address}>{addressOf(row)}</span>
                          </td>
                          <td className={isEmpty(row.before) ? styles.empty : styles.before}>
                            {textOf(row.before)}
                          </td>
                          <td className={styles.after}>
                            {textOf(row.after)}
                            {row.proposed && (
                              <span className={styles.address}>{t('catalog.forReview')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {shown?.skip_samples.map(row => (
                        <tr key={`${row.entity_id}:${row.attribute_id}:${row.message}`}>
                          <td>
                            {row.title}
                            {row.attribute_id !== null && (
                              <span className={styles.address}>{labelOf(row.attribute_id)}</span>
                            )}
                          </td>
                          <td colSpan={2} className={styles.empty}>
                            {t('catalog.skipped3', { message: row.message })}
                          </td>
                        </tr>
                      ))}
                      {(shown?.samples.length ?? 0) + (shown?.skip_samples.length ?? 0) === 0 && (
                        <tr>
                          <td colSpan={3} className={styles.empty}>
                            {shown
                              ? t('catalog.willChange', {
                                  values: t('catalog.valueCount', { count: 0 }),
                                  records: t('catalog.recordCount', { count: 0 })
                                })
                              : '—'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {shown && Object.keys(shown.skipped).length > 0 && (
                  <ul className={styles.skips} aria-label={t('common.skipped')}>
                    {Object.entries(shown.skipped).map(([reason, count]) => (
                      <li key={reason}>
                        {t('catalog.skipped2', {
                          records: format().number(count),
                          reason: SKIP_LABELS[reason as BulkSkipReason]
                        })}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {error && (
                <p className={styles.error} role="alert">
                  {errorMessage(error)}
                </p>
              )}
            </DialogBody>
            <DialogActions>
              <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
              <DialogSecondary
                disabled={action === null || preview.isPending}
                onClick={() => {
                  start.reset();
                  if (action) preview.mutate(action);
                }}
              >
                {preview.isPending ? t('catalog.checking') : t('common.preview')}
              </DialogSecondary>
              <DialogConfirm
                disabled={
                  shown === null ||
                  // With everything examined, a preview without changes means there are none
                  (shown.examined === shown.selected &&
                    shown.values + shown.proposed_values === 0) ||
                  start.isPending
                }
                onClick={() => action && start.mutate(action)}
              >
                {start.isPending
                  ? t('catalog.starting')
                  : shown && shown.records > 0
                    ? t(shown.values === 0 ? 'catalog.proposeRecords' : 'catalog.changeRecords', {
                        records: t('catalog.recordCount', { count: shown.records })
                      })
                    : t('catalog.run')}
              </DialogConfirm>
            </DialogActions>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
