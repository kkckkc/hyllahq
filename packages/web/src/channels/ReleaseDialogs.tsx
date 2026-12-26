import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { PublicationOptions, Release } from '@hyllahq/api-types/releasesContract';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import { Button } from '@hyllahq/components/Button';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { RecurrenceFields } from '../recurring/RecurrenceFields';
import { RecurringList } from '../recurring/RecurringList';
import { newRecurrence, recurrenceOf } from '../recurring/recurrenceTime';
import { recurringKey } from '../recurring/recurringQueries';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { deliveriesQuery, useDeliveryMutations } from './deliveryQueries';
import {
  PublicationOptionsFields,
  PublicationPanel,
  PublicationTargetsField,
  publicationStatus
} from './PublicationPanel';
import {
  initialChoice,
  ReleaseCriteriaPanel,
  ReleaseRecordsFields,
  selectionFor
} from './ReleaseCriteria';
import { RollbackDetails, RollbackPanel } from './RollbackPanel';
import { publicationError } from './releaseText';

const PAGE_SIZE = 25;

const useReleases = (channel: string, locale?: string) => {
  const workspace = useWorkspaceId();
  return useInfiniteQuery({
    queryKey: ['releases', workspace, channel, 'list', locale],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.releases.list({
        workspace,
        channel,
        locale,
        status: locale === undefined ? undefined : 'ready',
        offset: pageParam,
        limit: PAGE_SIZE
      }),
    getNextPageParam: (last, _pages, offset) =>
      last.length === PAGE_SIZE ? offset + PAGE_SIZE : undefined,
    refetchInterval: 3000
  });
};

const releaseStatus = (status: Release['status']) => {
  switch (status) {
    case 'queued':
      return t('channels.releaseQueued');
    case 'capturing':
      return t('channels.releaseCapturing');
    case 'ready':
      return t('channels.releaseReady');
    case 'failed':
      return t('channels.releaseFailed');
    case 'cancelled':
      return t('channels.releaseCancelled');
  }
};

const localeLabel = (locale: string) => (locale === '' ? t('channels.releaseNoLocale') : locale);

const timingLabel = ({ timing }: PublicationOptions) => {
  switch (timing.mode) {
    case 'now':
      return t('channels.publicationNow');
    case 'scheduled':
      return t('channels.publicationPlannedFor', { date: format().dateTime(timing.at) });
    case 'after_reviews':
      return t('channels.publicationAfterReviews');
  }
};

/** Where a release goes and when, and for a snapshot what came of it. */
const ReleaseOverview = ({ channel, release }: { channel: Channel; release: Release }) => {
  const workspace = useWorkspaceId();
  const locales = useQuery(localesQuery(workspace));
  const options = release.publication?.options;
  const canEdit = useCan('schema.edit');
  const planned = release.publication?.targets ?? [];
  const targets = useQuery({
    ...deliveriesQuery(workspace, channel.code),
    enabled: canEdit && options !== undefined && planned.length === 0
  });
  const targetNames = options?.targets.map(
    id =>
      (planned.find(one => one.id === id) ?? targets.data?.find(one => one.id === id))?.name ?? id
  );
  return (
    <>
      <p>
        {[
          channel.label,
          locales.data?.find(one => one.code === release.locale)?.label ??
            localeLabel(release.locale),
          ...(options === undefined
            ? [t('channels.releaseSnapshot')]
            : [timingLabel(options), ...(targetNames ?? [])])
        ].join(' · ')}
      </p>
      {!release.publication && (
        <>
          <h3>{release.name}</h3>
          <p role="status">{releaseStatus(release.status)}</p>
          {release.error && <p role="alert">{release.error}</p>}
          {release.captured_at !== null && (
            <p>
              {t('channels.releaseCapturedAt')}: {format().dateTime(release.captured_at)}
              {release.records !== null &&
                ` · ${t('channels.deliveryRecords')}: ${format().number(release.records)}`}
              {release.excluded_products !== null &&
                release.excluded_products > 0 &&
                ` · ${t('channels.releaseExcluded', { count: release.excluded_products })}`}
            </p>
          )}
          {!release.rollback && <ReleaseCriteriaPanel release={release} />}
        </>
      )}
    </>
  );
};

