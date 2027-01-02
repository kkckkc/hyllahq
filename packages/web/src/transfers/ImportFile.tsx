import { rich } from '../i18n/rich';
import { t } from '../i18n/i18n';
import {
  importSourceValueSource,
  type TransferRun,
  type UploadedFile
} from '@hyllahq/api-types/transfersContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { IdentifierSystemSelect, identifierTypesOf } from '../entities/IdentifierSystemSelect';
import { api } from '../lib/apiClient';
import { importSourcesKey, importSourcesQuery } from './importSourceQueries';
import { MappingTable, useMappableAttributes } from './MappingTable';
import { PolicySplit } from './PolicySplit';
import {
  type ColumnDraft,
  draftsFromSource,
  guessColumn,
  guessSourceCode,
  guessSystem,
  isXmlFile,
  mappingProblem,
  sameMapping,
  sourceProblem,
  toColumnMappings
} from './transferDraft';
import { transfersKey } from './transferQueries';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const STEPS = ['upload', 'mapColumns', 'start'] as const;

const Steps = ({ current }: { current: number }) => (
  <ol className={styles.steps} aria-label={t('transfers.steps')}>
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
        {t(`transfers.step_${label}`)}
      </li>
    ))}
  </ol>
);

/** The sheet and header row of a workbook, to start its import with. */
const sheetOf = (file: UploadedFile) =>
  file.sheet === null ? {} : { sheet: file.sheet, header_row: file.header_row ?? 1 };

/**
 * Upload a CSV file or workbook, map its columns to attributes, or take the mapping of a saved
 * source, and start the import as a job. An XML file is a BMEcat catalog, which starts at once with
 * the mapping of a saved source.
 */
