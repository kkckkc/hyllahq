import type { ReleaseChange, WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { Pagination } from '../channels/Pagination';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Releases.module.css';
import { releaseChangesQuery, usePlaceLabel } from './releaseQueries';
import { changeValue } from './releaseText';

/** What the targets of a release get that they did not hold before, by product. */
export const ReleaseChanges = ({ release: { id, revision } }: { release: WorkspaceRelease }) => {
  const workspace = useWorkspaceId();
  const placeLabel = usePlaceLabel();
  const attributes = useQuery(attributesQuery(workspace));
  const [page, setPage] = useState({ revision, offset: 0 });
  const offset = page.revision === revision ? page.offset : 0;
  const changes = useQuery(releaseChangesQuery(workspace, id, revision, offset));
  // Fields the channel renames have the name they are sent by
  const fieldLabel = (field: string) =>
    field === 'parent'
      ? t('releases.parentRecord')
      : (attributes.data?.find(attribute => attribute.id === field)?.label ?? field);

  const record = (change: ReleaseChange, product: string) => (
    <div key={change.entity_id}>
      {[
        ...(change.entity_id === product
          ? []
          : [changes.data?.titles[change.entity_id] ?? change.entity_id]),
        t(`channels.publicationDiff_${change.kind}`)
      ].join(' · ')}
      {change.kind === 'changed' && change.fields.length === 0 && (
        <span className={styles.muted}> · {t('releases.onlyForm')}</span>
      )}
      {change.fields.length > 0 && (
        <dl className={styles.fields}>
          {change.fields.map(({ field, before, after }) => (
            <div key={field} style={{ display: 'contents' }}>
              <dt>{fieldLabel(field)}</dt>
              <dd>
                <del>{changeValue(before)}</del> → <ins>{changeValue(after)}</ins>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );

  return (
    <section aria-labelledby="release-changes" className={styles.panel}>
      <h2 id="release-changes">{t('common.changes')}</h2>
      <p className={styles.muted}>{t('releases.changesText')}</p>
      {changes.error && <p role="alert">{errorMessage(changes.error)}</p>}
      {changes.data && !changes.data.recorded && <p>{t('releases.changesNotRecorded')}</p>}
      {changes.data?.recorded && changes.data.total === 0 && <p>{t('releases.noChanges')}</p>}
      <ul className={styles.list}>
        {changes.data?.products.map(({ product_id, changes: own }) => (
          <li key={product_id}>
            <details>
              <summary>
                {changes.data.titles[product_id] ?? product_id}
                <span className={styles.muted}>
                  {' · '}
                  {[...new Set(own.map(change => change.kind))]
                    .map(kind => t(`channels.publicationDiff_${kind}`))
                    .join(', ')}
                </span>
              </summary>
              {[...Map.groupBy(own, change => change.target_id)].map(([target, records]) => (
                <section key={target}>
                  <strong>
                    {records[0]!.target} · {placeLabel(records[0]!)}
                  </strong>
                  {records.map(change => record(change, product_id))}
                </section>
              ))}
            </details>
          </li>
        ))}
      </ul>
      <Pagination
        offset={offset}
        total={changes.data?.total ?? 0}
        onChange={next => setPage({ revision, offset: next })}
      />
    </section>
  );
};
