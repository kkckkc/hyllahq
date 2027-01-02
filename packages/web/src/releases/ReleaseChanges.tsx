import type { ReleaseChange, WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Releases.module.css';
import { PageFooter } from './PageFooter';
import { DETAILS, releaseChangesQuery, usePlaceLabel } from './releaseQueries';
import { changesIn, changeValue } from './releaseText';

const KIND_TONES = { added: 'good', changed: undefined, removed: 'bad' } as const;
const KINDS = ['added', 'changed', 'removed'] as const;
const SEARCH_DELAY_MS = 300;

/** The text once it has not changed for a moment. */
const useDebounced = (text: string) => {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
};

/** What the targets of a release get that they did not hold before, by product. */
export const ReleaseChanges = ({ release: { id, revision } }: { release: WorkspaceRelease }) => {
  const workspace = useWorkspaceId();
  const placeLabel = usePlaceLabel();
  const attributes = useQuery(attributesQuery(workspace));
  const [text, setText] = useState('');
  const [kind, setKind] = useState<ReleaseChange['kind'] | ''>('');
  const q = useDebounced(text.trim());
  const filter = { kind: kind || undefined, q: q || undefined };
  const isLimited = kind !== '' || q !== '';
  const asked = JSON.stringify([revision, filter]);
  const [page, setPage] = useState({ asked, offset: 0 });
  const offset = page.asked === asked ? page.offset : 0;
  const changes = useQuery(releaseChangesQuery(workspace, id, revision, filter, offset));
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
      <div className={styles.panelHead}>
        <h2 id="release-changes">{t('common.changes')}</h2>
        {changes.data?.recorded && (isLimited || changes.data.total > 0) && (
          <div className={styles.tools}>
            <Input
              type="search"
              aria-label={t('releases.findProduct')}
              placeholder={t('releases.findProduct')}
              maxLength={100}
              value={text}
              onChange={event => setText(event.target.value)}
            />
            <ChoiceSelect
              label={t('releases.kind')}
              value={kind}
              items={[
                { value: '', label: t('releases.allKinds') },
                ...KINDS.map(value => ({ value, label: t(`channels.publicationDiff_${value}`) }))
              ]}
              onChange={value => setKind(KINDS.find(one => one === value) ?? '')}
            />
          </div>
        )}
      </div>
      <p className={styles.hint}>{t('releases.changesText')}</p>
      {changes.error && <p role="alert">{errorMessage(changes.error)}</p>}
      {changes.data && !changes.data.recorded && <p>{t('releases.changesNotRecorded')}</p>}
      {changes.data?.recorded && changes.data.total === 0 && (
        <p>{t(isLimited ? 'releases.noChangeMatches' : 'releases.noChanges')}</p>
      )}
      <ul className={styles.list}>
        {changes.data?.products.map(({ product_id, changes: own }) => (
          <li key={product_id}>
            <details>
              <summary>
                <span className={styles.change}>
                  <span>{changes.data.titles[product_id] ?? product_id}</span>
                  <span className={styles.hint}>
                    {t('releases.changeCount', { count: changesIn(own) })}
                  </span>
                  <span className={styles.kinds}>
                    {[...new Set(own.map(change => change.kind))].map(one => (
                      <Pill key={one} tone={KIND_TONES[one]}>
                        {t(`channels.publicationDiff_${one}`)}
                      </Pill>
                    ))}
                  </span>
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
      {changes.data && changes.data.total > DETAILS && (
        <PageFooter
          offset={offset}
          shown={changes.data.products.length}
          total={changes.data.total}
          size={DETAILS}
          onChange={next => setPage({ asked, offset: next })}
        />
      )}
    </section>
  );
};