export const ImportFile = ({
  onStarted,
  onCancel
}: {
  onStarted: (run: TransferRun) => void;
  onCancel: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const inputId = useId();
  const helpId = useId();
  const { mappable, error: attributesError } = useMappableAttributes();
  const sources = useQuery(importSourcesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const systems = identifierTypesOf(entityTypes.data ?? []).map(type => type.code);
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
  const bmecat = chosen !== null && isXmlFile(chosen);
  const edited = source !== null && !sameMapping(source, match, drafts);

  /** Takes a file, or another sheet of a workbook, as the one to map. */
  const adopt = (uploaded: UploadedFile) => {
    setFile(uploaded);
    if (source) {
      const fromSource = draftsFromSource(uploaded.columns, source);
      setDrafts(fromSource.drafts);
      setMatch(fromSource.match);
      setMissing(fromSource.missing);
    } else {
      const first = uploaded.columns[0] ?? '';
      setMatch({ column: first, system: guessSystem(first, systems) });
      setDrafts(
        uploaded.columns.map(column =>
          column === first
            ? { column, attribute_id: null, locale: '*', catalog: '*', channel: '*' }
            : guessColumn(column, mappable)
        )
      );
      setMissing([]);
    }
    setSaveSource(false);
    setStep(1);
  };

  const upload = useMutation({
    mutationFn: (selected: File) => api.transfers.files.upload({ workspace, file: selected }),
    onSuccess: adopt
  });

  // A BMEcat catalog names its fields itself, so there are no columns to map before it starts
  const importCatalog = useMutation({
    mutationFn: (input: { source: string; file: File }) =>
      api.transfers.imports.bmecat({ workspace, source_id: input.source, file: input.file }),
    onSuccess: ({ run }) => {
      queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
      // Features without an attribute are reported where the run is followed
      onStarted(run);
    }
  });

  const preview = useMutation({
    mutationFn: (choice: { sheet: string; header_row: number }) =>
      api.transfers.files.preview({ workspace, id: file?.id ?? '', ...choice }),
    onSuccess: adopt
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
          ...sheetOf(uploaded),
          reapply
        });
      }
      // A one-off mapping, written as the chosen source if any
      return api.transfers.imports.start({
        workspace,
        file_id: uploaded.id,
        ...sheetOf(uploaded),
        match,
        columns,
        reapply,
        ...(source ? { source: importSourceValueSource(source.code), clear_empty: true } : {})
      });
    },
    onSuccess: run => {
      queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
      queryClient.invalidateQueries({ queryKey: importSourcesKey(workspace) });
      onStarted(run);
    }
  });

  const change = (index: number, next: ColumnDraft) =>
    setDrafts(drafts.map((draft, at) => (at === index ? next : draft)));
  const problem = file
    ? missing.length > 0
      ? t('transfers.missingColumns', { columns: missing.join(', ') })
      : (mappingProblem(drafts, match) ?? (saveSource && !source ? sourceProblem(newSource) : null))
    : null;
  const mappedCount = drafts.filter(draft => draft.attribute_id !== null).length;
  const samplesOf = (index: number) =>
    (file?.sample_rows ?? []).map(row => row[index] ?? '').filter(cell => cell.trim() !== '');
  const failure =
    upload.error ??
    importCatalog.error ??
    preview.error ??
    start.error ??
    attributesError ??
    sources.error;
  const creates = source !== null && source.create !== null && (!edited || saveSource);
  const clears = source !== null;

  const submitUpload = (event: FormEvent) => {
    event.preventDefault();
    if (!chosen) return;
    if (!bmecat) upload.mutate(chosen);
    else if (source) importCatalog.mutate({ source: source.id, file: chosen });
  };
  const manageSources = (
    <Link to="/$workspace/import-export" params={{ workspace }} search={{ tab: 'sources' }}>
      {t('transfers.manageSources')}
    </Link>
  );

  return (
    <>
      <p className={styles.muted}>{t('transfers.setsAttributeValuesOnRecords')}</p>
      {!bmecat && <Steps current={step} />}

      {step === 0 && (
        <form className={styles.card} onSubmit={submitUpload}>
          <div className={styles.fileField}>
            <label htmlFor={inputId}>{t('transfers.fileToImport')}</label>
            <input
              id={inputId}
              type="file"
              required
              aria-describedby={helpId}
              accept=".csv,.tsv,.txt,.xlsx,.xml,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/xml,text/xml"
              onChange={event => {
                setChosen(event.target.files?.[0] ?? null);
                upload.reset();
                importCatalog.reset();
              }}
            />
            <p id={helpId} className={styles.muted}>
              {bmecat ? t('transfers.bmecatHelp') : t('transfers.fileFormats')}
            </p>
          </div>
          {bmecat && sources.data?.length === 0 && (
            <p role="status">
              {t('transfers.bmecatNeedsSource')} {manageSources}
            </p>
          )}
          {(sources.data?.length ?? 0) > 0 && (
            <div className={styles.fileField}>
              <span aria-hidden="true">{t('common.source')}</span>
              <ChoiceSelect
                label={t('common.source')}
                unmapped={bmecat && source === null}
                value={sourceId}
                items={[
                  {
                    value: '',
                    label: bmecat ? t('transfers.chooseSource') : t('transfers.oneOffMapping')
                  },
                  ...(sources.data ?? []).map(candidate => ({
                    value: candidate.id,
                    label: `${candidate.name} (${candidate.code})`
                  }))
                ]}
                onChange={setSourceId}
              />
              <p className={styles.muted}>
                {t('transfers.savedSourceMaps')} {manageSources}
              </p>
            </div>
          )}
          {bmecat && source && <PolicySplit columns={source.columns} />}
          <div>
            <Button
              type="submit"
              disabled={
                chosen === null ||
                upload.isPending ||
                importCatalog.isPending ||
                (bmecat && source === null)
              }
            >
              {upload.isPending || importCatalog.isPending
                ? t('transfers.uploading')
                : bmecat
                  ? t('transfers.importBmecatAction')
                  : t('common.upload')}
            </Button>
          </div>
        </form>
      )}

      {step === 1 && file && (
        <>
          <p className={styles.muted}>
            {file.name} · {t('transfers.rowCount', { count: file.row_count })} ·{' '}
            {t('transfers.columnCount', { count: file.columns.length })}
            {source && t('transfers.source2', { source: source.name })} ·{' '}
            <button type="button" className={styles.textButton} onClick={() => setStep(0)}>
              {t('common.replaceFile')}
            </button>
          </p>
          {file.sheets !== null && file.sheet !== null && (
            <div className={styles.card}>
              <div className={styles.inline}>
                <Field>
                  <FieldLabel>{t('transfers.excelSheet')}</FieldLabel>
                  <ChoiceSelect
                    label={t('transfers.excelSheet')}
                    value={file.sheet}
                    disabled={preview.isPending}
                    items={file.sheets.map(sheet => ({ value: sheet, label: sheet }))}
                    onChange={sheet => preview.mutate({ sheet, header_row: file.header_row ?? 1 })}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('transfers.headerRow')}</FieldLabel>
                  <Input
                    key={`${file.sheet}:${file.header_row}`}
                    type="number"
                    min={1}
                    max={1000}
                    defaultValue={file.header_row ?? 1}
                    disabled={preview.isPending}
                    onBlur={event => {
                      const row = Number(event.target.value);
                      if (Number.isInteger(row) && row >= 1 && row !== file.header_row) {
                        preview.mutate({ sheet: file.sheet ?? '', header_row: row });
                      }
                    }}
                  />
                </Field>
              </div>
            </div>
          )}
          <div className={styles.card}>
            <div className={styles.inline}>
              <Field>
                <FieldLabel>{t('transfers.matchRecordsOnColumn')}</FieldLabel>
                <ChoiceSelect
                  label={t('transfers.matchRecordsOnColumn')}
                  value={match.column}
                  items={file.columns.map(column => ({ value: column, label: column }))}
                  onChange={column =>
                    setMatch({ column, system: guessSystem(column, systems) || match.system })
                  }
                />
              </Field>
              <Field>
                <FieldLabel>{t('transfers.identifierSystem')}</FieldLabel>
                <IdentifierSystemSelect
                  label={t('transfers.identifierSystem')}
                  value={match.system}
                  entityTypeId={creates ? source.create?.entity_type_id : undefined}
                  onChange={system => setMatch({ ...match, system })}
                />
              </Field>
            </div>
            <p className={styles.muted}>
              {creates
                ? t('transfers.rowsWhoseIdentifierNoRecord')
                : t('transfers.rowsWhoseIdentifierNoRecord2')}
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
                  ? t('transfers.saveTheseChangesToThe', { source: source.name })
                  : t('transfers.saveThisMappingAsA')}
              </Checkbox>
              {saveSource && !source && (
                <div className={styles.inline}>
                  <Field>
                    <FieldLabel>{t('common.name')}</FieldLabel>
                    <Input
                      value={newSource.name}
                      placeholder={t('transfers.erp2')}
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
                    <FieldLabel>{t('common.code')}</FieldLabel>
                    <Input
                      value={newSource.code}
                      placeholder={t('transfers.erp')}
                      onChange={event => setNewSource({ ...newSource, code: event.target.value })}
                    />
                  </Field>
                </div>
              )}
              {source && !saveSource && (
                <p className={styles.muted}>{t('transfers.theChangesAreUsedFor')}</p>
              )}
            </div>
          )}
        </>
      )}

      {step === 2 && file && (
        <div className={styles.card}>
          <h2 className={styles.sectionTitle}>{t('transfers.readyToImport')}</h2>
          <p>
            {rich(
              t('transfers.readySummary', {
                rows: t('transfers.rowCount', { count: file.row_count }),
                file: file.name,
                mapped: t('transfers.columnCount', { count: mappedCount }),
                column: match.column
              }),
              { system: <span className={styles.mono}>{match.system}</span> }
            )}
          </p>
          <PolicySplit columns={toColumnMappings(drafts)} />
          {clears && <p className={styles.muted}>{t('transfers.anEmptyCellRemovesThe')}</p>}
          <Checkbox checked={reapply} onCheckedChange={checked => setReapply(checked)}>
            {t('transfers.applyEveryRowAlsoThose')}
          </Checkbox>
          <p className={styles.muted}>{t('transfers.itRunsAsAJob')}</p>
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
          <Button variant="ghost" tone="neutral" onClick={onCancel}>
            {t('transfers.cancelImport')}
          </Button>
          <span className={styles.spacer} />
          <Button variant="ghost" tone="neutral" onClick={() => setStep(step - 1)}>
            {t('transfers.back')}
          </Button>
          {step === 1 ? (
            <Button disabled={problem !== null} onClick={() => setStep(2)}>
              {t('transfers.continue')}
            </Button>
          ) : (
            <Button disabled={start.isPending || !file} onClick={() => file && start.mutate(file)}>
              {t('transfers.startImport')}
            </Button>
          )}
        </div>
      )}
    </>
  );
};
