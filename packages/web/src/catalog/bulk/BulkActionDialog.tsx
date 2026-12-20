import { catalogsQuery } from '../../catalogs/catalogQueries';
import {
  type ContentScope,
  placeParts,
  scopeChoices,
  scopeFromId,
  scopeId,
  sharedScope
} from '../contentScope';
import { rich } from '../../i18n/rich';
import { format, t } from '../../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { isUiEditable } from '@hyllahq/api-types/attributeOwnership';
import type {
  BulkActionInput,
  BulkChangeRow,
  BulkSelection,
  BulkSkipReason
} from '@hyllahq/api-types/bulkActionsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../../attributes/attributeQueries';
import { channelsQuery } from '../../channels/channelQueries';
import { localesQuery } from '../../locales/localeQueries';
import { api } from '../../lib/apiClient';
import { transfersKey } from '../../transfers/transferQueries';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import { ValueInput } from '../ValueInput';
import {
  actionOf,
  appliesTo,
  type BulkActionType,
  type BulkDraft,
  emptyDraft,
  EVERY,
  isTextAttribute,
  valueDraftOf
} from './bulkActionDraft';
import styles from './BulkActionDialog.module.css';
import { changeText, SKIP_LABELS } from './bulkText';

const TABS: { type: BulkActionType; label: string }[] = [
  {
    type: 'set',
    get label() {
      return t('catalog.setValue');
    }
  },
  {
    type: 'fill_empty',
    get label() {
      return t('catalog.fillEmpty');
    }
  },
  {
    type: 'find_replace',
    get label() {
      return t('catalog.findReplace');
    }
  }
];

const EVERY_SCOPE = ':all';

