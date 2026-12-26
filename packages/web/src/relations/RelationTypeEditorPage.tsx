import type { RelationField, RelationType } from '@hyllahq/api-types/relationsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import editorStyles from '../attributes/AttributeEditorPage.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './RelationTypeEditorPage.module.css';
import { RelationFieldsEditor } from './RelationFieldsEditor';
import { relationTypesQuery } from './relationQueries';

type EntityTypeOption = { code: string; label: string };

/** One end of the relations: how it reads on a record and which records can be there. */
const RelationEnd = ({
  title,
  example,
  label,
  onLabelChange,
  entityTypes,
  selected,
  onSelect
}: {
  title: string;
  example: string;
  label: string;
  onLabelChange: (label: string) => void;
  entityTypes: EntityTypeOption[];
  selected: string[];
  onSelect: (codes: string[]) => void;
}) => {
  const known = new Set(entityTypes.map(entityType => entityType.code));
  // One that is gone by now is shown by its code, so that it can be taken away
  const options = [
    ...entityTypes,
    ...selected.filter(code => !known.has(code)).map(code => ({ code, label: code }))
  ];
  return (
    <section aria-label={title} className={styles.section}>
      <h2 className={styles.heading}>{title}</h2>
      <Field>
        <FieldLabel>{t('relations.nameOnRecords')}</FieldLabel>
        <Input
          placeholder={example}
          value={label}
          onChange={event => onLabelChange(event.target.value)}
        />
      </Field>
      <fieldset className={styles.types}>
        <legend className={editorStyles.fieldLabel}>
          {t('relations.allowedEntityTypes')}{' '}
          <span className={editorStyles.hint}>{t('relations.noneCheckedAllowsAny')}</span>
        </legend>
        <div className={styles.checks}>
          {options.map(({ code, label: name }) => (
            <Checkbox
              key={code}
              checked={selected.includes(code)}
              onCheckedChange={checked =>
                onSelect(checked ? [...selected, code] : selected.filter(other => other !== code))
              }
            >
              {name}
            </Checkbox>
          ))}
        </div>
      </fieldset>
    </section>
  );
};

const Editor = ({
  type,
  entityTypes
}: {
  /** Null to create a new type */
  type: RelationType | null;
  entityTypes: EntityTypeOption[];
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [label, setLabel] = useState(type?.label ?? '');
  const [sourceLabel, setSourceLabel] = useState(type?.source_label ?? '');
  const [targetLabel, setTargetLabel] = useState(type?.target_label ?? '');
  const [sources, setSources] = useState<string[]>(type?.source_entity_types ?? []);
  const [targets, setTargets] = useState<string[]>(type?.target_entity_types ?? []);
  const [fields, setFields] = useState<RelationField[]>(type?.fields ?? []);
  const [uniquePair, setUniquePair] = useState(type?.unique_endpoint_pair ?? false);
  const [acyclic, setAcyclic] = useState(type?.acyclic ?? false);
  const { code, setCode, locked } = useCodeDraft(label, type?.code);

  const leave = () => navigate({ to: '/$workspace/relation-types', params: { workspace } });

  const save = useMutation({
    mutationFn: async () => {
      const definition = {
        label,
        // Without a name of its own an end reads as the type
        source_label: sourceLabel.trim() === '' ? label : sourceLabel,
        target_label: targetLabel.trim() === '' ? label : targetLabel,
        source_entity_types: sources,
        target_entity_types: targets,
        fields,
        unique_endpoint_pair: uniquePair,
        acyclic
      };
      if (type) await api.relationTypes.update({ workspace, type: type.code, ...definition });
      else await api.relationTypes.create({ workspace, code, ...definition });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['relationTypes'] });
      await leave();
    }
  });

  return (
    <form
      className={editorStyles.page}
      onSubmit={event => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <header className={editorStyles.head}>
        <div className={editorStyles.eyebrow}>
          <Link to="/$workspace/relation-types" params={{ workspace }}>
            {t('common.relationTypes')}
          </Link>{' '}
          / {type ? type.label : t('relations.new')}
        </div>
        <h1 className={editorStyles.title}>
          {type ? t('relations.edit', { type: type.label }) : t('relations.newRelationType')}
        </h1>
        <p className={editorStyles.subtitle}>
          {type ? t('relations.changesHaveToFit') : t('relations.aRelationTypeLinksTwo')}
        </p>
      </header>

      <div className={styles.body}>
        <div className={`${styles.section} ${styles.narrow}`}>
          <Field>
            <FieldLabel>{t('common.name')}</FieldLabel>
            <Input required value={label} onChange={event => setLabel(event.target.value)} />
          </Field>
          <CodeField code={code} locked={locked} onChange={setCode} />
        </div>

        <div className={styles.columns}>
          <RelationEnd
            title={t('common.source')}
            example={t('relations.forExampleAccessories')}
            label={sourceLabel}
            onLabelChange={setSourceLabel}
            entityTypes={entityTypes}
            selected={sources}
            onSelect={setSources}
          />
          <RelationEnd
            title={t('relations.target')}
            example={t('relations.forExampleAccessoryOf')}
            label={targetLabel}
            onLabelChange={setTargetLabel}
            entityTypes={entityTypes}
            selected={targets}
            onSelect={setTargets}
          />
        </div>

        <section aria-label={t('common.rules')} className={`${styles.section} ${styles.narrow}`}>
          <h2 className={styles.heading}>{t('common.rules')}</h2>
          <Switch
            size="sm"
            description={t('relations.atMostOneRelationBetween')}
            checked={uniquePair}
            onCheckedChange={setUniquePair}
          >
            {t('relations.uniquePair')}
          </Switch>
          <Switch
            size="sm"
            description={t('relations.cannotFormACycleFor')}
            checked={acyclic}
            onCheckedChange={setAcyclic}
          >
            {t('relations.noCycles')}
          </Switch>
        </section>

        <RelationFieldsEditor value={fields} disabled={save.isPending} onChange={setFields} />
      </div>

      <footer className={editorStyles.footer}>
        <div className={editorStyles.summary}>
          {save.error && (
            <p className={editorStyles.error} role="alert">
              {errorMessage(save.error)}
            </p>
          )}
        </div>
        <Button type="button" variant="ghost" tone="neutral" onClick={() => leave()}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending || label.trim() === '' || code === ''}>
          {type ? t('common.save') : t('relations.createRelationType')}
        </Button>
      </footer>
    </form>
  );
};

/** Creates a relation type, or edits the one with `code`. */
export const RelationTypeEditorPage = ({ code }: { code?: string }) => {
  const workspace = useWorkspaceId();
  const types = useQuery(relationTypesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const failure = types.error ?? entityTypes.error;
  if (failure) {
    return (
      <p className={editorStyles.message} role="alert">
        {errorMessage(failure)}
      </p>
    );
  }
  if (!types.data || !entityTypes.data) return null;
  const type = types.data.find(candidate => candidate.code === code) ?? null;
  if (code !== undefined && !type) {
    return (
      <p className={editorStyles.message}>
        {t('relations.doesNotExist')}{' '}
        <Link to="/$workspace/relation-types" params={{ workspace }}>
          {t('relations.backToRelationTypes')}
        </Link>
      </p>
    );
  }
  // A fresh form for each type
  return <Editor key={code ?? ''} type={type} entityTypes={entityTypes.data} />;
};
