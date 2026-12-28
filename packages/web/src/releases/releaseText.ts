import type { PublicationOptions, Release } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { format, t } from '../i18n/i18n';

/** The options a new release starts with. */
export const NEW_OPTIONS: PublicationOptions = {
  timing: { mode: 'now' },
  targets: [],
  exclusions: [],
  action: 'send',
  send: 'everything',
  first_release: 'selection'
};

/** A value of a record as it is sent; what is not text or a number is shown as JSON. */
export const changeValue = (value: unknown) =>
  value === null || value === undefined || value === ''
    ? '–'
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);

/** What people call a release by, such as r12. */
export const releaseNumber = (number: number) => `r${number}`;

export const releaseTitle = ({
  number,
  name,
  rollback,
  rollback_of
}: Pick<WorkspaceRelease, 'number' | 'name' | 'rollback' | 'rollback_of'>) => {
  const undone = rollback_of === null ? name : `${releaseNumber(rollback_of.number)} · ${name}`;
  return `${releaseNumber(number)} · ${rollback ? t('channels.rollbackName', { name: undone }) : name}`;
};

export const publicationStatus = (state: NonNullable<WorkspaceRelease['state']>) =>
  t(`channels.publication_${state}`);

/** How far a snapshot has come, which nothing was planned for. */
export const snapshotStatus = (status: Release['status']) => {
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

type Progress = Pick<WorkspaceRelease, 'state'> & {
  channels: readonly Pick<Release, 'status'>[];
};

export const releaseStatus = ({ state, channels }: Progress) =>
  state === null ? snapshotStatus(channels[0]?.status ?? 'failed') : publicationStatus(state);

/** The moment that matters most of a release: when it was sent, is planned for, or was made. */
export const releaseTime = ({
  state,
  published_at,
  options,
  created_at
}: Pick<WorkspaceRelease, 'state' | 'published_at' | 'created_at'> & {
  options: Pick<PublicationOptions, 'timing'> | null;
}) => {
  if (published_at !== null) {
    return t('channels.publicationSentAt', { date: format().dateTime(published_at) });
  }
  if (options?.timing.mode === 'scheduled' && state !== 'cancelled') {
    return timingLabel(options);
  }
  return t('releases.createdAt', { date: format().dateTime(created_at) });
};

export const timingLabel = ({ timing }: Pick<PublicationOptions, 'timing'>) => {
  switch (timing.mode) {
    case 'now':
      return t('channels.publicationNow');
    case 'scheduled':
      return t('channels.publicationPlannedFor', { date: format().dateTime(timing.at) });
    case 'after_reviews':
      return t('channels.publicationAfterReviews');
  }
};

/** Why each channel stopped; when it is the same for all of them, it is told once for the release. */
export const releaseErrors = (channels: WorkspaceRelease['channels']) => {
  const errors = channels.map(({ publication }) => publication?.error ?? null);
  const [first = null] = errors;
  return errors.every(error => error === first)
    ? { shared: first, own: channels.map(() => null) }
    : { shared: null, own: errors };
};

type Place = { channel: string; locale: string };

/** The channel and locale of the first chosen target. */
export const placeOfTargets = (
  available: { channels: readonly { targets: readonly (Place & { id: string })[] }[] },
  chosen: readonly string[],
  otherwise: Place
): Place => {
  const target = available.channels
    .flatMap(({ targets }) => targets)
    .find(one => one.id === chosen[0]);
  return target === undefined ? otherwise : { channel: target.channel, locale: target.locale };
};

type Sent = {
  state: WorkspaceRelease['state'];
  channels: {
    captured_at: string | null;
    publication?: { state: string; targets: { status: string; run_id: string | null }[] } | null;
  }[];
};

/** Whether some target did not get what was frozen for it, so that it can be sent again. */
export const canRetry = ({ state, channels }: Sent) =>
  (state === 'partial' || state === 'failed') &&
  channels.some(
    ({ captured_at, publication }) =>
      captured_at !== null &&
      publication?.targets.some(
        ({ status }) =>
          status === 'failed' || (publication.state === 'failed' && status === 'pending')
      )
  );

/** Whether it sent products that can go back to what they were. */
export const canRollBack = ({
  state,
  rollback,
  published_at,
  options
}: Pick<WorkspaceRelease, 'state' | 'rollback' | 'published_at'> & {
  options: Pick<PublicationOptions, 'action'> | null;
}) =>
  !rollback &&
  published_at !== null &&
  (state === null || state === 'published' || state === 'partial') &&
  options?.action !== 'remove';

/** Until something is sent; one that waits to be signed off once more can also be left as it is. */
export const canCancel = ({ state, channels }: Sent) =>
  state === 'waiting_approval' ||
  (state !== null &&
    !['published', 'partial', 'cancelled'].includes(state) &&
    !channels.some(({ publication }) =>
      publication?.targets.some(({ run_id }) => run_id !== null)
    ));
