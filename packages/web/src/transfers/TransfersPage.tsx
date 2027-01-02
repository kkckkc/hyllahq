import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { TransferRuns } from './TransferRuns';
import type { TransfersSearch } from './transferQueries';

/** Everything that runs in the background for the workspace: imports, exports and bulk actions. */
export const TransfersPage = ({
  search,
  onSearchChange
}: {
  search: TransfersSearch;
  onSearchChange: (search: TransfersSearch) => void;
}) => (
  <TransferRuns
    header={
      <PageHeader
        eyebrow={t('navigation.manage')}
        title={t('jobs.backgroundJobs')}
        subtitle={t('transfers.importsExportsAndBulkActions')}
      />
    }
    search={search}
    onSearchChange={onSearchChange}
  />
);
