import { rich } from '../i18n/rich';
import { t } from '../i18n/i18n';
import type { ImportSource } from '@hyllahq/api-types/importSourcesContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { IdentifierSystemSelect } from '../entities/IdentifierSystemSelect';
import { api } from '../lib/apiClient';
import { importSourcesKey, importSourcesQuery } from './importSourceQueries';
import { MappingTable, useMappableAttributes } from './MappingTable';
import {
  type ColumnDraft,
  draftsFromSource,
  guessColumn,
  guessSourceCode,
  mappingProblem,
  sourceProblem,
  toColumnMappings
} from './transferDraft';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type CreateDraft = ImportSource['create'];

/** Where records the source cannot match are created: an entity type, family and catalogs. */
const CreateRecordsFields = ({
  value,
  onChange
}: {
  value: CreateDraft;
  onChange: (next: CreateDraft) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace));
  const families = useQuery({
    ...familiesQuery(workspace, value?.entity_type_id ?? ''),
    enabled: value !== null && value.entity_type_id !== ''
  });
  const catalogs = useQuery(catalogsQuery(workspace));
  const enable = (on: boolean) => {
    const first = types.data?.[0];
    onChange(
      on && first
        ? {
            entity_type_id: first.id,
            family_id: first.default_family_id,
            catalog_codes: []
          }
        : null
    );
  };

  return (
    <>
      <Checkbox checked={value !== null} onCheckedChange={checked => enable(checked)}>
        {t('transfers.createARecordForAn')}
      </Checkbox>
      {value !== null && (
        <div className={styles.inline}>
          <Field>
            <FieldLabel>{t('common.entityType')}</FieldLabel>
            <ChoiceSelect
              label={t('common.entityType')}
              value={value.entity_type_id}
              items={(types.data ?? []).map(type => ({ value: type.id, label: type.label }))}
              onChange={id => {
                const type = types.data?.find(candidate => candidate.id === id);
                if (type) {
                  onChange({
                    ...value,
                    entity_type_id: type.id,
                    family_id: type.default_family_id
                  });
                }
              }}
            />
          </Field>
          <Field>
            <FieldLabel>{t('common.family')}</FieldLabel>
            <ChoiceSelect
              label={t('common.family')}
              value={value.family_id}
              items={(families.data ?? []).map(family => ({
                value: family.id,
                label: family.label
              }))}
              onChange={id => onChange({ ...value, family_id: id })}
            />
          </Field>
          {(catalogs.data?.length ?? 0) > 0 && (
            <fieldset className={styles.checks}>
              <legend className={styles.muted}>{t('common.catalogs')}</legend>
              {catalogs.data?.map(catalog => (
                <Checkbox
                  key={catalog.code}
                  checked={value.catalog_codes.includes(catalog.code)}
                  onCheckedChange={checked =>
                    onChange({
                      ...value,
                      catalog_codes: checked
                        ? [...value.catalog_codes, catalog.code]
                        : value.catalog_codes.filter(code => code !== catalog.code)
                    })
                  }
                >
                  {catalog.label}
                </Checkbox>
              ))}
            </fieldset>
          )}
        </div>
      )}
    </>
  );
};

