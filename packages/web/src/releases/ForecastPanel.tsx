import type { ReleaseSelectionInput } from '@hyllahq/api-types/releasesContract';
import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import { Button } from '@hyllahq/components/Button';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { Pagination } from '../channels/Pagination';
import { publicationError } from '../channels/releaseText';
import { format, t } from '../i18n/i18n';
import { IssueList } from './IssueList';
import styles from './Releases.module.css';
import { usePlaceLabel, useReleaseForecast } from './releaseQueries';

/** What a release would hold if it was made now, and what would be held back. */
export const ForecastPanel = ({
  selection,
  options,
  onExclusionsChange
}: {
  /** Null while the criteria are not finished */
  selection: (ReleaseSelectionInput & { entity_type_id: string }) | null;
  options: PublicationOptions;
  onExclusionsChange: (exclusions: string[]) => void;
}) => {
  const placeLabel = usePlaceLabel();
  const asked = JSON.stringify([selection, options.targets, options.exclusions, options.action]);
  const [page, setPage] = useState({ asked, offset: 0 });
  const offset = page.asked === asked ? page.offset : 0;
  const { data, error } = useReleaseForecast(selection, options, offset);
  // Once excluded a product is no longer among the blockers, which had its title
  const [titles, setTitles] = useState<Record<string, string>>({});
  const { exclusions } = options;
  const exclude = (product: string, title: string, excluded: boolean) => {
    setTitles(known => ({ ...known, [product]: title }));
    onExclusionsChange(
      excluded ? [...exclusions, product] : exclusions.filter(id => id !== product)
    );
  };
  const shown = options.targets.length > 0 ? data : undefined;
  return (
    <section aria-labelledby="release-preview" className={[styles.panel, styles.preview].join(' ')}>
      <h2 id="release-preview">{t('releases.preview')}</h2>
      {options.targets.length === 0 && <p className={styles.muted}>{t('releases.previewWaits')}</p>}
      {error && <p role="alert">{errorMessage(error)}</p>}
      {shown && (
        <>
          <div role="status">
            <dl className={styles.figures}>
              <div>
                <dt>
                  {t(options.action === 'send' ? 'releases.willSend' : 'releases.willRemove')}
                </dt>
                <dd>{format().number(shown.products)}</dd>
              </div>
              <div>
                <dt>{t('releases.blocked')}</dt>
                <dd>{format().number(shown.blocked)}</dd>
              </div>
            </dl>
          </div>
          <p>
            {shown.approval
              ? t('releases.signOff', { role: shown.approval.label })
              : t('releases.noSignOff')}
          </p>
          <h3>{t('releases.places')}</h3>
          <ul className={styles.list}>
            {shown.places.map(place => (
              <li key={`${place.channel} ${place.locale}`}>
                <strong>{placeLabel(place)}</strong>
                <div className={styles.muted}>
                  {place.problem !== null
                    ? publicationError(place.problem)
                    : [
                        t('releases.placeMatched', { count: place.matched ?? 0 }),
                        ...(place.blocked > 0
                          ? [t('releases.placeBlocked', { count: place.blocked })]
                          : []),
                        ...(place.outside > 0
                          ? [t('releases.placeOutside', { count: place.outside })]
                          : [])
                      ].join(' · ')}
                </div>
              </li>
            ))}
          </ul>
          <h3>{t('releases.blockers')}</h3>
          {shown.total === 0 && <p className={styles.muted}>{t('releases.noBlockers')}</p>}
          {selection !== null && (
            <IssueList
              // Until it is counted again, what was just excluded is still among them
              issues={shown.issues.filter(issue => !exclusions.includes(issue.product_id))}
              titles={shown.titles}
              entityTypeId={selection.entity_type_id}
              exclusions={exclusions}
              onExclude={exclude}
            />
          )}
          <Pagination
            offset={offset}
            total={shown.total}
            onChange={next => setPage({ asked, offset: next })}
          />
          <p className={styles.muted}>{t('releases.previewText')}</p>
        </>
      )}
      {exclusions.length > 0 && (
        <>
          <h3>{t('releases.excludedProducts')}</h3>
          <ul className={styles.list}>
            {exclusions.map(product => {
              const title = titles[product] ?? product;
              return (
                <li key={product} className={styles.product}>
                  <span>{title}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('releases.includeNamed', { product: title })}
                    onClick={() => exclude(product, title, false)}
                  >
                    {t('releases.include')}
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};
