import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { format, t } from '../i18n/i18n';

/** What people call a release by, such as r12. */
export const releaseNumber = (number: number) => `r${number}`;

export const releaseTitle = ({
  number,
  name,
  rollback
}: Pick<WorkspaceRelease, 'number' | 'name'> & { rollback: unknown }) =>
  `${releaseNumber(number)} · ${rollback ? t('channels.rollbackName', { name }) : name}`;

export const publicationStatus = (state: NonNullable<WorkspaceRelease['state']>) =>
  t(`channels.publication_${state}`);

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
  rollback: boolean;
  channels: {
    captured_at: string | null;
    publication?: { state: string; targets: { status: string; run_id: string | null }[] } | null;
  }[];
};

/** Whether some target did not get what was frozen for it, so that it can be sent again. */
export const canRetry = ({ state, rollback, channels }: Sent) =>
  !rollback &&
  (state === 'partial' || state === 'failed') &&
  channels.some(
    ({ captured_at, publication }) =>
      captured_at !== null &&
      publication?.targets.some(
        ({ status }) =>
          status === 'failed' || (publication.state === 'failed' && status === 'pending')
      )
  );

/** Until something is sent; one that waits to be signed off once more can also be left as it is. */
export const canCancel = ({ state, channels }: Sent) =>
  state === 'waiting_approval' ||
  (state !== null &&
    !['published', 'partial', 'cancelled'].includes(state) &&
    !channels.some(({ publication }) =>
      publication?.targets.some(({ run_id }) => run_id !== null)
    ));
