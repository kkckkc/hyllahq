import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { StatusDot } from '../lib/StatusDot';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Releases.module.css';

/** The policy is only asked when a release is confirmed. */
const isUndecided = ({ state }: WorkspaceRelease) =>
  state !== null && ['checking', 'checked', 'confirming', 'waiting_reviews'].includes(state);

/** Who has to sign a release off, and whether someone has. */
export const ReleaseSignOff = ({ release }: { release: WorkspaceRelease }) => {
  const workspace = useWorkspaceId();
  const canSetPolicy = useCan('members.manage');
  const { approval_role, approval_label, approved_by, approved_name, approved_at } = release;
  const role = approval_label ?? approval_role;
  return (
    <section aria-labelledby="release-sign-off" className={styles.panel}>
      <div className={styles.panelHead}>
        <h2 id="release-sign-off">{t('releases.approval')}</h2>
        {canSetPolicy && (
          <Link
            to="/$workspace/settings/release-policy"
            params={{ workspace }}
            className={styles.headLink}
          >
            {t('releases.policy')}
          </Link>
        )}
      </div>
      <p className={styles.muted}>
        {role !== null
          ? t('releases.signOff', { role })
          : t(isUndecided(release) ? 'releases.signOffLater' : 'releases.noSignOff')}
      </p>
      {role !== null && (
        <p className={styles.signature}>
          <StatusDot tone={approved_by === null ? 'warn' : 'good'} />
          <span>{approved_by === null ? role : (approved_name ?? approved_by)}</span>
          <span className={styles.hint}>
            {approved_by === null || approved_at === null
              ? t('releases.signOffWaits')
              : t('releases.signedOffAt', { date: format().dateTime(approved_at) })}
          </span>
        </p>
      )}
    </section>
  );
};