export const ReleaseHistoryLabel = ({ channel, id }: { channel: string; id: string }) => {
  const workspace = useWorkspaceId();
  const release = useQuery({
    queryKey: ['releases', workspace, channel, id],
    queryFn: () => api.releases.get({ workspace, channel, id }),
    staleTime: Infinity
  });
  return (
    <span>
      {release.data?.rollback
        ? t('channels.rollbackName', { name: release.data.name })
        : (release.data?.name ?? id)}
    </span>
  );
};

export const ReleasesDialog = ({
  channel,
  initialRelease,
  initialRecurring = false,
  onClose
}: {
  channel: Channel;
  initialRelease?: string;
  /** Opens with what is released on a schedule */
  initialRecurring?: boolean;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const [detail, setDetail] = useState(initialRelease);
  const [recurring, setRecurring] = useState(initialRecurring);
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const client = useQueryClient();
  const canEdit = useCan('schema.edit');
  const canWatch = useCan('data.view');
  const watchArgs = { workspace, channel: channel.code };
  const watchKey = ['release-watch', workspace, channel.code];
  const watch = useQuery({
    queryKey: watchKey,
    queryFn: () => api.releases.rollback.watch(watchArgs),
    enabled: canWatch
  });
  const switchWatch = useMutation({
    mutationFn: (watching: boolean) => api.releases.rollback.setWatch({ ...watchArgs, watching }),
    onSuccess: data => client.setQueryData(watchKey, data)
  });
  const openRelease = (id: string | undefined) => {
    setRollbackOpen(false);
    setDetail(id);
  };
  const selected = useQuery({
    queryKey: ['releases', workspace, channel.code, detail],
    queryFn: () => api.releases.get({ workspace, channel: channel.code, id: detail! }),
    enabled: detail !== undefined,
    refetchInterval: 1000
  });
  const releases = useReleases(channel.code);
  const items = releases.data?.pages.flat() ?? [];
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('channels.releasesFor', { channel: channel.label })}</DialogTitle>
        </DialogHeader>
        <DialogBody className={styles.releases}>
          {detail !== undefined ? (
            <>
              <Button variant="ghost" onClick={() => openRelease(undefined)}>
                {t(recurring ? 'recurring.title' : 'channels.releases')}
              </Button>
              {selected.error && <p role="alert">{errorMessage(selected.error)}</p>}
              {rollbackOpen && selected.data ? (
                <>
                  <Button variant="ghost" onClick={() => setRollbackOpen(false)}>
                    {t('common.cancel')}
                  </Button>
                  <RollbackPanel release={selected.data} onCreated={openRelease} />
                </>
              ) : (
                <>
                  {selected.data && <ReleaseOverview channel={channel} release={selected.data} />}
                  {selected.data?.publication && (
                    <PublicationPanel
                      key={detail}
                      release={{ ...selected.data, publication: selected.data.publication }}
                    />
                  )}
                  {selected.data?.rollback && (
                    <RollbackDetails
                      release={{ ...selected.data, rollback: selected.data.rollback }}
                      openSource={openRelease}
                    />
                  )}
                  {selected.data &&
                    !selected.data.rollback &&
                    canEdit &&
                    selected.data.published_at !== null &&
                    (!selected.data.publication ||
                      ['published', 'partial'].includes(selected.data.publication.state)) && (
                      <Button onClick={() => setRollbackOpen(true)}>
                        {t('channels.rollbackRelease')}
                      </Button>
                    )}
                </>
              )}
            </>
          ) : recurring && canEdit ? (
            <>
              <Button variant="ghost" onClick={() => setRecurring(false)}>
                {t('channels.releases')}
              </Button>
              <RecurringList channel={channel.code} onOpenRelease={openRelease} />
            </>
          ) : (
            <>
              {canEdit && (
                <Button variant="ghost" onClick={() => setRecurring(true)}>
                  {t('recurring.title')}
                </Button>
              )}
              {watch.data && (
                <Button
                  variant="ghost"
                  disabled={switchWatch.isPending}
                  onClick={() => switchWatch.mutate(!watch.data.watching)}
                >
                  {t(watch.data.watching ? 'channels.rollbackUnwatch' : 'channels.rollbackWatch')}
                </Button>
              )}
              {switchWatch.error && <p role="alert">{errorMessage(switchWatch.error)}</p>}
              {releases.error && <p role="alert">{errorMessage(releases.error)}</p>}
              {releases.data && items.length === 0 && <p>{t('channels.noReleases')}</p>}
              {items.length > 0 && (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('common.name')}</TableHead>
                      <TableHead>{t('common.locale')}</TableHead>
                      <TableHead>{t('common.status')}</TableHead>
                      <TableHead>{t('channels.releaseCapturedAt')}</TableHead>
                      <TableHead>{t('channels.deliveryRecords')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map(release => (
                      <TableRow key={release.id}>
                        <TableCell>
                          <Button variant="ghost" onClick={() => openRelease(release.id)}>
                            {release.rollback
                              ? t('channels.rollbackName', { name: release.name })
                              : release.name}
                          </Button>
                        </TableCell>
                        <TableCell>{localeLabel(release.locale)}</TableCell>
                        <TableCell>
                          {release.publication
                            ? publicationStatus(release.publication.state)
                            : releaseStatus(release.status)}
                          {release.error && (
                            <p>
                              {release.publication
                                ? publicationError(release.error)
                                : release.error}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          {release.captured_at === null
                            ? null
                            : format().dateTime(release.captured_at)}
                        </TableCell>
                        <TableCell>
                          {release.records === null ? null : format().number(release.records)}
                          {release.excluded_products !== null && release.excluded_products > 0 && (
                            <p>
                              {t('channels.releaseExcluded', { count: release.excluded_products })}
                            </p>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {releases.hasNextPage && (
                <Button
                  variant="ghost"
                  disabled={releases.isFetchingNextPage}
                  onClick={() => void releases.fetchNextPage()}
                >
                  {t('channels.moreReleases')}
                </Button>
              )}
            </>
          )}
        </DialogBody>
        <DialogActions>
          <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

export const CreateReleaseDialog = ({
  channels,
  entityTypeId,
  selectedIds,
  filter,
  views,
  openView,
  onCreated,
  onRepeated,
  onClose
}: {
  channels: readonly Channel[];
  entityTypeId: string;
  /** The ticked records; none when everything the list matches is selected */
  selectedIds: string[];
  /** What the list is searching for; left out when a release cannot search for it */
  filter: RecordFilter | undefined;
  views: readonly SavedView[];
  /** The saved view the list shows unchanged */
  openView: string | undefined;
  onCreated: (channel: Channel, release: Release) => void;
  /** Saved to be made on a schedule, so there is no release yet */
  onRepeated: (channel: Channel) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const locales = useQuery(localesQuery(workspace));
  const [name, setName] = useState('');
  const [channelCode, setChannelCode] = useState(channels[0]?.code ?? '');
  const channel = channels.find(item => item.code === channelCode);
  const [locale, setLocale] = useState(channel?.locale_codes[0] ?? '');
  const [deliver, setDeliver] = useState(true);
  const [records, setRecords] = useState(() => initialChoice(filter, selectedIds.length, openView));
  const view = views.find(one => one.id === records.viewId);
  const criteria = useCriteria({
    of: records.viewId,
    filter: view?.record_filter ?? filter ?? NO_CRITERIA,
    own: { channel: channelCode, locale }
  });
  // Once they are edited, the criteria are those of the release and no longer of the view
  const selectionWith = (asked: RecordFilter) =>
    criteria.draft === null
      ? selectionFor(entityTypeId, records, selectedIds, filter, deliver)
      : selectionFor(entityTypeId, { ...records, viewId: '' }, selectedIds, asked, deliver);
  const selection = selectionWith(criteria.filter);
  const [options, setOptions] = useState<PublicationOptions>({
    timing: { mode: 'now' },
    targets: [],
    exclusions: []
  });
  const [repeats, setRepeats] = useState(false);
  const [recurrence, setRecurrence] = useState(newRecurrence);
  const [runUnchanged, setRunUnchanged] = useState(false);
  const repeat = useMutation({
    mutationFn: (selectedChannel: Channel) =>
      api.recurring.create({
        workspace,
        subject: {
          kind: 'release',
          channel: selectedChannel.code,
          name,
          locale,
          selection: { ...selection, ready: false },
          targets: options.targets
        },
        recurrence: recurrenceOf(recurrence, format().utcOffset(new Date())),
        run_unchanged: runUnchanged
      }),
    onSuccess: (_definition, selectedChannel) => {
      void client.invalidateQueries({ queryKey: recurringKey(workspace) });
      onRepeated(selectedChannel);
    }
  });
  const pending = repeat.isPending;
  const create = useMutation({
    mutationFn: ({
      selectedChannel,
      publication
    }: {
      selectedChannel: Channel;
      publication?: PublicationOptions;
    }) =>
      api.releases.create({
        workspace,
        channel: selectedChannel.code,
        name,
        locale,
        selection,
        publication
      }),
    onSuccess: (release, { selectedChannel }) => {
      void client.invalidateQueries({ queryKey: ['releases', workspace, selectedChannel.code] });
      onCreated(selectedChannel, release);
    }
  });

  return (
    <Dialog open onOpenChange={open => !open && !create.isPending && !pending && onClose()}>
      <DialogContent className={styles.wide}>
        <DialogHeader>
          <DialogTitle>{t('channels.createRelease')}</DialogTitle>
          <DialogDescription>{t('channels.releaseDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            if (channel && deliver && repeats) {
              if (options.targets.length > 0) repeat.mutate(channel);
            } else if (channel && (!deliver || options.targets.length > 0))
              create.mutate({
                selectedChannel: channel,
                publication: deliver ? options : undefined
              });
          }}
        >
          <DialogBody>
            {(create.error ?? repeat.error) && (
              <p role="alert">{errorMessage(create.error ?? repeat.error)}</p>
            )}
            {channels.length === 0 && <p>{t('channels.releaseNeedsChannel')}</p>}
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <div className={styles.pair}>
              <Field>
                <FieldLabel>{t('common.channel')}</FieldLabel>
                <ChoiceSelect
                  label={t('common.channel')}
                  value={channelCode}
                  items={channels.map(item => ({ value: item.code, label: item.label }))}
                  onChange={code => {
                    setChannelCode(code);
                    setOptions({ ...options, targets: [] });
                    setLocale(channels.find(item => item.code === code)?.locale_codes[0] ?? '');
                  }}
                />
              </Field>
              <Field>
                <FieldLabel>{t('common.locale')}</FieldLabel>
                <ChoiceSelect
                  label={t('common.locale')}
                  value={locale}
                  items={[
                    { value: '', label: localeLabel('') },
                    ...(channel?.locale_codes ?? []).map(code => ({
                      value: code,
                      label: locales.data?.find(candidate => candidate.code === code)?.label ?? code
                    }))
                  ]}
                  onChange={next => {
                    setLocale(next);
                    setOptions({ ...options, targets: [] });
                  }}
                />
              </Field>
            </div>
            <ReleaseRecordsFields
              channel={channelCode}
              locale={locale}
              entityTypeId={entityTypeId}
              criteria={criteria}
              counted={selectionWith(criteria.counted)}
              choice={records}
              tickedCount={selectedIds.length}
              hasSearch={filter !== undefined}
              views={views}
              deliver={deliver}
              onChange={setRecords}
            />
            <Field>
              <FieldLabel render={<span />}>{t('channels.releaseWhat')}</FieldLabel>
              <fieldset aria-label={t('channels.releaseWhat')} className={styles.modes}>
                {[false, true].map(mode => (
                  <label key={String(mode)} className={styles.mode}>
                    <input
                      type="radio"
                      name="release-mode"
                      checked={deliver === mode}
                      onChange={() => setDeliver(mode)}
                    />
                    <span>
                      <strong>
                        {mode ? t('channels.releaseDeliver') : t('channels.releaseSnapshot')}
                      </strong>
                      <span className={styles.muted}>
                        {mode
                          ? t('channels.releaseDeliverText')
                          : t('channels.releaseSnapshotText')}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </Field>
            {deliver && !repeats && (
              <PublicationOptionsFields
                channel={channelCode}
                locale={locale}
                options={options}
                onChange={setOptions}
              />
            )}
            {deliver && (
              <Switch checked={repeats} onCheckedChange={setRepeats}>
                {t('recurring.repeat')}
              </Switch>
            )}
            {deliver && repeats && (
              <>
                <RecurrenceFields
                  recurrence={recurrence}
                  runUnchanged={runUnchanged}
                  onChange={setRecurrence}
                  onRunUnchangedChange={setRunUnchanged}
                />
                <PublicationTargetsField
                  channel={channelCode}
                  locale={locale}
                  selected={options.targets}
                  onChange={targets => setOptions({ ...options, targets })}
                />
              </>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={create.isPending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                !channel ||
                name.trim() === '' ||
                (!records.ticked && criteria.unfinished) ||
                create.isPending ||
                pending ||
                (deliver && repeats && recurrence.type === 'weekdays' && !recurrence.days.length) ||
                (deliver && options.targets.length === 0)
              }
            >
              {t(deliver && repeats ? 'recurring.save' : 'common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

export const DeliverReleaseDialog = ({
  target,
  onClose
}: {
  target: DeliveryTarget;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const releases = useReleases(target.channel, target.locale);
  const [releaseId, setReleaseId] = useState('');
  const { run } = useDeliveryMutations(workspace, target.channel);
  const items = releases.data?.pages.flat() ?? [];
  return (
    <Dialog open onOpenChange={open => !open && !run.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('channels.deliverRelease')}</DialogTitle>
          <DialogDescription>
            {t('channels.deliverReleaseTo', {
              target: target.name,
              locale: localeLabel(target.locale)
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            if (releaseId !== '') run.mutate({ id: target.id, releaseId }, { onSuccess: onClose });
          }}
        >
          <DialogBody>
            {(run.error ?? releases.error) && (
              <p role="alert">{errorMessage(run.error ?? releases.error)}</p>
            )}
            {releases.data && items.length === 0 && <p>{t('channels.noReadyReleases')}</p>}
            {items.length > 0 && (
              <Field>
                <FieldLabel>{t('channels.releases')}</FieldLabel>
                <select
                  required
                  className={styles.select}
                  aria-label={t('channels.releases')}
                  value={releaseId}
                  onChange={event => setReleaseId(event.target.value)}
                >
                  <option value="" disabled>
                    {t('channels.chooseRelease')}
                  </option>
                  {items.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {format().dateTime(item.captured_at!)} ·{' '}
                      {format().number(item.records!)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {releases.hasNextPage && (
              <Button
                type="button"
                variant="ghost"
                disabled={releases.isFetchingNextPage}
                onClick={() => void releases.fetchNextPage()}
              >
                {t('channels.moreReleases')}
              </Button>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={run.isPending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={releaseId === '' || run.isPending}>
              {t('channels.deliverRelease')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
