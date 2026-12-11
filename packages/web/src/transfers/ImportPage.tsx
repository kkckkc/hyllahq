import { importSourceValueSource, type UploadedFile } from '@hyllahq/api-types/transfersContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { importSourcesKey, importSourcesQuery } from './importSourceQueries';
import { MappingTable, useMappableAttributes } from './MappingTable';
import {
  type ColumnDraft,
  draftsFromSource,
  guessColumn,
  guessSourceCode,
  guessSystem,
  mappingProblem,
  sameMapping,
  sourceProblem,
  toColumnMappings
} from './transferDraft';
import { transfersKey } from './transferQueries';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const STEPS = ['Upload', 'Map columns', 'Start'] as const;

const Steps = ({ current }: { current: number }) => (
  <ol className={styles.steps} aria-label="Steps">
    {STEPS.map((label, index) => (
      <li
        key={label}
        className={styles.step}
        data-state={index < current ? 'done' : index === current ? 'current' : 'next'}
        aria-current={index === current ? 'step' : undefined}
      >
        <span className={styles.stepMark} aria-hidden="true">
          {index < current ? '✓' : index + 1}
        </span>
        {label}
      </li>
    ))}
  </ol>
);

/**
 * Upload a CSV file, map its columns to attributes, or take the mapping of a saved source, and
 * start the import as a job.
 */