export type BulkActionDialogProps = {
  entityTypeId: string;
  selection: BulkSelection;
  /** What is selected, as the user reads it */
  selectionLabel: string;
  /** The locale and scope to start from */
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
  const [draft, setDraft] = useState<BulkDraft>(() => emptyDraft(locale ?? '', scope));

  const attributes = (attributesResult.data ?? []).filter(attribute =>
    appliesTo(attribute, entityTypeId)
  );
  const attribute = attributes.find(candidate => candidate.id === draft.attributeId);
  const localeList = locales.data ?? [];
  const chosen: BulkDraft = {
    ...draft,
    // Until one is picked, set and fill take the first locale and find takes them all
    locale:
      draft.type === 'find_replace'
        ? draft.locale || EVERY
        : draft.locale === EVERY || draft.locale === ''
          ? (localeList[0]?.code ?? '')
          : draft.locale
  };
  const action = actionOf(chosen, attributes);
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: transfersKey(workspace) })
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
  const showLocale = draft.type === 'find_replace' || attribute?.localizable === true;
  const showScope = draft.type === 'find_replace' || attribute?.scopable === true;
  const localeChoices = [
    ...(draft.type === 'find_replace' ? [{ value: EVERY, label: t('common.allLocales') }] : []),
    ...localeList.map(candidate => ({ value: candidate.code, label: candidate.label }))
  ];
  const scopes = [
    ...(draft.type === 'find_replace'
      ? [{ value: EVERY_SCOPE, label: t('catalog.everyScope') }]
      : []),
    ...scopeChoices(catalogs.data ?? [], channels.data ?? [])
  ];

  const labelOf = (id: string) => attributes.find(candidate => candidate.id === id)?.label ?? id;
  const addressOf = (row: Pick<BulkChangeRow, 'attribute_id' | 'locale' | 'catalog' | 'channel'>) =>
    [labelOf(row.attribute_id), ...placeParts(row, catalogs.data ?? [], channels.data ?? [])].join(
      ' · '
    );
  const error = preview.error ?? start.error;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('catalog.bulkAction')}</DialogTitle>
          <span className={styles.muted}>{selectionLabel}</span>
        </DialogHeader>
        {start.data ? (
          <>
            <DialogBody>
              <p role="status">
                {rich(t('catalog.runsInBackground'), { name: <strong>{start.data.name}</strong> })}
              </p>
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                {t('common.close')}
              </Button>
              <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: start.data.id }}>
                <Button>{t('catalog.openInJobs')}</Button>
              </Link>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogBody className={styles.body}>
              <fieldset className={styles.tabs} aria-label={t('common.action')}>
                {TABS.map(tab => (
                  <button
                    key={tab.type}
                    type="button"
                    className={styles.tab}
                    aria-pressed={draft.type === tab.type}
                    onClick={() => change({ type: tab.type, locale: locale ?? '' })}
                  >
                    {tab.label}
                  </button>
                ))}
              </fieldset>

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
                {showLocale && (
                  <Choice
                    label={t('common.locale')}
                    value={chosen.locale}
                    items={localeChoices}
                    onChange={next => change({ locale: next })}
                  />
                )}
                {showScope && (
                  <Choice
                    label={t('catalog.contentScope')}
                    value={
                      draft.scope === undefined && draft.type === 'find_replace'
                        ? EVERY_SCOPE
                        : scopeId(draft.scope ?? sharedScope)
                    }
                    items={scopes}
                    onChange={next =>
                      change({ scope: next === EVERY_SCOPE ? undefined : scopeFromId(next) })
                    }
                  />
                )}
                {draft.type !== 'find_replace' && attribute && (
                  <div className={styles.field}>
                    <span>{t('catalog.value')}</span>
                    <ValueInput
                      attribute={attribute}
                      draft={valueDraftOf(attribute, draft)}
                      disabled={false}
                      onChange={value => change({ value })}
                    />
                  </div>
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
              {draft.type === 'set' && attribute?.overridable && (
                <Checkbox
                  checked={draft.includeOverrides}
                  onCheckedChange={checked => change({ includeOverrides: checked === true })}
                >
                  {t('catalog.setOnEveryVariantReplacing')}
                </Checkbox>
              )}

              {shown && (
                <section aria-label={t('common.preview')} className={styles.preview}>
                  <p role="status">
                    <strong>{changeText(shown)}</strong>
                    {shown.examined < shown.selected &&
                      t('catalog.countedOverTheFirstOf', {
                        examined: format().number(shown.examined),
                        selected: format().number(shown.selected)
                      })}
                  </p>
                  {Object.keys(shown.skipped).length > 0 && (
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
                  {shown.samples.length + shown.skip_samples.length > 0 && (
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>{t('common.record')}</th>
                          <th>{t('common.now')}</th>
                          <th>{t('catalog.after')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.samples.map(row => (
                          <tr key={`${row.entity_id}:${addressOf(row)}`}>
                            <td>
                              {row.title}
                              <span className={styles.address}>{addressOf(row)}</span>
                            </td>
                            <td className={styles.before}>{textOf(row.before)}</td>
                            <td>{textOf(row.after)}</td>
                          </tr>
                        ))}
                        {shown.skip_samples.map(row => (
                          <tr key={`${row.entity_id}:${row.attribute_id}:${row.message}`}>
                            <td>
                              {row.title}
                              {row.attribute_id !== null && (
                                <span className={styles.address}>{labelOf(row.attribute_id)}</span>
                              )}
                            </td>
                            <td colSpan={2} className={styles.muted}>
                              {t('catalog.skipped3', { message: row.message })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              )}
              {error && (
                <p className={styles.error} role="alert">
                  {errorMessage(error)}
                </p>
              )}
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="outline"
                disabled={action === null || preview.isPending}
                onClick={() => {
                  start.reset();
                  if (action) preview.mutate(action);
                }}
              >
                {preview.isPending ? t('catalog.checking') : t('common.preview')}
              </Button>
              <Button
                disabled={
                  shown === null ||
                  // With everything examined, a preview without changes means there are none
                  (shown.examined === shown.selected && shown.values === 0) ||
                  start.isPending
                }
                onClick={() => action && start.mutate(action)}
              >
                {start.isPending ? t('catalog.starting') : t('catalog.run')}
              </Button>
            </DialogActions>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

const textOf = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

const Choice = ({
  label,
  value,
  items,
  onChange
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  onChange: (value: string) => void;
}) => (
  <div className={styles.field}>
    <span>{label}</span>
    <Select value={value} onValueChange={next => onChange(String(next))} items={items}>
      <SelectTrigger aria-label={label} placeholder={t('catalog.choose')} />
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);
