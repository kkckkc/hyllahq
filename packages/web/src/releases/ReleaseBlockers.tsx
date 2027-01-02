import type {
  ReleaseIssueKind,
  WorkspaceRelease
} from '@hyllahq/api-types/workspaceReleasesContract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { IssueList } from './IssueList';
import styles from './Releases.module.css';
import { PageFooter } from './PageFooter';
import { DETAILS, releaseIssuesQuery } from './releaseQueries';

type Shown = {
  release: WorkspaceRelease & { entity_type_id: string };
  exclusions: readonly string[];
  onExclude?: ((product: string, title: string, excluded: boolean) => void) | undefined;
};

const useIssues = ({ id, revision }: WorkspaceRelease, kind: ReleaseIssueKind) => {
  const [page, setPage] = useState({ revision, offset: 0 });
  // Checked again, the list starts over
  const offset = page.revision === revision ? page.offset : 0;
  const issues = useQuery(releaseIssuesQuery(useWorkspaceId(), id, revision, kind, offset));
  return { issues, offset, setOffset: (next: number) => setPage({ revision, offset: next }) };
};

const IssuePage = ({
  release,
  exclusions,
  onExclude,
  issues: { issues, offset, setOffset }
}: Shown & { issues: ReturnType<typeof useIssues> }) => {
  const names = new Map(
    release.channels.flatMap(({ publication }) =>
      (publication?.targets ?? []).map(target => [target.id, target.name] as const)
    )
  );
  if (!issues.data) return null;
  return (
    <>
      <IssueList
        issues={issues.data.issues}
        titles={issues.data.titles}
        entityTypeId={release.entity_type_id}
        targetName={id => names.get(id)}
        exclusions={exclusions}
        onExclude={onExclude}
      />
      {issues.data.total > DETAILS && (
        <PageFooter
          offset={offset}
          shown={Math.min(DETAILS, issues.data.total - offset)}
          total={issues.data.total}
          size={DETAILS}
          onChange={setOffset}
        />
      )}
    </>
  );
};

/** What the receivers refused or disapproved once the release was sent; nothing when it is fine. */
const Refusals = (shown: Shown) => {
  const refused = useIssues(shown.release, 'refused');
  const { data, error } = refused.issues;
  if (error) return <p role="alert">{errorMessage(error)}</p>;
  if (!data?.total) return null;
  return (
    <section aria-labelledby="release-refusals" className={styles.panel}>
      <h2 id="release-refusals">{t('releases.refusals')}</h2>
      <p className={styles.muted}>{t('releases.refusalsText')}</p>
      <IssuePage {...shown} issues={refused} />
    </section>
  );
};

/**
 * What is held back from any channel of a release, and apart from that what its channels do not
 * offer, and what else there is to know.
 */
export const ReleaseBlockers = (shown: Shown) => {
  const blocking = useIssues(shown.release, 'blocking');
  const outside = useIssues(shown.release, 'outside');
  const other = useIssues(shown.release, 'other');
  const error = blocking.issues.error ?? outside.issues.error ?? other.issues.error;
  const isSent = shown.release.channels.some(({ publication }) =>
    publication?.targets.some(target => target.run_id !== null)
  );
  return (
    <>
      {isSent && <Refusals release={shown.release} exclusions={[]} />}
      <section
        aria-labelledby="release-blockers"
        className={styles.panel}
        data-tone={(blocking.issues.data?.total ?? 0) > 0 ? 'warn' : undefined}
      >
        <div className={styles.panelHead}>
          <h2 id="release-blockers">{t('releases.blockers')}</h2>
          {(blocking.issues.data?.total ?? 0) > 0 && (
            <span className={styles.hint}>{t('releases.blockersText')}</span>
          )}
        </div>
        {error && <p role="alert">{errorMessage(error)}</p>}
        {blocking.issues.data?.total === 0 && (
          <p className={styles.muted}>{t('releases.noBlockers')}</p>
        )}
        <IssuePage {...shown} issues={blocking} />
        {(outside.issues.data?.total ?? 0) > 0 && (
          <details>
            <summary>{t('releases.outsideIssues', { count: outside.issues.data!.total })}</summary>
            <p className={styles.muted}>{t('releases.outsideText')}</p>
            <IssuePage {...shown} onExclude={undefined} issues={outside} />
          </details>
        )}
        {(other.issues.data?.total ?? 0) > 0 && (
          <details>
            <summary>{t('releases.otherIssues', { count: other.issues.data!.total })}</summary>
            <IssuePage {...shown} issues={other} />
          </details>
        )}
      </section>
    </>
  );
};
