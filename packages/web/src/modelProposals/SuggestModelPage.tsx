import { t } from '../i18n/i18n';
import type { ModelDraft, ModelProposalReport } from '@hyllahq/api-types/modelProposalContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useId, useRef, useState } from 'react';
import { aiStatusQuery } from '../ai/aiQueries';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { ModelReport } from '../modelTransfer/ModelReport';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { DraftEditor } from './DraftEditor';
import { ImportSourceFields } from './ImportSourceFields';
import { includedDraft, type Review } from './proposalDraft';
import styles from './SuggestModelPage.module.css';

type Choice = { file: File; sheet?: string; header_row?: number };

/**
 * Suggests a data model from a sample file. The suggestion is only held here: it is reviewed,
 * previewed and then created as a whole.
 */
export const SuggestModelPage = () => <SuggestModelContent />;

export const SuggestModelContent = ({ setup = false }: { setup?: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const fileId = useId();
  const instructionsId = useId();
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const status = useQuery(aiStatusQuery(workspace));
  const [file, setFile] = useState<File | null>(null);
  const [instructions, setInstructions] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  /** What the preview is of; it is out of date once the review changes */
  const [previewed, setPreviewed] = useState<ModelDraft | null>(null);
  const [created, setCreated] = useState<{ importSource: boolean } | null>(null);

  const changeReview = (next: Review | null) => {
    setReview(next);
    setPreviewed(null);
  };

  const propose = useMutation({
    mutationFn: (choice: Choice) =>
      api.modelProposals.propose({
        workspace,
        ...choice,
        ...(instructions.trim() ? { instructions: instructions.trim() } : {})
      }),
    onMutate: () => {
      changeReview(null);
      setCreated(null);
    },
    onSuccess: ({ draft }) => {
      changeReview({ draft, excluded: new Set() });
      // Once it is shown, so that a keyboard or screen reader goes on from there
      requestAnimationFrame(() => resultHeading.current?.focus());
    }
  });

  const preview = useMutation({
    mutationFn: (draft: ModelDraft) => api.modelProposals.preview({ workspace, draft }),
    onSuccess: (_, draft) => setPreviewed(draft)
  });

  const apply = useMutation({
    mutationFn: ({ draft, report }: { draft: ModelDraft; report: ModelProposalReport }) =>
      api.modelProposals.apply({ workspace, draft, plan_hash: report.plan_hash }),
    onSuccess: async (result, { draft }) => {
      if (!result.applied) {
        preview.mutate(draft);
        return;
      }
      setCreated({ importSource: draft.import_source !== null });
      changeReview(null);
      propose.reset();
      setFile(null);
      // The model is behind most of what the app holds
      await queryClient.invalidateQueries();
    }
  });

  const available = (status.data?.providers ?? []).some(provider => provider.models);
  const proposal = propose.data;
  const included = review && includedDraft(review);
  const report = previewed === null ? undefined : preview.data;
  const busy = propose.isPending || preview.isPending || apply.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (file) propose.mutate({ file });
  };
  const analyseSheet = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!file) return;
    propose.mutate({
      file,
      sheet: String(form.get('sheet')),
      header_row: Number(form.get('header_row'))
    });
  };
  const submitReview = (event: FormEvent) => {
    event.preventDefault();
    if (!included) return;
    apply.reset();
    preview.mutate(included);
  };

  return (
    <div className={styles.page} data-embedded={setup || undefined}>
      {setup ? (
        <p>{t('modelProposals.subtitle')}</p>
      ) : (
        <PageHeader
          eyebrow={t('common.model')}
          title={t('modelProposals.title')}
          subtitle={t('modelProposals.subtitle')}
        />
      )}

      {status.error && <p role="alert">{errorMessage(status.error)}</p>}
      {status.data && !available ? (
        <p>
          {t('modelProposals.noProvider')}{' '}
          <Link to="/$workspace/settings/ai" params={{ workspace }}>
            {t('modelProposals.openAiSettings')}
          </Link>
        </p>
      ) : (
        <form className={styles.card} onSubmit={submit}>
          <div className={styles.field}>
            <label htmlFor={fileId}>{t('modelProposals.sampleFile')}</label>
            <input
              key={created === null ? 'new' : 'created'}
              id={fileId}
              type="file"
              required
              accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={event => {
                setFile(event.target.files?.[0] ?? null);
                propose.reset();
                changeReview(null);
              }}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={instructionsId}>{t('modelProposals.instructions')}</label>
            <textarea
              id={instructionsId}
              className={styles.textarea}
              rows={3}
              maxLength={2000}
              value={instructions}
              onChange={event => setInstructions(event.target.value)}
            />
          </div>
          <p className={styles.muted}>{t('modelProposals.sentToAi')}</p>
          <div>
            <Button type="submit" disabled={busy || !available}>
              {t('modelProposals.suggest')}
            </Button>
          </div>
        </form>
      )}

      <div role="status">
        {propose.isPending && <p>{t('modelProposals.working')}</p>}
        {created && (
          <p>
            {t('modelProposals.created')}{' '}
            <Link to="/$workspace/entity-types" params={{ workspace }}>
              {t('modelProposals.openEntityTypes')}
            </Link>
            {created.importSource && !setup && (
              <>
                {' · '}
                <Link to="/$workspace/import" params={{ workspace }}>
                  {t('modelProposals.importRecords')}
                </Link>
              </>
            )}
          </p>
        )}
      </div>
      {propose.error && (
        <p className={styles.error} role="alert">
          {errorMessage(propose.error)}
        </p>
      )}

      {proposal && proposal.sheets !== null && proposal.sheet !== null && (
        <form
          key={`${proposal.sheet}:${proposal.header_row}`}
          className={styles.card}
          onSubmit={analyseSheet}
        >
          <div className={styles.fields}>
            <Field>
              <FieldLabel>{t('transfers.excelSheet')}</FieldLabel>
              <select name="sheet" className={styles.select} defaultValue={proposal.sheet}>
                {proposal.sheets.map(sheet => (
                  <option key={sheet} value={sheet}>
                    {sheet}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('transfers.headerRow')}</FieldLabel>
              <Input
                name="header_row"
                type="number"
                required
                min={1}
                max={1000}
                defaultValue={proposal.header_row ?? 1}
              />
            </Field>
          </div>
          <div>
            <Button type="submit" variant="outline" tone="neutral" disabled={busy}>
              {t('modelProposals.suggestAgain')}
            </Button>
          </div>
        </form>
      )}

      {proposal && review && included && (
        <form className={styles.review} onSubmit={submitReview}>
          <h2 ref={resultHeading} tabIndex={-1} className={styles.heading}>
            {t('modelProposals.reviewTitle')}
          </h2>
          <p className={styles.muted}>
            {t('modelProposals.basedOn', {
              rows: proposal.row_count,
              columns: review.draft.columns.length,
              model: proposal.model
            })}
          </p>
          {proposal.notes.length > 0 && (
            <ul className={styles.list}>
              {proposal.notes.map(note => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          <DraftEditor review={review} included={included} onChange={changeReview} />
          <ImportSourceFields
            draft={review.draft}
            fileName={file?.name ?? ''}
            onChange={import_source =>
              changeReview({ ...review, draft: { ...review.draft, import_source } })
            }
          />
          <div>
            <Button type="submit" variant="outline" disabled={busy}>
              {t('modelProposals.previewChanges')}
            </Button>
          </div>
          {(preview.error ?? apply.error) && (
            <p className={styles.error} role="alert">
              {errorMessage(preview.error ?? apply.error)}
            </p>
          )}
        </form>
      )}

      {previewed && report && (
        <section className={styles.section} aria-label={t('common.preview')}>
          <h2>{t('common.preview')}</h2>
          {apply.data && !apply.data.applied && (
            <p className={styles.error} role="alert">
              {t('modelProposals.notApplied')}
            </p>
          )}
          <ModelReport report={report} problemsTitle={t('modelProposals.problems')} />
          {report.changes.length === 0 && report.problems.length === 0 && (
            <p className={styles.muted}>{t('modelProposals.nothingToAdd')}</p>
          )}
          {report.unmapped_columns.length > 0 && (
            <div>
              <h3>{t('modelProposals.unmappedTitle')}</h3>
              <ul className={styles.list}>
                {report.unmapped_columns.map(({ column, reason }) => (
                  <li key={column}>
                    {column}: {t(`modelProposals.unmapped_${reason}`)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <Button
              disabled={busy || report.problems.length > 0 || report.changes.length === 0}
              onClick={() => apply.mutate({ draft: previewed, report })}
            >
              {t('modelProposals.createModel')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
};
