import type { ImportSource } from '@hyllahq/api-types/importSourcesContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { importSourcesKey, importSourcesQuery } from './importSourceQueries';
import { MappingTable, useMappableAttributes } from './MappingTable';
import {
  type ColumnDraft,
  draftsFromSource,
  mappingProblem,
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
        Create a record for an identifier no record has
      </Checkbox>
      {value !== null && (
        <div className={styles.inline}>
          <Field>
            <FieldLabel>Entity type</FieldLabel>
            <select
              className={styles.select}
              value={value.entity_type_id}
              onChange={event => {
                const type = types.data?.find(candidate => candidate.id === event.target.value);
                if (type) {
                  onChange({
                    ...value,
                    entity_type_id: type.id,
                    family_id: type.default_family_id
                  });
                }
              }}
            >
              {types.data?.map(type => (
                <option key={type.id} value={type.id}>
                  {type.label}
                </option>
              ))}
            </select>
          </Field>
          <Field>
            <FieldLabel>Family</FieldLabel>
            <select
              className={styles.select}
              value={value.family_id}
              onChange={event => onChange({ ...value, family_id: event.target.value })}
            >
              {families.data?.map(family => (
                <option key={family.id} value={family.id}>
                  {family.label}
                </option>
              ))}
            </select>
          </Field>
          {(catalogs.data?.length ?? 0) > 0 && (
            <fieldset className={styles.checks}>
              <legend className={styles.muted}>Catalogs</legend>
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

/** Changes the name, mapping and record creation of a source. */
const SourceEditor = ({ source, onDone }: { source: ImportSource; onDone: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const { error: attributesError } = useMappableAttributes();
  const [name, setName] = useState(source.name);
  const [match, setMatch] = useState(source.match);
  const [drafts, setDrafts] = useState<ColumnDraft[]>(
    () =>
      draftsFromSource(
        source.columns.map(column => column.column),
        source
      ).drafts
  );
  const [create, setCreate] = useState<CreateDraft>(source.create);

  const save = useMutation({
    mutationFn: () =>
      api.importSources.update({
        workspace,
        id: source.id,
        name: name.trim(),
        match,
        columns: toColumnMappings(drafts),
        create
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: importSourcesKey(workspace) });
      onDone();
    }
  });
  const problem =
    name.trim() === ''
      ? 'Name the source'
      : (mappingProblem(drafts, match) ??
        (create !== null && create.family_id === '' ? 'Choose the family of new records' : null));
  const failure = save.error ?? attributesError;

  return (
    <div className={styles.card}>
      <div className={styles.inline}>
        <Field>
          <FieldLabel>Name</FieldLabel>
          <Input value={name} onChange={event => setName(event.target.value)} />
        </Field>
        <Field>
          <FieldLabel>Identifier column</FieldLabel>
          <Input
            value={match.column}
            onChange={event => setMatch({ ...match, column: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel>Identifier system</FieldLabel>
          <Input
            value={match.system}
            onChange={event => setMatch({ ...match, system: event.target.value })}
          />
        </Field>
      </div>
      <MappingTable
        drafts={drafts}
        matchColumn={match.column}
        samplesOf={() => []}
        onChange={(index, next) =>
          setDrafts(drafts.map((draft, at) => (at === index ? next : draft)))
        }
      />
      <p className={styles.muted}>
        Columns are added by importing a file with the source and saving its mapping. Rows are
        applied again on the next import once the mapping changes.
      </p>
      <CreateRecordsFields value={create} onChange={setCreate} />
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {problem && <p className={styles.muted}>{problem}</p>}
      <div className={styles.inline}>
        <Button disabled={problem !== null || save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
        <Button variant="ghost" tone="neutral" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
};

/** Where an upstream system pushes JSON records through the source. */
const PushEndpoint = ({ source }: { source: ImportSource }) => {
  const workspace = useWorkspaceId();
  const url = `${window.location.origin}/api/workspaces/${workspace}/import-sources/${source.id}/records`;
  return (
    <div className={styles.inline}>
      <Field>
        <FieldLabel>Push endpoint</FieldLabel>
        <Input readOnly value={`POST ${url}`} onFocus={event => event.target.select()} />
      </Field>
      <Button
        variant="ghost"
        tone="neutral"
        size="sm"
        onClick={() => void navigator.clipboard.writeText(url)}
      >
        Copy
      </Button>
      <p className={styles.muted}>
        Systems with an API token that can edit data send {'{ "records": [ … ] }'}, each record an
        object with the identifier and the mapped columns as properties.
      </p>
    </div>
  );
};

/** The upstream systems whose files or pushed records are imported with a saved mapping. */
export const ImportSourcesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const sources = useQuery(importSourcesQuery(workspace));
  const canEdit = useCan('schema.edit');
  const canImport = useCanSomewhere('data.edit');
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ImportSource | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.importSources.delete({ workspace, id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: importSourcesKey(workspace) })
  });
  const failure = sources.error ?? remove.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Data in & out"
        title="Import sources"
        subtitle="Upstream systems whose files, or the JSON records they push, are imported with a saved mapping. Each writes its values as its own source, and only rows that changed since its last import are applied."
      >
        {canImport && (
          <Button onClick={() => navigate({ to: '/$workspace/import', params: { workspace } })}>
            Import a file
          </Button>
        )}
      </PageHeader>
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {sources.data?.length === 0 && (
        <p className={styles.muted}>
          No sources yet. Import a file and save its mapping as a source to reuse it.
        </p>
      )}
      <div className={styles.sourceList}>
        {sources.data?.map(source =>
          editing === source.id ? (
            <SourceEditor key={source.id} source={source} onDone={() => setEditing(null)} />
          ) : (
            <section key={source.id} className={styles.card} aria-label={source.name}>
              <div className={styles.sourceHeader}>
                <h2 className={styles.sectionTitle}>{source.name}</h2>
                <span className={styles.mono}>import:{source.code}</span>
                <span className={styles.spacer} />
                {canEdit && (
                  <>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setEditing(source.id)}
                    >
                      Edit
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
                      Delete
                    </Button>
                  </>
                )}
              </div>
              <p className={styles.muted}>
                {source.columns.length} column
                {source.columns.length === 1 ? '' : 's'} mapped, records matched on{' '}
                {source.match.column} as <span className={styles.mono}>{source.match.system}</span>{' '}
                identifiers.{' '}
                {source.create === null
                  ? 'Unknown identifiers are reported.'
                  : 'Unknown identifiers create new records.'}
              </p>
              <PushEndpoint source={source} />
            </section>
          )
        )}
      </div>
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            The values it imported stay. A source made again with the same code applies every row on
            its first import.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              Delete
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
