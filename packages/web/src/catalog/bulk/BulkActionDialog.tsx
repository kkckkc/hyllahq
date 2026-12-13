import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { isUiEditable } from '@hyllahq/api-types/attributeOwnership';
import type {
  BulkActionInput,
  BulkChangeRow,
  BulkSelection,
  BulkSkipReason
} from '@hyllahq/api-types/bulkActionsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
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
  { type: 'set', label: 'Set value' },
  { type: 'fill_empty', label: 'Fill empty' },
  { type: 'find_replace', label: 'Find & replace' }
];

const ALL_CHANNELS = ':all';

export type BulkActionDialogProps = {
  entityTypeId: string;
  selection: BulkSelection;
  /** What is selected, as the user reads it */
  selectionLabel: string;
  /** The locale and channel to start from */
  locale?: string | undefined;
  channel?: string | undefined;
  onClose: () => void;
};

/** One change to every selected record: chosen, previewed and then run as a job. */
export const BulkActionDialog = ({
  entityTypeId,
  selection,
  selectionLabel,
  locale,
  channel,
  onClose
}: BulkActionDialogProps) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributesResult = useQuery(attributesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const [draft, setDraft] = useState<BulkDraft>(() => emptyDraft(locale ?? '', channel));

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
        : `${candidate.label} (owned upstream)`
    }));
  const textChoices = [
    { value: EVERY, label: 'All text attributes' },
    ...attributeChoices(attributes.filter(isTextAttribute))
  ];
  const showLocale = draft.type === 'find_replace' || attribute?.localizable === true;
  const showChannel = draft.type === 'find_replace' || attribute?.scopable === true;
  const localeChoices = [
    ...(draft.type === 'find_replace' ? [{ value: EVERY, label: 'All locales' }] : []),
    ...localeList.map(candidate => ({ value: candidate.code, label: candidate.label }))
  ];
  const channelChoices = [
    ...(draft.type === 'find_replace' ? [{ value: ALL_CHANNELS, label: 'All channels' }] : []),
    { value: unscoped, label: 'Not channel specific' },
    ...(channels.data ?? []).map(candidate => ({ value: candidate.code, label: candidate.label }))
  ];

  const labelOf = (id: string) => attributes.find(candidate => candidate.id === id)?.label ?? id;
  const addressOf = (row: Pick<BulkChangeRow, 'attribute_id' | 'locale' | 'channel'>) =>
    [labelOf(row.attribute_id), row.locale, row.channel].filter(part => part !== '*').join(' · ');
  const error = preview.error ?? start.error;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Bulk action</DialogTitle>
          <span className={styles.muted}>{selectionLabel}</span>
        </DialogHeader>
        {start.data ? (
          <>
            <DialogBody>
              <p role="status">
                <strong>{start.data.name}</strong> runs in the background. You will be told in your
                inbox when it is done, and you can review and undo its changes on the Jobs page.
              </p>
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: start.data.id }}>
                <Button>Open in Jobs</Button>
              </Link>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogBody className={styles.body}>
              <fieldset className={styles.tabs} aria-label="Action">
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
                      <span>Find</span>
                      <Input
                        aria-label="Find"
                        value={draft.find}
                        onChange={event => change({ find: event.target.value })}
                      />
                    </div>
                    <div className={styles.field}>
                      <span>Replace with</span>
                      <Input
                        aria-label="Replace with"
                        value={draft.replace}
                        onChange={event => change({ replace: event.target.value })}
                      />
                    </div>
                    <Choice
                      label="In"
                      value={draft.findIn || EVERY}
                      items={textChoices}
                      onChange={findIn => change({ findIn: findIn === EVERY ? '' : findIn })}
                    />
                  </>
                ) : (
                  <Choice
                    label="Attribute"
                    value={draft.attributeId}
                    items={attributeChoices(attributes)}
                    onChange={attributeId => change({ attributeId, value: null })}
                  />
                )}
                {showLocale && (
                  <Choice
                    label="Locale"
                    value={chosen.locale}
                    items={localeChoices}
                    onChange={next => change({ locale: next })}
                  />
                )}
                {showChannel && (
                  <Choice
                    label="Channel"
                    value={
                      draft.channel ?? (draft.type === 'find_replace' ? ALL_CHANNELS : unscoped)
                    }
                    items={channelChoices}
                    onChange={next => change({ channel: next === ALL_CHANNELS ? undefined : next })}
                  />
                )}
                {draft.type !== 'find_replace' && attribute && (
                  <div className={styles.field}>
                    <span>Value</span>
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
                    Match case
                  </Checkbox>
                  <Checkbox
                    checked={draft.wholeValue}
                    onCheckedChange={checked => change({ wholeValue: checked === true })}
                  >
                    Whole value
                  </Checkbox>
                </div>
              )}
              {draft.type === 'set' && attribute?.overridable && (
                <Checkbox
                  checked={draft.includeOverrides}
                  onCheckedChange={checked => change({ includeOverrides: checked === true })}
                >
                  Set on every variant, replacing their own values
                </Checkbox>
              )}

              {shown && (
                <section aria-label="Preview" className={styles.preview}>
                  <p role="status">
                    <strong>{changeText(shown)}</strong>
                    {shown.examined < shown.selected &&
                      ` Counted over the first ${shown.examined.toLocaleString('en')} of ${shown.selected.toLocaleString('en')} selected records.`}
                  </p>
                  {Object.keys(shown.skipped).length > 0 && (
                    <ul className={styles.skips} aria-label="Skipped">
                      {Object.entries(shown.skipped).map(([reason, count]) => (
                        <li key={reason}>
                          {count.toLocaleString('en')} skipped:{' '}
                          {SKIP_LABELS[reason as BulkSkipReason]}
                        </li>
                      ))}
                    </ul>
                  )}
                  {shown.samples.length + shown.skip_samples.length > 0 && (
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Record</th>
                          <th>Now</th>
                          <th>After</th>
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
                              Skipped: {row.message}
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
                Cancel
              </Button>
              <Button
                variant="outline"
                disabled={action === null || preview.isPending}
                onClick={() => {
                  start.reset();
                  if (action) preview.mutate(action);
                }}
              >
                {preview.isPending ? 'Checking…' : 'Preview'}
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
                {start.isPending ? 'Starting…' : 'Run'}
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
      <SelectTrigger aria-label={label} placeholder="Choose" />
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
