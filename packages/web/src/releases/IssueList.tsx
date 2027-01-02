import type { WorkspaceReleaseIssue } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { issueReason } from './issueReason';
import styles from './Releases.module.css';
import { usePlaceLabel } from './releaseQueries';

/** Products with what is said of each: where, why, and a link to where it can be mended. */
export const IssueList = ({
  issues,
  titles,
  entityTypeId,
  targetName,
  exclusions,
  onExclude
}: {
  issues: readonly WorkspaceReleaseIssue[];
  titles: Record<string, string | null>;
  entityTypeId: string;
  targetName?: (id: string) => string | undefined;
  /** The products that are left out by hand */
  exclusions: readonly string[];
  /** Left out when the products are settled, or cannot be changed by the user */
  onExclude?: ((product: string, title: string, excluded: boolean) => void) | undefined;
}) => {
  const workspace = useWorkspaceId();
  const placeLabel = usePlaceLabel();
  return (
    <ul className={[styles.list, styles.issues].join(' ')}>
      {[...Map.groupBy(issues, issue => issue.product_id)].map(([product, own]) => {
        const title = titles[product] ?? product;
        const excluded = exclusions.includes(product);
        return (
          <li key={product} className={styles.issue}>
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{ workspace, entityTypeId, entityId: product }}
              search={
                own.some(
                  ({ entity_id, reason }) => entity_id === product && reason.kind === 'readiness'
                )
                  ? { tab: 'readiness' }
                  : {}
              }
              className={styles.link}
            >
              {title}
            </Link>
            <ul className={styles.reasons}>
              {own.map(issue => (
                <li key={JSON.stringify(issue)}>
                  {issue.entity_id !== product && (
                    <>
                      <Link
                        to="/$workspace/catalog/$entityTypeId/$entityId"
                        params={{ workspace, entityTypeId, entityId: issue.entity_id }}
                        search={issue.reason.kind === 'readiness' ? { tab: 'readiness' } : {}}
                        className={styles.link}
                      >
                        {titles[issue.entity_id] ?? issue.entity_id}
                      </Link>
                      {' · '}
                    </>
                  )}
                  {[
                    issueReason(issue),
                    placeLabel(issue),
                    ...(issue.target_id === null
                      ? []
                      : [targetName?.(issue.target_id) ?? issue.target_id])
                  ].join(' · ')}
                </li>
              ))}
            </ul>
            {onExclude && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t(excluded ? 'releases.includeNamed' : 'releases.excludeNamed', {
                  product: title
                })}
                onClick={() => onExclude(product, title, !excluded)}
              >
                {t(excluded ? 'releases.include' : 'releases.exclude')}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
};
