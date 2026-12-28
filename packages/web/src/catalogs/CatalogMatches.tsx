import type { CatalogCriterion, CatalogExceptionInput } from '@hyllahq/api-types/catalogsContract';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../categories/CategoryDialog.module.css';
import { MatchedRecords } from '../categories/RuleMatches';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { catalogPreviewQuery } from './catalogQueries';

const Words = ({ criterion }: { criterion: CatalogCriterion }) => (
  <p className={styles.muted}>
    {t('categories.matchesOn', {
      criteria: criteriaWords(criterion, useCriteriaNames(criterion)).join(' · ')
    })}
  </p>
);

/** What the conditions of a catalog match now, and how many products join and leave on save. */
export const CatalogMatches = ({
  catalog,
  criteria,
  exceptions,
  keptOut
}: {
  catalog: string | undefined;
  criteria: CatalogCriterion[];
  /** What saving would change of them */
  exceptions: CatalogExceptionInput[];
  /** All products that are never in the catalog, also those saved before */
  keptOut: ReadonlySet<string>;
}) => {
  const preview = useQuery(catalogPreviewQuery(useWorkspaceId(), catalog, criteria, exceptions));
  if (preview.error) return <p role="alert">{errorMessage(preview.error)}</p>;
  if (!preview.data) return <p className={styles.muted}>{t('common.loading')}</p>;
  const { total, joins, leaves, status_counts: counts, sample } = preview.data;
  return (
    <>
      <div role="status">
        <div className={styles.count}>
          <span className={styles.number}>{format().number(total)}</span>
          <span>{t('categories.matchesNow', { count: total })}</span>
        </div>
        <p>
          {[
            t('catalogs.joinOnSave', { count: joins }),
            t('catalogs.leaveOnSave', { count: leaves })
          ].join(' · ')}
        </p>
      </div>
      <MatchedRecords counts={counts} total={total} sample={sample} keptOut={keptOut}>
        {criteria.map(criterion => (
          <Words key={criterion.entity_type_id} criterion={criterion} />
        ))}
      </MatchedRecords>
      <div className={styles.notes}>
        <p className={styles.muted}>{t('categories.membershipUpdates')}</p>
      </div>
    </>
  );
};
