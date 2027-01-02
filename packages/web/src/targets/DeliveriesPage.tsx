import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { format, t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  countGroups,
  type DeliveriesFilter,
  filterTargets,
  GLOBAL,
  NO_FILTER,
  type TargetGroup
} from './deliveriesFilter';
import styles from './Targets.module.css';
import { TargetsTable } from './TargetsTable';
import { useChannelTargets } from './targetQueries';

const GROUP_LABELS: Record<TargetGroup, () => string> = {
  all: () => t('channels.publicationTargets'),
  attention: () => t('targets.needAttention'),
  releases: () => t('targets.releases'),
  paused: () => t('recurring.paused')
};

/** The targets of every channel. They are made and changed where they belong: in their channel. */
export const DeliveriesPage = () => {
  const { channels, error, loaded } = useChannelTargets({ polled: true });
  const catalogs = useQuery(catalogsQuery(useWorkspaceId()));
  const [filter, setFilter] = useState(NO_FILTER);
  const change = (next: Partial<DeliveriesFilter>) => setFilter({ ...filter, ...next });
  const targets = channels.flatMap(({ channel, targets: own }) =>
    own.map(target => ({ channel, target }))
  );
  const shown = filterTargets(targets, filter);
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.publishing')}
        title={t('targets.title')}
        subtitle={t('targets.subtitle')}
      />
      {error && <p role="alert">{errorMessage(error)}</p>}
      {loaded && targets.length === 0 && <p className={styles.muted}>{t('targets.none')}</p>}
      {targets.length > 0 && (
        <>
          <div className={styles.groups}>
            {countGroups(targets).map(({ group, count }) => (
              <button
                key={group}
                type="button"
                className={styles.groupTile}
                aria-pressed={filter.group === group}
                data-tone={count > 0 ? group : undefined}
                onClick={() => change({ group })}
              >
                <span>{GROUP_LABELS[group]()}</span>
                <strong>{format().number(count)}</strong>
              </button>
            ))}
          </div>
          <div className={styles.filters}>
            <Input
              type="search"
              aria-label={t('targets.search')}
              placeholder={t('targets.search')}
              value={filter.text}
              onChange={event => change({ text: event.target.value })}
            />
            <ChoiceSelect
              label={t('common.catalog')}
              value={filter.catalog}
              items={[
                { value: '', label: t('targets.allCatalogs') },
                { value: GLOBAL, label: t('catalog.globalCatalog') },
                ...(catalogs.data ?? []).map(({ code, label }) => ({ value: code, label }))
              ]}
              onChange={catalog => change({ catalog })}
            />
            <ChoiceSelect
              label={t('targets.updates')}
              value={filter.updates}
              items={[
                { value: '', label: t('targets.allUpdates') },
                ...(['automatic', 'manual', 'releases'] as const).map(value => ({
                  value,
                  label: t(`targets.${value}`)
                }))
              ]}
              onChange={updates => change({ updates: updates as DeliveriesFilter['updates'] })}
            />
            <span role="status" className={styles.muted}>
              {t('targets.shown', { shown: shown.length, count: targets.length })}
            </span>
          </div>
          {shown.length === 0 ? (
            <p className={styles.muted}>
              {t('targets.noMatch')}{' '}
              <Button variant="ghost" size="sm" onClick={() => setFilter(NO_FILTER)}>
                {t('targets.clearFilters')}
              </Button>
            </p>
          ) : (
            <TargetsTable targets={shown} withChannel />
          )}
        </>
      )}
    </div>
  );
};
