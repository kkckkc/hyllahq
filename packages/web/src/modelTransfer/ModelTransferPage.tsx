import { t } from '../i18n/i18n';
import type { ModelDocument, ModelImportReport } from '@hyllahq/api-types/modelTransferContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ModelTransferPage.module.css';
import { CriteriaChange } from './CriteriaChange';
import { ModelReport } from './ModelReport';
import { countChanges, parseModelFile } from './modelTransferFormat';

type Chosen = { id: string; name: string; document: ModelDocument };

const download = (name: string, content: unknown) => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

export const ModelTransferPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const fileId = useId();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  // A new input forgets the file it held, so that the same file can be chosen again
  const [inputKey, setInputKey] = useState(0);

  const preview = useQuery({
    queryKey: ['model-preview', workspace, chosen?.id, remove],
    queryFn: () => api.modelTransfer.preview({ workspace, document: chosen!.document, remove }),
    enabled: chosen !== null,
    // A preview is of the workspace as it is now, and is not worth keeping
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false
  });

  // Names what the criteria of this workspace refer to; without it they show codes
  const current = useQuery({
    queryKey: ['model-current', workspace, chosen?.id],
    queryFn: () => api.modelTransfer.export({ workspace }),
    enabled: preview.data?.changes.some(change => change.criteria) ?? false,
    gcTime: 0,
    refetchOnWindowFocus: false
  }).data;

  const exportModel = useMutation({
    mutationFn: () => api.modelTransfer.export({ workspace }),
    onSuccess: model => download(`${workspace}-model.json`, model)
  });
  const apply = useMutation({
    mutationFn: (report: ModelImportReport) =>
      api.modelTransfer.apply({
        workspace,
        document: chosen!.document,
        remove,
        discard_values: discard,
        plan_hash: report.plan_hash
      }),
    onSuccess: async result => {
      if (result.applied) {
        setImported(chosen!.name);
        setChosen(null);
        setInputKey(key => key + 1);
        // The model is behind most of what the app holds
        await queryClient.invalidateQueries();
      } else await preview.refetch();
    }
  });

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setChosen(null);
    setFileError(null);
    setImported(null);
    setDiscard(false);
    apply.reset();
    if (!file) return;
    try {
      setChosen({
        id: crypto.randomUUID(),
        name: file.name,
        document: parseModelFile(await file.text())
      });
    } catch (error) {
      setFileError(errorMessage(error));
    }
  };

  const report = preview.data;
  const counts = report && countChanges(report.changes, remove);
  const blocked =
    !report ||
    preview.isFetching ||
    apply.isPending ||
    counts?.toApply === 0 ||
    report.problems.length > 0 ||
    (report.value_losses.length > 0 && !discard);

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('common.copyModel')}
        subtitle={t('modelTransfer.moveTheDataModelAnd')}
      />

      <section className={styles.section}>
        <h2>{t('modelTransfer.export')}</h2>
        <p className={styles.muted}>{t('modelTransfer.theModelAndSettingsOf')}</p>
        <Button disabled={exportModel.isPending} onClick={() => exportModel.mutate()}>
          {t('modelTransfer.exportModel')}
        </Button>
        {exportModel.error && (
          <p className={styles.error} role="alert">
            {errorMessage(exportModel.error)}
          </p>
        )}
      </section>

      <section className={styles.section}>
        <h2>{t('common.import')}</h2>
        <div className={styles.field}>
          <label htmlFor={fileId}>{t('modelTransfer.modelFileFromAnotherWorkspace')}</label>
          <input
            key={inputKey}
            id={fileId}
            type="file"
            accept=".json,application/json"
            onChange={choose}
          />
        </div>
        {(fileError ?? preview.error ?? apply.error) && (
          <p className={styles.error} role="alert">
            {fileError ?? errorMessage(preview.error ?? apply.error)}
          </p>
        )}
        {imported && <p role="status">{t('modelTransfer.imported', { imported })}</p>}
        {preview.isFetching && <p role="status">{t('modelTransfer.workingOutWhatWouldChange')}</p>}
      </section>

      {chosen && report && counts && (
        <section className={styles.section} aria-label={t('common.preview')}>
          <h2>{t('common.preview')}</h2>
          <p role="status">
            {t('modelTransfer.addedChanged', { added: counts.added, changed: counts.changed })}{' '}
            {remove
              ? t('modelTransfer.removed', { removed: counts.removed })
              : t('modelTransfer.onlyInThisWorkspace', { removed: counts.removed })}
            .
          </p>
          {apply.data && !apply.data.applied && (
            <p className={styles.error} role="alert">
              {t('modelTransfer.nothingWasImportedAsThe')}
            </p>
          )}
          <ModelReport
            report={report}
            problemsTitle={t('modelTransfer.nothingCanBeImportedUntil')}
            remove={remove}
            renderDetails={({ action, criteria }) =>
              criteria && (
                <CriteriaChange
                  action={action}
                  criteria={criteria}
                  current={current}
                  document={chosen.document}
                />
              )
            }
          />
          {report.changes.length === 0 && (
            <p className={styles.muted}>{t('modelTransfer.thisWorkspaceAlreadyMatchesThe')}</p>
          )}

          <div className={styles.options}>
            {(remove || counts.removed > 0) && (
              <Checkbox checked={remove} onCheckedChange={setRemove}>
                {t('modelTransfer.alsoRemoveWhatIsOnly')}
              </Checkbox>
            )}
            {report.value_losses.length > 0 && (
              <Checkbox checked={discard} onCheckedChange={setDiscard}>
                {t('modelTransfer.discardTheValuesThatCannot')}
              </Checkbox>
            )}
          </div>
          <Button disabled={blocked} onClick={() => apply.mutate(report)}>
            {t('common.import')}
          </Button>
        </section>
      )}
    </div>
  );
};
