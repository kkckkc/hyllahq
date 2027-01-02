import { t } from '../i18n/i18n';
import type { ModelProposalReport } from '@hyllahq/api-types/modelProposalContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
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
  const [created, setCreated] = useState<{ importSource: boolean } | null>(null);

  const propose = useMutation({
    mutationFn: (choice: Choice) =>
      api.modelProposals.propose({
        workspace,
        ...choice,
        ...(instructions.trim() ? { instructions: instructions.trim() } : {})
      }),
    onMutate: () => {
      setReview(null);
      setCreated(null);
    },
    onSuccess: ({ draft }) => {
      setReview({ draft, excluded: new Set() });
      // Once it is shown, so that a keyboard or screen reader goes on from there
      requestAnimationFrame(() => resultHeading.current?.focus());
    }
  });

  const preview = useMutation({
    mutationFn: (reviewed: Review) =>
      api.modelProposals.preview({ workspace, draft: includedDraft(reviewed) })
  });

  const apply = useMutation({
    mutationFn: ({ reviewed, report }: { reviewed: Review; report: ModelProposalReport }) =>
      api.modelProposals.apply({
        workspace,
        draft: includedDraft(reviewed),
        plan_hash: report.plan_hash
      }),
    onSuccess: async (result, { reviewed }) => {
      if (!result.applied) {
        preview.mutate(reviewed);
        return;
      }
      setCreated({ importSource: reviewed.draft.import_source !== null });
      setReview(null);
      propose.reset();
      setFile(null);
      // The model is behind most of what the app holds
      await queryClient.invalidateQueries();
    }
  });

  const available = (status.data?.providers ?? []).some(provider => provider.models);
  const proposal = propose.data;
  const included = review && includedDraft(review);
  // Every change makes a new review, so a preview of any other one is out of date, also when its
  // response arrives after the change
  const previewIsCurrent = review !== null && preview.variables === review;
  const report = previewIsCurrent ? preview.data : undefined;
  const previewError = previewIsCurrent ? preview.error : null;
  const busy = propose.isPending || (previewIsCurrent && preview.isPending) || apply.isPending;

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
    if (!review) return;
    apply.reset();
    preview.mutate(review);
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
              disabled={apply.isPending}
              accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={event => {
                setFile(event.target.files?.[0] ?? null);
                propose.reset();
                setReview(null);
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
                <Link
                  to="/$workspace/import-export"
                  params={{ workspace }}
                  search={{ tab: 'import' }}
                >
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
              <Select
                name="sheet"
                defaultValue={proposal.sheet}
                items={proposal.sheets.map(sheet => ({ value: sheet, label: sheet }))}
              >
                <SelectTrigger aria-label={t('transfers.excelSheet')} />
                <SelectContent>
                  {proposal.sheets.map(sheet => (
                    <SelectItem key={sheet} value={sheet}>
                      {sheet}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
        // What is being created cannot be changed any more
        <form className={styles.review} inert={apply.isPending} onSubmit={submitReview}>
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
          <DraftEditor review={review} included={included} onChange={setReview} />
          <ImportSourceFields
            draft={review.draft}
            fileName={file?.name ?? ''}
            onChange={import_source =>
              setReview({ ...review, draft: { ...review.draft, import_source } })
            }
          />
          <div>
            <Button type="submit" variant="outline" disabled={busy}>
              {t('modelProposals.previewChanges')}
            </Button>
          </div>
          {(previewError ?? apply.error) && (
            <p className={styles.error} role="alert">
              {errorMessage(previewError ?? apply.error)}
            </p>
          )}
        </form>
      )}

      {review && report && (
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
              onClick={() => apply.mutate({ reviewed: review, report })}
            >
              {t('modelProposals.createModel')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
};
