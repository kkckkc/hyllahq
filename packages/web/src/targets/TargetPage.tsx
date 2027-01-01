import type { Channel } from '@hyllahq/api-types/channelsContract';
import { type DeliveryTarget, supportsChanges } from '@hyllahq/api-types/deliveriesContract';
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
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { ChannelBlock } from '../channels/ChannelBlock';
import { ChannelBreadcrumb } from '../channels/ChannelBreadcrumb';
import overview from '../channels/ChannelOverview.module.css';
import {
  deliveriesQuery,
  deliveryMethodsQuery,
  useDeliveryMutations
} from '../channels/deliveryQueries';
import { deliveryProblem, deliveryStatus } from '../channels/deliveryRunText';
import { brokenColumns, exportFieldsOf, goneFields } from '../channels/deliveryTemplateDraft';
import { DeliverReleaseDialog } from '../channels/ReleaseDialogs';
import { format, t } from '../i18n/i18n';
import { MenuText } from '../lib/MenuText';
import { Note } from '../lib/Note';
import { Pill } from '../lib/Pill';
import { localesQuery } from '../locales/localeQueries';
import { recurrenceText } from '../recurring/recurrenceText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelOf } from './ChannelOf';
import { addressOf, FORMAT_NAMES, METHOD_LABELS } from './deliveryLabels';
import { DeleteTargetDialog } from './DeleteTargetDialog';
import { DestinationFields } from './DestinationFields';
import { FileFields } from './FileFields';
import { withoutBroken } from './formatLayout';
import { NextDelivery } from './NextDelivery';
import { TargetHistory } from './TargetHistory';
import { RulesPanel } from './RulesPanel';
import { TargetProducts } from './TargetProducts';
import styles from './Targets.module.css';
import { TargetUpdates } from './TargetUpdates';
import { targetDeliveries } from './targetActions';
import { isPaused, lastResult, targetState, updatesLabel } from './targetText';
import { SENDS, UpdatesFields } from './UpdatesFields';
import { useTargetDraft } from './useTargetDraft';

/** What the file of a target holds, saved together, with what is wrong with it. */
const FileForm = ({
  channel,
  target,
  onSaved,
  onChanged
}: {
  channel: Channel;
  target: DeliveryTarget;
  /** Called once it is saved, and when what was changed is given up */
  onSaved: () => void;
  /** Told whether anything is still to be saved */
  onChanged: (changed: boolean) => void;
}) => {
  const draft = useTargetDraft({ channel, target });
  const { save, columns, setColumns, fileChanged } = draft;
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const fields = attributes.data && exportFieldsOf(channel, attributes.data);
  const broken = columns && fields ? brokenColumns(columns, fields) : [];
  const kept = withoutBroken(draft.format, columns ?? [], broken);
  useEffect(() => onChanged(fileChanged), [fileChanged, onChanged]);
  return (
    <form
      aria-label={t('targets.file')}
      className={styles.fileForm}
      onSubmit={event => {
        event.preventDefault();
        save.mutate('file', { onSuccess: onSaved });
      }}
    >
      {broken.length > 0 && columns && (
        <Note
          tone="bad"
          role="alert"
          action={
            kept.length > 0 && (
              <Button variant="outline" tone="neutral" size="sm" onClick={() => setColumns(kept)}>
                {kept.length > columns.length - broken.length
                  ? t('targets.releaseBroken')
                  : t('targets.removeBroken', { count: broken.length })}
              </Button>
            )
          }
        >
          <p>
            <strong>{t('targets.broken', { count: broken.length })}</strong>{' '}
            {t('targets.brokenText', {
              fields: format().list([
                ...new Set(broken.flatMap(row => goneFields(row, fields ?? [])))
              ])
            })}
          </p>
        </Note>
      )}
      <FileFields draft={draft} fields={fields} />
      <RulesPanel
        rows={draft.rules}
        fields={fields}
        columns={columns ?? []}
        onChange={draft.setRules}
      />
      {save.error && (
        <Note tone="bad" role="alert">
          {errorMessage(save.error)}
        </Note>
      )}
      {fileChanged && (
        <div className={styles.saveBar}>
          <span role="status">
            <strong>{t('targets.unsaved')}</strong> {t('targets.unsavedText')}
            {draft.sendsAgain && ` ${t('targets.sendsAgain')}`}
          </span>
          <Button variant="outline" tone="neutral" disabled={save.isPending} onClick={onSaved}>
            {t('targets.discard')}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {t('targets.saveChanges')}
          </Button>
        </div>
      )}
    </form>
  );
};