/** Makes a source, or changes the name, mapping and record creation of one. */
const SourceEditor = ({ source, onDone }: { source: ImportSource | null; onDone: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const { mappable, error: attributesError } = useMappableAttributes();
  const [name, setName] = useState(source?.name ?? '');
  const [match, setMatch] = useState(source?.match ?? { column: '', system: '' });
  const [code, setCode] = useState(source?.code ?? '');
  const [drafts, setDrafts] = useState<ColumnDraft[]>(() =>
    source === null
      ? []
      : draftsFromSource(
          source.columns.map(column => column.column),
          source
        ).drafts
  );
  const [column, setColumn] = useState('');
  const columnName = column.trim();
  const canAddColumn =
    columnName !== '' &&
    columnName !== match.column.trim() &&
    !drafts.some(draft => draft.column.trim() === columnName);
  const addColumn = () => {
    if (!canAddColumn) return;
    setDrafts([...drafts, guessColumn(columnName, mappable)]);
    setColumn('');
  };
  const [create, setCreate] = useState<CreateDraft>(source?.create ?? null);

  const save = useMutation({
    mutationFn: () => {
      const definition = {
        workspace,
        name: name.trim(),
        match,
        columns: toColumnMappings(drafts),
        create
      };
      return source === null
        ? api.importSources.create({ ...definition, code })
        : api.importSources.update({ ...definition, id: source.id });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: importSourcesKey(workspace) });
      onDone();
    }
  });
  const problem =
    sourceProblem({ name, code }) ??
    mappingProblem(drafts, match) ??
    (create !== null && create.family_id === '' ? t('transfers.chooseFamily') : null);
  const failure = save.error ?? attributesError;

  return (
    <section
      className={styles.card}
      aria-label={source === null ? t('transfers.newSource') : source.name}
    >
      {source === null && <h2 className={styles.sectionTitle}>{t('transfers.newSource')}</h2>}
      <div className={styles.inline}>
        <Field>
          <FieldLabel>{t('common.name')}</FieldLabel>
          <Input
            value={name}
            placeholder={t('transfers.erp2')}
            onChange={event => {
              setName(event.target.value);
              // The code follows the name until it is changed by hand
              if (source === null && code === guessSourceCode(name)) {
                setCode(guessSourceCode(event.target.value));
              }
            }}
          />
        </Field>
        {source === null && (
          <Field>
            <FieldLabel>{t('common.code')}</FieldLabel>
            <Input
              value={code}
              placeholder={t('transfers.erp')}
              onChange={event => setCode(event.target.value)}
            />
          </Field>
        )}
        <Field>
          <FieldLabel>{t('transfers.identifierColumn')}</FieldLabel>
          <Input
            value={match.column}
            onChange={event => setMatch({ ...match, column: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel>{t('transfers.identifierSystem')}</FieldLabel>
          <IdentifierSystemSelect
            label={t('transfers.identifierSystem')}
            value={match.system}
            entityTypeId={create?.entity_type_id}
            onChange={system => setMatch({ ...match, system })}
          />
        </Field>
      </div>
      {drafts.length > 0 && (
        <MappingTable
          drafts={drafts}
          matchColumn={match.column}
          samplesOf={() => []}
          onChange={(index, next) =>
            setDrafts(drafts.map((draft, at) => (at === index ? next : draft)))
          }
        />
      )}
      <div className={styles.inline}>
        <Field>
          <FieldLabel>{t('transfers.addColumnNamed')}</FieldLabel>
          <Input
            value={column}
            onChange={event => setColumn(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addColumn();
              }
            }}
          />
        </Field>
        <Button variant="ghost" size="sm" disabled={!canAddColumn} onClick={addColumn}>
          {t('transfers.addColumn')}
        </Button>
      </div>
      <p className={styles.muted}>{t('transfers.columnsOfASource')}</p>
      <CreateRecordsFields value={create} onChange={setCreate} />
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {problem && <p className={styles.muted}>{problem}</p>}
      <div className={styles.inline}>
        <Button disabled={problem !== null || save.isPending} onClick={() => save.mutate()}>
          {t('common.save')}
        </Button>
        <Button variant="ghost" tone="neutral" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </section>
  );
};

/** Where an upstream system pushes JSON records through the source. */
const PushEndpoint = ({ source }: { source: ImportSource }) => {
  const workspace = useWorkspaceId();
  const url = `${window.location.origin}/api/workspaces/${workspace}/import-sources/${source.id}/records`;
  return (
    <div className={styles.inline}>
      <Field>
        <FieldLabel>{t('transfers.pushEndpoint')}</FieldLabel>
        <Input readOnly value={`POST ${url}`} onFocus={event => event.target.select()} />
      </Field>
      <Button
        variant="ghost"
        tone="neutral"
        size="sm"
        onClick={() => void navigator.clipboard.writeText(url)}
      >
        {t('common.copy')}
      </Button>
      <p className={styles.muted}>{t('transfers.systemsWithAnApiToken')}</p>
    </div>
  );
};

/** The upstream systems whose files or pushed records are imported with a saved mapping. */
export const ImportSources = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const sources = useQuery(importSourcesQuery(workspace));
  const canEdit = useCan('schema.edit');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ImportSource | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.importSources.delete({ workspace, id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: importSourcesKey(workspace) })
  });
  const failure = sources.error ?? remove.error;

  return (
    <>
      <p className={styles.muted}>{t('transfers.upstreamSystemsWhoseFilesOr')}</p>
      {canEdit && !creating && (
        <div>
          <Button onClick={() => setCreating(true)}>{t('transfers.newSource')}</Button>
        </div>
      )}
      {creating && <SourceEditor source={null} onDone={() => setCreating(false)} />}
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {sources.data?.length === 0 && !creating && (
        <section className={styles.card} aria-labelledby="no-sources">
          <h2 id="no-sources" className={styles.sectionTitle}>
            {t('transfers.noSourcesYet')}
          </h2>
          <ul className={styles.uses}>
            <li>{t('transfers.sourceForFiles')}</li>
            <li>{t('transfers.sourceForPushes')}</li>
          </ul>
        </section>
      )}
      <div className={styles.sourceList}>
        {sources.data?.map(source =>
          editing === source.id ? (
            <SourceEditor key={source.id} source={source} onDone={() => setEditing(null)} />
          ) : (
            <section key={source.id} className={styles.card} aria-label={source.name}>
              <div className={styles.sourceHeader}>
                <h2 className={styles.sectionTitle}>{source.name}</h2>
                <span className={styles.mono}>{`import:${source.code}`}</span>
                <span className={styles.spacer} />
                {canEdit && (
                  <>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setEditing(source.id)}
                    >
                      {t('common.edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      tone="danger"
                      size="sm"
                      onClick={() => {
                        remove.reset();
                        setDeleting(source);
                      }}
                    >
                      {t('common.delete')}
                    </Button>
                  </>
                )}
              </div>
              <p className={styles.muted}>
                {rich(
                  t('transfers.mappedSummary', {
                    mapped: t('transfers.columnCount', { count: source.columns.length }),
                    column: source.match.column
                  }),
                  { system: <span className={styles.mono}>{source.match.system}</span> }
                )}{' '}
                {source.create === null
                  ? t('transfers.unknownIdentifiersAreReported')
                  : t('transfers.unknownIdentifiersCreateNewRecords')}
              </p>
              <PushEndpoint source={source} />
            </section>
          )
        )}
      </div>
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('transfers.theValuesItImportedStay')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