export const ImportPage = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const inputId = useId();
  const sourceFieldId = useId();
  const { mappable, error: attributesError } = useMappableAttributes();
  const sources = useQuery(importSourcesQuery(workspace));
  const canSaveSource = useCan('schema.edit');
  const [chosen, setChosen] = useState<File | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [drafts, setDrafts] = useState<ColumnDraft[]>([]);
  const [match, setMatch] = useState({ column: '', system: '' });
  const [missing, setMissing] = useState<string[]>([]);
  const [saveSource, setSaveSource] = useState(false);
  const [newSource, setNewSource] = useState({ name: '', code: '' });
  const [reapply, setReapply] = useState(false);
  const [step, setStep] = useState(0);

  const source = sources.data?.find(candidate => candidate.id === sourceId) ?? null;
  const edited = source !== null && !sameMapping(source, match, drafts);

  const upload = useMutation({
    mutationFn: (selected: File) => api.transfers.files.upload({ workspace, file: selected }),
    onSuccess: uploaded => {
      setFile(uploaded);
      if (source) {
        const fromSource = draftsFromSource(uploaded.columns, source);
        setDrafts(fromSource.drafts);
        setMatch(fromSource.match);
        setMissing(fromSource.missing);
      } else {
        const first = uploaded.columns[0] ?? '';
        setMatch({ column: first, system: guessSystem(first) });
        setDrafts(
          uploaded.columns.map(column =>
            column === first
              ? { column, attribute_id: null, locale: '*', channel: '*' }
              : guessColumn(column, mappable)
          )
        );
        setMissing([]);
      }
      setSaveSource(false);
      setStep(1);
    }
  });

  const start = useMutation({
    mutationFn: async (uploaded: UploadedFile) => {
      const columns = toColumnMappings(drafts);
      let savedId = source && !edited ? source.id : null;
      if (saveSource && source) {
        await api.importSources.update({
          workspace,
          id: source.id,
          name: source.name,
          match,
          columns,
          create: source.create
        });
        savedId = source.id;
      } else if (saveSource) {
        savedId = (
          await api.importSources.create({
            workspace,
            code: newSource.code,
            name: newSource.name.trim(),
            match,
            columns,
            create: null
          })
        ).id;
      }
      if (savedId !== null) {
        return api.transfers.imports.start({
          workspace,
          file_id: uploaded.id,
          source_id: savedId,
          reapply
        });
      }
      // A one-off mapping, written as the chosen source if any
      return api.transfers.imports.start({
        workspace,
        file_id: uploaded.id,
        match,
        columns,
        reapply,
        ...(source ? { source: importSourceValueSource(source.code), clear_empty: true } : {})
      });
    },
    onSuccess: run => {
      queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
      queryClient.invalidateQueries({ queryKey: importSourcesKey(workspace) });
      navigate({
        to: '/$workspace/jobs',
        params: { workspace },
        search: { run: run.id }
      });
    }
  });

  const change = (index: number, next: ColumnDraft) =>
    setDrafts(drafts.map((draft, at) => (at === index ? next : draft)));
  const problem = file
    ? missing.length > 0
      ? `The file has no column ${missing.join(', ')}, which the source maps`
      : (mappingProblem(drafts, match) ?? (saveSource && !source ? sourceProblem(newSource) : null))
    : null;
  const mappedCount = drafts.filter(draft => draft.attribute_id !== null).length;
  const samplesOf = (index: number) =>
    (file?.sample_rows ?? []).map(row => row[index] ?? '').filter(cell => cell.trim() !== '');
  const failure = upload.error ?? start.error ?? attributesError ?? sources.error;
  const creates = source !== null && source.create !== null && (!edited || saveSource);
  const clears = source !== null;

  const submitUpload = (event: FormEvent) => {
    event.preventDefault();
    if (chosen) upload.mutate(chosen);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Data in & out"
        title="Import CSV"
        subtitle="Sets attribute values on records matched by an identifier. Rows unchanged since the last import are skipped, and values set by hand are kept."
      />
      <Steps current={step} />

      {step === 0 && (
        <form className={styles.card} onSubmit={submitUpload}>
          {(sources.data?.length ?? 0) > 0 && (
            <div className={styles.fileField}>
              <label htmlFor={sourceFieldId}>Source</label>
              <select
                id={sourceFieldId}
                className={styles.select}
                value={sourceId}
                onChange={event => setSourceId(event.target.value)}
              >
                <option value="">One-off mapping</option>
                {sources.data?.map(candidate => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name} ({candidate.code})
                  </option>
                ))}
              </select>
              <p className={styles.muted}>
                A saved source maps the columns for you and imports only what changed since its last
                import.{' '}
                <Link to="/$workspace/import-sources" params={{ workspace }}>
                  Manage sources
                </Link>
              </p>
            </div>
          )}
          <div className={styles.fileField}>
            <label htmlFor={inputId}>
              CSV file, UTF-8, separated by commas, semicolons or tabs
            </label>
            <input
              id={inputId}
              type="file"
              required
              accept=".csv,.tsv,.txt,text/csv"
              onChange={event => setChosen(event.target.files?.[0] ?? null)}
            />
          </div>
          <div>
            <Button type="submit" disabled={chosen === null || upload.isPending}>
              {upload.isPending ? 'Uploading…' : 'Upload'}
            </Button>
          </div>
        </form>
      )}

      {step === 1 && file && (
        <>
          <p className={styles.muted}>
            {file.name} · {file.row_count.toLocaleString('en')} rows · {file.columns.length} columns
            {source && ` · source ${source.name}`} ·{' '}
            <button type="button" className={styles.textButton} onClick={() => setStep(0)}>
              Replace file
            </button>
          </p>
          <div className={styles.card}>
            <div className={styles.inline}>
              <Field>
                <FieldLabel>Match records on column</FieldLabel>
                <select
                  className={styles.select}
                  value={match.column}
                  onChange={event =>
                    setMatch({
                      column: event.target.value,
                      system: guessSystem(event.target.value) || match.system
                    })
                  }
                >
                  {file.columns.map(column => (
                    <option key={column} value={column}>
                      {column}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel>Identifier system</FieldLabel>
                <Input
                  value={match.system}
                  placeholder="erp"
                  onChange={event => setMatch({ ...match, system: event.target.value })}
                />
              </Field>
            </div>
            <p className={styles.muted}>
              {creates
                ? 'Rows whose identifier no record has create a new record.'
                : 'Rows whose identifier no record has are reported as errors; no records are created.'}
            </p>
          </div>
          <MappingTable
            drafts={drafts}
            matchColumn={match.column}
            samplesOf={samplesOf}
            onChange={change}
          />
          {canSaveSource && (!source || edited) && (
            <div className={styles.card}>
              <Checkbox checked={saveSource} onCheckedChange={checked => setSaveSource(checked)}>
                {source
                  ? `Save these changes to the source ${source.name}`
                  : 'Save this mapping as a source for later imports'}
              </Checkbox>
              {saveSource && !source && (
                <div className={styles.inline}>
                  <Field>
                    <FieldLabel>Name</FieldLabel>
                    <Input
                      value={newSource.name}
                      placeholder="ERP"
                      onChange={event =>
                        setNewSource({
                          name: event.target.value,
                          code:
                            newSource.code === guessSourceCode(newSource.name)
                              ? guessSourceCode(event.target.value)
                              : newSource.code
                        })
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel>Code</FieldLabel>
                    <Input
                      value={newSource.code}
                      placeholder="erp"
                      onChange={event => setNewSource({ ...newSource, code: event.target.value })}
                    />
                  </Field>
                </div>
              )}
              {source && !saveSource && (
                <p className={styles.muted}>
                  The changes are used for this import only, without creating records.
                </p>
              )}
            </div>
          )}
        </>
      )}

      {step === 2 && file && (
        <div className={styles.card}>
          <h2 className={styles.sectionTitle}>Ready to import</h2>
          <p>
            {file.row_count.toLocaleString('en')} rows of {file.name}, {mappedCount} column
            {mappedCount === 1 ? '' : 's'} mapped, records matched on {match.column} as{' '}
            <span className={styles.mono}>{match.system}</span> identifiers.
          </p>
          {clears && (
            <p className={styles.muted}>
              An empty cell removes the value the source set before; values set by hand stay.
            </p>
          )}
          <Checkbox checked={reapply} onCheckedChange={checked => setReapply(checked)}>
            Apply every row, also those unchanged since the last import
          </Checkbox>
          <p className={styles.muted}>
            It runs as a job that you can follow, stop and resume in Jobs. Each row becomes one
            version in the history of its record.
          </p>
        </div>
      )}

      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {step === 1 && problem && <p className={styles.muted}>{problem}</p>}

      {step > 0 && (
        <div className={styles.footer}>
          <Button
            variant="ghost"
            tone="neutral"
            onClick={() =>
              navigate({
                to: '/$workspace/jobs',
                params: { workspace },
                search: {}
              })
            }
          >
            Cancel import
          </Button>
          <span className={styles.spacer} />
          <Button variant="ghost" tone="neutral" onClick={() => setStep(step - 1)}>
            Back
          </Button>
          {step === 1 ? (
            <Button disabled={problem !== null} onClick={() => setStep(2)}>
              Continue
            </Button>
          ) : (
            <Button disabled={start.isPending || !file} onClick={() => file && start.mutate(file)}>
              Start import
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