/** Changes where a target is or how it is updated, on its own. */
const PartDialog = ({
  part,
  channel,
  target,
  onSaved,
  onClose
}: {
  part: 'destination' | 'updates';
  channel: Channel;
  target: DeliveryTarget;
  onSaved: () => void;
  onClose: () => void;
}) => {
  const draft = useTargetDraft({ channel, target });
  const { save, updates } = draft;
  const waits = part === 'updates' && updates.incomplete;
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={styles.wide}>
        <DialogHeader>
          <DialogTitle>
            {t(part === 'destination' ? 'targets.editDestination' : 'targets.editUpdates')}
          </DialogTitle>
          <DialogDescription>{t('targets.appliesNext')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            // The form itself only checks its own kind of fields
            if (!waits && event.currentTarget.reportValidity())
              save.mutate(part, { onSuccess: onSaved });
          }}
        >
          <DialogBody>
            {part === 'destination' ? (
              <DestinationFields draft={draft} />
            ) : (
              <UpdatesFields
                target={target}
                format={draft.format}
                draft={updates}
                offersChanges={draft.offersChanges}
                dropsFastPath={draft.dropsFastPath}
                missing={draft.missing}
                rollback={draft.rollback}
                onRollbackChange={draft.setRollback}
              />
            )}
            <div role="status">{draft.sendsAgain && <Note>{t('targets.sendsAgain')}</Note>}</div>
            {waits && <p className={styles.muted}>{t('targets.incomplete')}</p>}
            {save.error && (
              <Note tone="bad" role="alert">
                {errorMessage(save.error)}
              </Note>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={save.isPending || waits}>
              {t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** Where a target is, in what form and in which language. */
const Destination = ({
  target: { method, format: kind, locale, config, has_secret },
  onEdit
}: {
  target: DeliveryTarget;
  onEdit: (() => void) | undefined;
}) => {
  const locales = useQuery(localesQuery(useWorkspaceId()));
  const address = addressOf(method, config);
  return (
    <ChannelBlock title={t('targets.destination')} onEdit={onEdit}>
      <dl className={overview.facts}>
        <dt>{t('channels.deliveryMethod')}</dt>
        <dd>{METHOD_LABELS[method]()}</dd>
        <dt>{t('common.format')}</dt>
        <dd>{FORMAT_NAMES[kind]()}</dd>
        <dt>{t('channels.language')}</dt>
        <dd>
          {locale === ''
            ? t('targets.noLanguage')
            : (locales.data?.find(({ code }) => code === locale)?.label ?? locale)}
        </dd>
        {address !== null && (
          <>
            <dt>{t('targets.address')}</dt>
            <dd>
              <code>{address}</code>
            </dd>
          </>
        )}
        {method !== 'file' && method !== 'local' && (
          <>
            <dt>{t('targets.credentials')}</dt>
            <dd>{t(has_secret ? 'targets.credentialsSet' : 'targets.credentialsMissing')}</dd>
          </>
        )}
      </dl>
    </ChannelBlock>
  );
};

/** What decides when a target is sent something, and of what. */
const Updates = ({
  channel,
  target,
  onEdit,
  onCopy
}: {
  channel: Channel;
  target: DeliveryTarget;
  onEdit: (() => void) | undefined;
  onCopy: (() => void) | undefined;
}) => {
  const { follows, live } = target;
  return (
    <ChannelBlock title={t('targets.updates')} onEdit={onEdit}>
      <p>
        <Pill tone={follows === null ? 'warn' : 'info'}>{updatesLabel(target)}</Pill>
      </p>
      <dl className={overview.facts}>
        {live && (
          <>
            <dt>{t('recurring.schedule')}</dt>
            <dd>{recurrenceText(live.recurrence)}</dd>
            {live.settings && (
              <>
                <dt>{t('common.products')}</dt>
                <dd>
                  <TargetProducts settings={live.settings} />
                </dd>
              </>
            )}
          </>
        )}
        {follows === 'live' && supportsChanges(target.method, target.format) && (
          <>
            <dt>{t('targets.whatIsSent')}</dt>
            <dd>{SENDS[target.send]()}</dd>
          </>
        )}
        {live?.full_recurrence && (
          <>
            <dt>{t('targets.fullDeliveries')}</dt>
            <dd>{recurrenceText(live.full_recurrence)}</dd>
          </>
        )}
        <dt>{t('releases.next')}</dt>
        <dd>
          <NextDelivery channel={channel} target={target} />
        </dd>
        {live?.next_full_run_at && channel.paused === null && !isPaused(target) && (
          <>
            <dt>{t('targets.nextFull')}</dt>
            <dd>{format().dateTime(live.next_full_run_at)}</dd>
          </>
        )}
      </dl>
      {follows !== null && (
        <p className={overview.note}>
          {t(follows === 'releases' ? 'targets.fixedReleases' : 'targets.fixedLive')}{' '}
          {onCopy && (
            <button type="button" className={styles.textButton} onClick={onCopy}>
              {t('targets.copyThis')}
            </button>
          )}
        </p>
      )}
    </ChannelBlock>
  );
};

const TargetDetail = ({ channel, target }: { channel: Channel; target: DeliveryTarget }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canEdit = useCan('schema.edit');
  const canReadReleases = useCan('data.view');
  const [open, setOpen] = useState<'delete' | 'release' | 'destination' | 'updates' | null>(null);
  const [changed, setChanged] = useState(false);
  // Saved, the form starts over from what the server has, without the credentials entered
  const [version, setVersion] = useState(0);
  const { run, toggle, respond } = useDeliveryMutations(workspace, channel.code);
  const { id, live, last_run, last_fast_run } = target;
  const params = { workspace, channel: channel.code };
  const paused = isPaused(target);
  const failure = run.error ?? toggle.error ?? respond.error;
  const methods = useQuery(deliveryMethodsQuery(workspace));
  const deliveries = targetDeliveries(channel, target);
  const { missing_sources } = target;
  const lacking = useId();
  const isLacking = missing_sources.length > 0;
  const locales = useQuery(localesQuery(workspace));
  const copy = () =>
    void navigate({
      to: '/$workspace/channels/$channel/targets/new',
      params,
      search: { copy: id }
    });
  // What is changed of the file would be lost, as the form starts over from what is saved
  const edit = (part: 'destination' | 'updates') =>
    canEdit && !changed ? () => setOpen(part) : undefined;
  const startOver = () => {
    setVersion(version + 1);
    setChanged(false);
  };
  return (
    <>
      <ChannelBreadcrumb channel={channel} page={target.name} />
      <PageHeader
        eyebrow={t('targets.deliveryTarget')}
        title={target.name}
        subtitle={
          <>
            {[
              METHOD_LABELS[target.method](),
              FORMAT_NAMES[target.format](),
              target.locale === ''
                ? t('targets.noLanguage')
                : (locales.data?.find(({ code }) => code === target.locale)?.label ?? target.locale)
            ].join(' · ')}
            {' · '}
            <TargetUpdates target={target} />
            {[targetState(target), lastResult(target)]
              .filter(Boolean)
              .map(text => ` · ${text}`)
              .join('')}
          </>
        }
      >
        {canEdit && (
          <>
            <Button
              variant="outline"
              tone="neutral"
              disabled={toggle.isPending || !deliveries.toggle.ready}
              // What is held can be reached, for what it is held for to be read
              focusableWhenDisabled={!deliveries.toggle.ready}
              aria-describedby={deliveries.toggle.ready ? undefined : lacking}
              onClick={() => toggle.mutate({ id, enabled: paused })}
            >
              {t(paused ? 'recurring.resume' : 'recurring.pause')}
            </Button>
            {canReadReleases && deliveries.release.available && (
              <Button
                variant="outline"
                tone="neutral"
                disabled={!deliveries.release.ready}
                onClick={() => setOpen('release')}
              >
                {t('channels.deliverRelease')}
              </Button>
            )}
            {deliveries.live.available && (
              <Button
                variant="outline"
                tone="neutral"
                disabled={run.isPending || !deliveries.live.ready}
                focusableWhenDisabled={isLacking}
                aria-describedby={isLacking ? lacking : undefined}
                onClick={() => run.mutate({ id })}
              >
                {t('channels.deliverNow')}
              </Button>
            )}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="outline"
                    tone="neutral"
                    aria-label={t('targets.moreActions', { target: target.name })}
                  />
                }
              >
                <MoreIcon />
              </MenuTrigger>
              <MenuContent align="end">
                {target.send === 'changes' && (
                  <MenuItem
                    disabled={run.isPending || !deliveries.live.ready}
                    onClick={() => run.mutate({ id, everything: true })}
                  >
                    <MenuText text={t('targets.sendAll')} hint={t('targets.sendAllHint')} />
                  </MenuItem>
                )}
                {deliveries.files.available && (
                  <MenuItem
                    disabled={run.isPending || !deliveries.files.ready}
                    onClick={() => run.mutate({ id, uploadAssets: true })}
                  >
                    <MenuText text={t('targets.uploadAll')} hint={t('targets.uploadAllHint')} />
                  </MenuItem>
                )}
                <MenuItem onClick={copy}>
                  <MenuText text={t('common.copy')} hint={t('targets.copyHint')} />
                </MenuItem>
                <MenuSeparator />
                <MenuItem tone="danger" icon={<TrashIcon />} onClick={() => setOpen('delete')}>
                  {t('common.delete')}
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {isLacking && (
        <Note
          tone="warn"
          action={
            canEdit && (
              <Button
                variant="outline"
                tone="neutral"
                size="sm"
                onClick={() => document.getElementById('target-file')?.focus()}
              >
                {t('targets.showLayout')}
              </Button>
            )
          }
        >
          <p id={lacking}>
            <strong>{t('targets.requiredMissing', { count: missing_sources.length })}</strong>{' '}
            {t(live !== null && !paused ? 'targets.scheduledFails' : 'targets.requiredMissingText')}{' '}
            {t('targets.requiredNames', { attributes: format().list(missing_sources) })}
          </p>
        </Note>
      )}
      {channel.paused && <Note tone="warn">{t('channels.pausedCannotDeliver')}</Note>}
      {methods.data && !methods.data.includes(target.method) && (
        <Note tone="warn">{t('targets.localUnavailable')}</Note>
      )}
      {paused && live?.pause_reason !== 'owner_access' && (
        <Note tone="warn">{t('targets.pausedText')}</Note>
      )}
      {live?.pause_reason === 'owner_access' && (
        <Note tone="bad">
          {live.settings === null
            ? t('channels.deliveryReason_owner_access')
            : t('recurring.pausedOwner', { owner: live.settings.owner.name })}
        </Note>
      )}
      {last_run !== null && deliveryProblem(last_run) !== null && (
        <Note tone={last_run.status === 'failed' ? 'bad' : 'info'}>
          {deliveryProblem(last_run)}
        </Note>
      )}
      {target.fast_path !== null && (
        <p className={styles.muted}>
          {t('channels.fastPath')}:{' '}
          {last_fast_run === null
            ? t('channels.fastPathNoneYet')
            : [deliveryStatus(last_fast_run), deliveryProblem(last_fast_run)]
                .filter(Boolean)
                .join(' ')}
        </p>
      )}
      <div className={canEdit ? styles.halves : undefined}>
        {canEdit && (
          <FileForm
            key={version}
            channel={channel}
            target={target}
            onSaved={startOver}
            onChanged={setChanged}
          />
        )}
        <div className={styles.aside}>
          <Destination target={target} onEdit={edit('destination')} />
          <Updates
            channel={channel}
            target={target}
            onEdit={edit('updates')}
            onCopy={canEdit ? copy : undefined}
          />
          {changed && <p className={styles.muted}>{t('targets.saveFirst')}</p>}
        </div>
      </div>
      {(open === 'destination' || open === 'updates') && (
        <PartDialog
          part={open}
          channel={channel}
          target={target}
          onSaved={() => {
            setOpen(null);
            startOver();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {canEdit && target.format === 'gdsn_xml' && (
        <div className={overview.panel}>
          <label className={styles.target}>
            {t('channels.gdsnUploadResponse')}
            <input
              type="file"
              accept=".xml,application/xml,text/xml"
              disabled={respond.isPending}
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) respond.mutate({ id, file });
                // The same file can be chosen again
                event.target.value = '';
              }}
            />
          </label>
          {respond.data && (
            <p role="status">{t('channels.gdsnResponseRead', { ...respond.data })}</p>
          )}
        </div>
      )}
      <TargetHistory target={target} />
      {open === 'release' && <DeliverReleaseDialog target={target} onClose={() => setOpen(null)} />}
      {open === 'delete' && (
        <DeleteTargetDialog
          target={target}
          onClose={() => setOpen(null)}
          onDeleted={() =>
            void navigate({
              to: '/$workspace/channels/$channel',
              params,
              search: { tab: 'targets' }
            })
          }
        />
      )}
    </>
  );
};

const TargetOf = ({ channel, id }: { channel: Channel; id: string }) => {
  const targets = useQuery(deliveriesQuery(useWorkspaceId(), channel.code));
  const target = targets.data?.find(one => one.id === id);
  if (target) return <TargetDetail channel={channel} target={target} />;
  return (
    <>
      {targets.error && <p role="alert">{errorMessage(targets.error)}</p>}
      {targets.data && <p>{t('common.notFound')}</p>}
    </>
  );
};

/** One delivery target: where it is, how it is updated, what it is sent, and how that went. */
export const TargetPage = ({ channel: code, id }: { channel: string; id: string }) => (
  <ChannelOf code={code}>{channel => <TargetOf channel={channel} id={id} />}</ChannelOf>
);
