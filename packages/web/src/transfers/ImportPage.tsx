import type { UploadedFile } from '@hyllahq/api-types/transfersContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useId, useState } from 'react';
import { attributesQuery, errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import {
  type ColumnDraft,
  guessColumn,
  guessSystem,
  type MappableAttribute,
  mappingProblem,
  withAttribute
} from './transferDraft';
import { transfersKey } from './transferQueries';
import styles from './TransfersPage.module.css';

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

/** Upload a CSV file, map its columns to attributes, and start the import as a job. */
export const ImportPage = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const inputId = useId();
  const attributes = useQuery(attributesQuery);
  const locales = useQuery(localesQuery);
  const channels = useQuery(channelsQuery);
  const [chosen, setChosen] = useState<File | null>(null);
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [drafts, setDrafts] = useState<ColumnDraft[]>([]);
  const [match, setMatch] = useState({ column: '', system: '' });
  const [step, setStep] = useState(0);

  const mappable: MappableAttribute[] = (attributes.data ?? []).filter(
    attribute => !attribute.archived
  );
  const attributeOf = (id: string | null) =>
    mappable.find(attribute => attribute.id === id) ?? null;
  const enabledLocales = (locales.data ?? []).filter(locale => locale.enabled);

  const upload = useMutation({
    mutationFn: (selected: File) =>
      api.transfers.files.upload({ workspace: WORKSPACE, file: selected }),
    onSuccess: uploaded => {
      setFile(uploaded);
      const first = uploaded.columns[0] ?? '';
      setMatch({ column: first, system: guessSystem(first) });
      setDrafts(
        uploaded.columns.map(column =>
          column === first
            ? { column, attribute_id: null, locale: '*', channel: '*' }
            : guessColumn(column, mappable)
        )
      );
      setStep(1);
    }
  });

  const start = useMutation({
    mutationFn: (uploaded: UploadedFile) =>
      api.transfers.imports.start({
        workspace: WORKSPACE,
        file_id: uploaded.id,
        match,
        columns: drafts.flatMap(draft =>
          draft.attribute_id === null
            ? []
            : [
                {
                  column: draft.column,
                  attribute_id: draft.attribute_id,
                  locale: draft.locale,
                  channel: draft.channel
                }
              ]
        )
      }),
    onSuccess: run => {
      queryClient.invalidateQueries({ queryKey: transfersKey });
      navigate({ to: '/jobs', search: { run: run.id } });
    }
  });

  const change = (index: number, next: ColumnDraft) =>
    setDrafts(drafts.map((draft, at) => (at === index ? next : draft)));
  const problem = file ? mappingProblem(drafts, match) : null;
  const mappedCount = drafts.filter(draft => draft.attribute_id !== null).length;
  const sampleOf = (index: number) =>
    file?.sample_rows.map(row => row[index] ?? '').find(cell => cell.trim() !== '') ?? '';
  const failure = upload.error ?? start.error ?? attributes.error;

  const submitUpload = (event: FormEvent) => {
    event.preventDefault();
    if (chosen) upload.mutate(chosen);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Data in & out"
        title="Import CSV"
        subtitle="Sets attribute values on existing records, matched by an identifier. Empty cells leave values as they are, and values set by hand are kept."
      />
      <Steps current={step} />

      {step === 0 && (
        <form className={styles.card} onSubmit={submitUpload}>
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
            ·{' '}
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
              Rows whose identifier no record has are reported as errors; no records are created.
            </p>
          </div>
          <div className={styles.scroll}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Column</TableHead>
                  <TableHead>Sample</TableHead>
                  <TableHead>Attribute</TableHead>
                  <TableHead>Locale</TableHead>
                  <TableHead>Channel</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.map((draft, index) => {
                  const attribute = attributeOf(draft.attribute_id);
                  const isKey = draft.column === match.column;
                  return (
                    <TableRow key={draft.column}>
                      <TableCell className={styles.mono}>{draft.column}</TableCell>
                      <TableCell className={styles.sample}>{sampleOf(index)}</TableCell>
                      <TableCell>
                        {isKey ? (
                          <span className={styles.muted}>Identifier</span>
                        ) : (
                          <select
                            aria-label={`Attribute for ${draft.column}`}
                            className={styles.select}
                            data-unmapped={draft.attribute_id === null || undefined}
                            value={draft.attribute_id ?? ''}
                            onChange={event =>
                              change(index, withAttribute(draft, attributeOf(event.target.value)))
                            }
                          >
                            <option value="">Ignore column</option>
                            {mappable.map(candidate => (
                              <option key={candidate.id} value={candidate.id}>
                                {candidate.label} ({candidate.code})
                              </option>
                            ))}
                          </select>
                        )}
                      </TableCell>
                      <TableCell>
                        {!isKey && attribute?.localizable && (
                          <select
                            aria-label={`Locale for ${draft.column}`}
                            className={styles.select}
                            value={draft.locale}
                            onChange={event =>
                              change(index, { ...draft, locale: event.target.value })
                            }
                          >
                            <option value="">Choose…</option>
                            {enabledLocales.map(locale => (
                              <option key={locale.code} value={locale.code}>
                                {locale.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </TableCell>
                      <TableCell>
                        {!isKey && attribute?.scopable && (
                          <select
                            aria-label={`Channel for ${draft.column}`}
                            className={styles.select}
                            value={draft.channel}
                            onChange={event =>
                              change(index, { ...draft, channel: event.target.value })
                            }
                          >
                            <option value="">Choose…</option>
                            {(channels.data ?? []).map(channel => (
                              <option key={channel.code} value={channel.code}>
                                {channel.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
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
            onClick={() => navigate({ to: '/jobs', search: {} })}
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
