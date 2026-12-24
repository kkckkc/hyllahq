import type { WorkspacePublication } from '@hyllahq/api-types/workspacePublicationsContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { publicationsKey } from '../workspacePublications/publicationQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Recurring.module.css';
import { RecurringDialog } from './RecurringDialog';
import { RecurringItem } from './RecurringItem';
import { recurringQuery } from './recurringQueries';

/** When new versions of a publication are made by themselves. */
export const PublicationSchedule = ({ publication }: { publication: WorkspacePublication }) => {
  const [adding, setAdding] = useState(false);
  const { id, name, selections } = publication;
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const definitions = useQuery(recurringQuery(workspace, { publication_id: id }));
  const made = definitions.data?.[0]?.latest_run?.version ?? null;
  // A run makes a version without anything done here, so the versions shown are not up to date
  useEffect(() => {
    if (made !== null) {
      void client.invalidateQueries({ queryKey: publicationsKey(workspace) });
    }
  }, [client, workspace, made]);
  if (definitions.error) return <p role="alert">{errorMessage(definitions.error)}</p>;
  if (!definitions.data) return null;
  const [definition] = definitions.data;
  return (
    <div>
      <h4>{t('recurring.schedule')}</h4>
      {definition ? (
        <RecurringItem definition={definition} name={t('recurring.schedule')} />
      ) : (
        <div className={styles.header}>
          <p className={styles.muted}>{t('recurring.notScheduled')}</p>
          <Button
            size="sm"
            variant="outline"
            disabled={selections.length === 0}
            onClick={() => setAdding(true)}
          >
            {t('recurring.addSchedule')}
          </Button>
        </div>
      )}
      {adding && (
        <RecurringDialog
          name={name}
          subject={{ kind: 'publication', publication_id: id }}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
};
