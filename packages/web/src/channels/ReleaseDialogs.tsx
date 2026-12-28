import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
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
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { localesQuery } from '../locales/localeQueries';
import { optionsComplete, ReleaseOptionsFields } from '../releases/ReleaseOptionsFields';
import { useCreateRelease, useRefreshReleases, useTargetMatches } from '../releases/releaseQueries';
import { NEW_OPTIONS, placeOfTargets } from '../releases/releaseText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { useDeliveryMutations } from './deliveryQueries';
import { initialChoice, ReleaseRecordsFields, selectionFor } from './ReleaseCriteria';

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

const localeLabel = (locale: string) => (locale === '' ? t('channels.releaseNoLocale') : locale);

export const ReleaseHistoryLabel = ({ channel, id }: { channel: string; id: string }) => {
  const workspace = useWorkspaceId();
  const release = useQuery({
    queryKey: ['releases', workspace, channel, id],
    queryFn: () => api.releases.get({ workspace, channel, id }),
    staleTime: Infinity
  });
  if (!release.data) return <span>{id}</span>;
  return (
    <Link to="/$workspace/releases/$id" params={{ workspace, id: release.data.release.id }}>
      {release.data.rollback
        ? t('channels.rollbackName', { name: release.data.name })
        : release.data.name}
    </Link>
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
  /** Given the ID of the release as the workspace has it */
  onCreated: (id: string) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const refresh = useRefreshReleases();
  const locales = useQuery(localesQuery(workspace));
  const [name, setName] = useState('');
  const [channelCode, setChannelCode] = useState(channels[0]?.code ?? '');
  const channel = channels.find(item => item.code === channelCode);
  const [locale, setLocale] = useState(channel?.locale_codes[0] ?? '');
  const [deliver, setDeliver] = useState(true);
  const [records, setRecords] = useState(() => initialChoice(filter, selectedIds.length, openView));
  const [options, setOptions] = useState(NEW_OPTIONS);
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
    onSuccess: ({ release }) => {
      void refresh();
      onCreated(release.id);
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
            planned.mutate({ name, options, selection }, { onSuccess: ({ id }) => onCreated(id) });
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
