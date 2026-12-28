import type {
  ReleaseRollback,
  WorkspaceRelease
} from '@hyllahq/api-types/workspaceReleasesContract';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { Pagination } from '../channels/Pagination';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Releases.module.css';
import { rollbackDetailsQuery, usePlaceLabel } from './releaseQueries';
import { releaseNumber } from './releaseText';

/** What a rollback does on each target of each channel, and a page of the records. */
export const RollbackReport = ({
  report,
  offset,
  onOffsetChange
}: {
  report: ReleaseRollback;
  offset: number;
  onOffsetChange: (offset: number) => void;
}) => {
  const placeLabel = usePlaceLabel();
  const places = new Map(
    report.channels.flatMap(({ targets, ...place }) =>
      targets.map(target => [target.id, { target: target.name, place: placeLabel(place) }] as const)
    )
  );
  return (
    <>
      <ul className={styles.list}>
        {report.channels.map(channel => (
          <li key={JSON.stringify([channel.channel, channel.locale])}>
            <strong>{placeLabel(channel)}</strong>
            <ul className={styles.reasons}>
              {channel.targets.map(target => (
                <li key={target.id}>
                  {[
                    target.name,
                    t('channels.rollbackCounts', {
                      restores: format().number(target.restores),
                      removals: format().number(target.unpublishes),
                      blockers: format().number(target.blockers)
                    }),
                    ...(target.keeps.length > 0 ? [t('releases.rollbackKeeps')] : [])
                  ].join(' · ')}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {report.rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.channel')}</TableHead>
              <TableHead>{t('channels.publicationTargets')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map(({ target_id, product_id, operation, blocker }) => {
              const at = places.get(target_id ?? '');
              return (
                <TableRow
                  key={JSON.stringify([target_id, product_id, operation?.entity_id, blocker])}
                >
                  <TableCell>
                    {product_id === null
                      ? t('channels.rollbackAllProducts')
                      : (report.titles[product_id] ?? product_id)}
                    {operation !== null && operation.entity_id !== product_id && (
                      <div className={styles.muted}>{operation.entity_id}</div>
                    )}
                  </TableCell>
                  <TableCell>{at?.place}</TableCell>
                  <TableCell>{at?.target}</TableCell>
                  <TableCell>
                    {blocker !== null &&
                      t('releases.rollbackLeftOut', { reason: t(`channels.rollback_${blocker}`) })}
                    {operation !== null &&
                      (operation.values === null ? (
                        t(`channels.rollback_${operation.operation}`)
                      ) : (
                        <details>
                          <summary>{t(`channels.rollback_${operation.operation}`)}</summary>
                          <pre>{JSON.stringify(operation.values, null, 2)}</pre>
                        </details>
                      ))}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <Pagination offset={offset} total={report.total} onChange={onOffsetChange} />
    </>
  );
};

/** Which release a rollback undoes, why, and what that does. */
export const RollbackDetails = ({ release }: { release: WorkspaceRelease }) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const report = useQuery(rollbackDetailsQuery(workspace, release.id, offset));
  const source = release.rollback_of;
  return (
    <section aria-labelledby="release-rollback" className={styles.panel}>
      <h2 id="release-rollback">{t('releases.rollback')}</h2>
      {source !== null && (
        <>
          <p>{t('channels.rollbackReason')}</p>
          <blockquote className={styles.reason}>{source.reason}</blockquote>
          <Link
            to="/$workspace/releases/$id"
            params={{ workspace, id: source.id }}
            className={styles.link}
          >
            {t('releases.rollbackSource', { release: releaseNumber(source.number) })}
          </Link>
        </>
      )}
      {report.error && <p role="alert">{errorMessage(report.error)}</p>}
      {report.data && (
        <RollbackReport report={report.data} offset={offset} onOffsetChange={setOffset} />
      )}
    </section>
  );
};
