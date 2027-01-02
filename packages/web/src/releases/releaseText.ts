import type { PublicationOptions, Release } from '@hyllahq/api-types/releasesContract';
import type { ReleaseChange, WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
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

/** How many things differ in a product, each once however many targets get it. */
export const changesIn = (
  changes: readonly Pick<ReleaseChange, 'entity_id' | 'kind' | 'fields'>[]
) =>
  new Set(
    changes.flatMap(({ entity_id, kind, fields }) =>
      fields.length === 0
        ? [JSON.stringify([entity_id, kind])]
        : fields.map(({ field }) => JSON.stringify([entity_id, kind, field]))
    )
  ).size;

/** What people call a release by, such as r12. */
export const releaseNumber = (number: number) => `r${number}`;

/** What a release is called, without its number. */
export const releaseName = ({
  name,
  rollback,
  rollback_of
}: Pick<WorkspaceRelease, 'name' | 'rollback' | 'rollback_of'>) => {
  const undone = rollback_of === null ? name : `${releaseNumber(rollback_of.number)} · ${name}`;
  return rollback ? t('channels.rollbackName', { name: undone }) : name;
};

export const releaseTitle = (
  release: Pick<WorkspaceRelease, 'number' | 'name' | 'rollback' | 'rollback_of'>
) => `${releaseNumber(release.number)} · ${releaseName(release)}`;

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
  rolled_back_by?: WorkspaceRelease['rolled_back_by'];
  channels: readonly Pick<Release, 'status'>[];
};

/** A release that is being sent again is that first of all. */
const isRolledBack = ({ state, rolled_back_by }: Progress) =>
  rolled_back_by != null && (state === null || state === 'published' || state === 'partial');

export const releaseStatus = ({ state, channels, rolled_back_by }: Progress) =>
  isRolledBack({ state, channels, rolled_back_by })
    ? t('releases.rolledBack')
    : state === null
      ? snapshotStatus(channels[0]?.status ?? 'failed')
      : publicationStatus(state);

export type ReleaseTone = 'info' | 'good' | 'warn' | 'bad';

/** Those that wait for someone, went wrong, are on their way or are done. */
export const STATE_TONES: Partial<Record<NonNullable<WorkspaceRelease['state']>, ReleaseTone>> = {
  waiting_reviews: 'warn',
  waiting_approval: 'warn',
  blocked: 'bad',
  failed: 'bad',
  partial: 'warn',
  scheduled: 'info',
  publishing: 'info',
  published: 'good'
};

export const releaseTone = ({
  state,
  channels,
  rolled_back_by
}: Progress): ReleaseTone | undefined => {
  if (isRolledBack({ state, channels, rolled_back_by })) return 'bad';
  if (state !== null) return STATE_TONES[state];
  return channels[0]?.status === 'ready' || channels[0]?.status === 'cancelled'
    ? undefined
    : (channels[0]?.status ?? 'failed') === 'failed'
      ? 'bad'
      : 'info';
};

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

type Note = { text: string; warn: boolean };

const blockedNote = ({ blocked_products: count }: Pick<WorkspaceRelease, 'blocked_products'>) =>
  count > 0 ? [t('releases.blockedCount', { count })] : [];

/** How many targets a release is for, and what did not go as planned. */
export const releaseDelivery = (
  release: Pick<WorkspaceRelease, 'rolled_back_by' | 'blocked_products'> & {
    channels: readonly {
      publication?: { targets: readonly { status: string }[] } | null | undefined;
    }[];
  }
): Note => {
  const targets = release.channels.flatMap(({ publication }) => publication?.targets ?? []);
  const failed = targets.filter(({ status }) => status === 'failed').length;
  const problems = [
    ...(release.rolled_back_by === null
      ? []
      : [t('releases.rolledBackBy', { release: releaseNumber(release.rolled_back_by.number) })]),
    ...(failed > 0 ? [t('releases.targetsFailed', { count: failed })] : []),
    ...blockedNote(release)
  ];
  const count = targets.length > 0 ? [t('releases.targetCount', { count: targets.length })] : [];
  return { text: [...count, ...problems].join(' · '), warn: problems.length > 0 };
};

/** What to know of a release before it is opened: what holds it up, else what it changes. */
export const releaseNotes = (
  release: Pick<
    WorkspaceRelease,
    'state' | 'blocked_products' | 'changed_products' | 'approval_role' | 'approval_label'
  >
): Note => {
  const role = release.approval_label ?? release.approval_role;
  const problems = [
    ...blockedNote(release),
    ...(release.state === 'waiting_approval' && role !== null
      ? [t('releases.waitsFor', { role })]
      : [])
  ];
  if (problems.length > 0) return { text: problems.join(' · '), warn: true };
  const count = release.changed_products;
  return { text: count === null ? '' : t('releases.changedCount', { count }), warn: false };
};

/** Those with a time first, the soonest one before the others; then the newest. */
export const byTurn = (
  a: Pick<WorkspaceRelease, 'number' | 'options'>,
  b: Pick<WorkspaceRelease, 'number' | 'options'>
) => {
  const at = ({ options }: Pick<WorkspaceRelease, 'options'>) =>
    options?.timing.mode === 'scheduled' ? Date.parse(options.timing.at) : Number.MAX_VALUE;
  return at(a) - at(b) || b.number - a.number;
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
