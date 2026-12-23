import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { importSourcesQuery } from './importSourceQueries';
import { PolicySplit } from './PolicySplit';
import { transfersKey } from './transferQueries';
import styles from './TransfersPage.module.css';

/** Imports a BMEcat 2005 catalog with the mapping of a saved import source. */
export const BmecatImportCard = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sourceFieldId = useId();
  const fileFieldId = useId();
  const sources = useQuery(importSourcesQuery(workspace));
  const [sourceId, setSourceId] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const start = useMutation({
    mutationFn: (input: { source: string; file: File }) =>
      api.transfers.imports.bmecat({ workspace, source_id: input.source, file: input.file }),
    onSuccess: result => {
      queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
      // Features without an attribute are reported where the run is followed
      navigate({
        to: '/$workspace/jobs',
        params: { workspace },
        search: { run: result.run.id }
      });
    }
  });

  const source = sources.data?.find(candidate => candidate.id === sourceId);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (file && sourceId !== '') start.mutate({ source: sourceId, file });
  };

  return (
    <form className={styles.card} onSubmit={submit}>
      <h2>{t('transfers.importBmecat')}</h2>
      <p className={styles.muted}>
        {t('transfers.bmecatHelp')}{' '}
        <Link to="/$workspace/import-sources" params={{ workspace }}>
          {t('transfers.manageSources')}
        </Link>
      </p>
      <div className={styles.fileField}>
        <label htmlFor={sourceFieldId}>{t('common.source')}</label>
        <select
          id={sourceFieldId}
          className={styles.select}
          required
          value={sourceId}
          onChange={event => setSourceId(event.target.value)}
        >
          <option value="">{t('transfers.chooseSource')}</option>
          {sources.data?.map(candidate => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name} ({candidate.code})
            </option>
          ))}
        </select>
      </div>
      <div className={styles.fileField}>
        <label htmlFor={fileFieldId}>{t('transfers.bmecatFile')}</label>
        <input
          id={fileFieldId}
          type="file"
          required
          accept=".xml,application/xml,text/xml"
          onChange={event => setFile(event.target.files?.[0] ?? null)}
        />
      </div>
      {source && <PolicySplit columns={source.columns} />}
      {start.error && <p role="alert">{errorMessage(start.error)}</p>}
      <div>
        <Button type="submit" disabled={file === null || sourceId === '' || start.isPending}>
          {start.isPending ? t('transfers.uploading') : t('transfers.importBmecatAction')}
        </Button>
      </div>
    </form>
  );
};
