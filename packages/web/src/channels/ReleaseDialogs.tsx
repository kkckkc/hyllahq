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
import { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { localesQuery } from '../locales/localeQueries';
import { optionsComplete, ReleaseOptionsFields } from '../releases/ReleaseOptionsFields';
import { ReleasePanel } from '../releases/ReleasePanel';
import { useCreateRelease, usePlaceLabel, useTargetMatches } from '../releases/releaseQueries';
import { placeOfTargets, publicationStatus, releaseTitle } from '../releases/releaseText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { useDeliveryMutations } from './deliveryQueries';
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

/** What came of a snapshot, which nothing was planned for. */
const SnapshotOverview = ({ release }: { release: Release }) => {
  const placeLabel = usePlaceLabel();
  return (
    <>
      <h3>
        {releaseTitle({ ...release.release, name: release.name, rollback: release.rollback })}
      </h3>
      <p>{[placeLabel(release), t('channels.releaseSnapshot')].join(' · ')}</p>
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
      {!release.rollback && (
        <ReleaseCriteriaPanel release={{ id: release.release.id, version: release.status }} />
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
  onClose
}: {
  channel: Channel;
  initialRelease?: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  // A copy can go to other channels than this one
  const [detail, setDetail] = useState(
    initialRelease === undefined ? undefined : { channel: channel.code, id: initialRelease }
  );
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
  const openRelease = (id: string, from = channel.code) => {
    setRollbackOpen(false);
    setDetail({ channel: from, id });
  };
  const selected = useQuery({
    queryKey: ['releases', workspace, detail?.channel, detail?.id],
    queryFn: () => api.releases.get({ workspace, ...detail! }),
    enabled: detail !== undefined,
    // Its channel can be left out of the release, which is then still shown
    refetchInterval: query => (query.state.status === 'error' ? false : 1000)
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
              <Button variant="ghost" onClick={() => setDetail(undefined)}>
                {t('channels.releases')}
              </Button>
              {selected.error && !selected.data && (
                <p role="alert">{errorMessage(selected.error)}</p>
              )}
              {rollbackOpen && selected.data ? (
                <>
                  <Button variant="ghost" onClick={() => setRollbackOpen(false)}>
                    {t('common.cancel')}
                  </Button>
                  <RollbackPanel
                    release={selected.data}
                    onCreated={id => openRelease(id, detail.channel)}
                  />
                </>
              ) : (
                <>
                  {selected.data && !selected.data.publication && (
                    <SnapshotOverview release={selected.data} />
                  )}
                  {selected.data?.publication && (
                    <ReleasePanel
                      key={selected.data.release.id}
                      id={selected.data.release.id}
                      onCopied={copy => {
                        const part =
                          copy.channels.find(one => one.channel === channel.code) ??
                          copy.channels[0]!;
                        openRelease(part.id, part.channel);
                      }}
                    />
                  )}
                  {selected.data?.rollback && (
                    <RollbackDetails
                      release={{ ...selected.data, rollback: selected.data.rollback }}
                      openSource={id => openRelease(id, detail.channel)}
                    />
                  )}
                  {selected.data &&
                    !selected.data.rollback &&
                    canEdit &&
                    selected.data.published_at !== null &&
                    selected.data.publication?.options.action !== 'remove' &&
                    (!selected.data.publication ||
                      ['published', 'partial'].includes(selected.data.publication.state)) && (
                      <Button onClick={() => setRollbackOpen(true)}>
                        {t('channels.rollbackRelease')}
                      </Button>
                    )}
                </>
              )}
            </>
          ) : (
            <>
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
                            {releaseTitle({
                              ...release.release,
                              name: release.name,
                              rollback: release.rollback
                            })}
                          </Button>
                          {release.release.parts > 1 && (
                            <p className={styles.muted}>
                              {t('releases.partOf', { count: release.release.parts })}
                            </p>
                          )}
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
  /** Given the release as one of its channels has it */
  onCreated: (channel: Channel, release: Release) => void;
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
  const [options, setOptions] = useState<PublicationOptions>({
    timing: { mode: 'now' },
    targets: [],
    exclusions: [],
    action: 'send',
    send: 'everything',
    first_release: 'selection'
  });
  const available = useChannelTargets();
  // The conditions need some channel and locale to be complete; each target then has its own
  const own = deliver
    ? placeOfTargets(available, options.targets, { channel: channelCode, locale })
    : { channel: channelCode, locale };
  const view = views.find(one => one.id === records.viewId);
  const criteria = useCriteria({
    of: records.viewId,
    filter: view?.record_filter ?? filter ?? NO_CRITERIA,
    own
  });
  // Once they are edited, the criteria are those of the release and no longer of the view
  const selectionWith = (asked: RecordFilter) =>
    criteria.draft === null
      ? selectionFor(entityTypeId, records, selectedIds, filter, deliver)
      : selectionFor(entityTypeId, { ...records, viewId: '' }, selectedIds, asked, deliver);
  const selection = selectionWith(criteria.filter);
  const matches = useTargetMatches(
    deliver && !records.ticked && !criteria.unfinished ? selectionWith(criteria.counted) : null,
    options.targets
  );
  const snapshot = useMutation({
    mutationFn: (selectedChannel: Channel) =>
      api.releases.create({ workspace, channel: selectedChannel.code, name, locale, selection }),
    onSuccess: (release, selectedChannel) => {
      void client.invalidateQueries({ queryKey: ['releases', workspace, selectedChannel.code] });
      onCreated(selectedChannel, release);
    }
  });
  const planned = useCreateRelease();
  const pending = snapshot.isPending || planned.isPending;
  const failure = deliver ? (planned.error ?? matches.error) : snapshot.error;

  return (
    <Dialog open onOpenChange={open => !open && !pending && onClose()}>
      <DialogContent className={styles.wide}>
        <DialogHeader>
          <DialogTitle>{t('channels.createRelease')}</DialogTitle>
          <DialogDescription>{t('channels.releaseDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            if (!deliver) {
              if (channel) snapshot.mutate(channel);
              return;
            }
            if (!optionsComplete(options)) return;
            planned.mutate(
              { name, options, selection },
              {
                onSuccess: ({ channels: [release] }) => {
                  const at = channels.find(one => one.code === release?.channel);
                  if (at && release) onCreated(at, release);
                }
              }
            );
          }}
        >
          <DialogBody>
            {failure && <p role="alert">{errorMessage(failure)}</p>}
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
            {!deliver && (
              <div className={styles.pair}>
                <Field>
                  <FieldLabel>{t('common.channel')}</FieldLabel>
                  <ChoiceSelect
                    label={t('common.channel')}
                    value={channelCode}
                    items={channels.map(item => ({ value: item.code, label: item.label }))}
                    onChange={code => {
                      setChannelCode(code);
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
                        label:
                          locales.data?.find(candidate => candidate.code === code)?.label ?? code
                      }))
                    ]}
                    onChange={setLocale}
                  />
                </Field>
              </div>
            )}
            <ReleaseRecordsFields
              place={deliver ? null : own}
              own={own}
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
            {deliver && (
              <ReleaseOptionsFields
                available={available}
                previews={records.ticked ? undefined : matches.data}
                options={options}
                onChange={setOptions}
              />
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                !channel ||
                name.trim() === '' ||
                (!records.ticked && criteria.unfinished) ||
                pending ||
                (deliver && !optionsComplete(options))
              }
            >
              {t('common.create')}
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
