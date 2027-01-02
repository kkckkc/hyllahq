import { t } from '../i18n/i18n';
import { codeFromLabel } from '@hyllahq/api-types/codeFromLabel';
import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import styles from './SuggestModelPage.module.css';

type Source = NonNullable<ModelDraft['import_source']>;

/** Whether, and how, the columns of the file are saved as an import source. */
export const ImportSourceFields = ({
  draft,
  fileName,
  onChange
}: {
  draft: ModelDraft;
  fileName: string;
  onChange: (source: Source | null) => void;
}) => {
  const name = fileName.replace(/\.[^.]*$/, '');
  const code = codeFromLabel(name).slice(0, 48) || 'import';
  const main = draft.entity_types.find(type => !type.reference);
  // Kept while switched off, so that switching it on again brings back what was there
  const [last, setLast] = useState<Source>(
    draft.import_source ?? {
      code,
      name: name || code,
      match: { column: draft.columns[0]?.column ?? '', system: code },
      create: main ? { entity_type: main.code, family: 'default' } : null
    }
  );
  const source = draft.import_source;
  const change = (next: Source) => {
    setLast(next);
    onChange(next);
  };
  const families = draft.families.filter(f => f.entity_type === source?.create?.entity_type);

  return (
    <section className={styles.section} aria-labelledby="proposal-import">
      <h2 id="proposal-import">{t('modelProposals.importTitle')}</h2>
      <p className={styles.muted}>{t('modelProposals.importHelp')}</p>
      <Checkbox
        checked={source !== null}
        onCheckedChange={checked => onChange(checked ? last : null)}
      >
        {t('modelProposals.saveImportSource')}
      </Checkbox>
      {source !== null && (
        <div className={styles.fields}>
          <Field>
            <FieldLabel>{t('common.name')}</FieldLabel>
            <Input
              required
              maxLength={200}
              value={source.name}
              onChange={event => change({ ...source, name: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel>{t('common.code')}</FieldLabel>
            <Input
              required
              pattern="[a-z0-9_.\-]{1,48}"
              autoCapitalize="none"
              spellCheck={false}
              value={source.code}
              onChange={event => change({ ...source, code: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel>{t('modelProposals.identifierColumn')}</FieldLabel>
            <ChoiceSelect
              label={t('modelProposals.identifierColumn')}
              value={source.match.column}
              items={draft.columns.map(({ column }) => ({ value: column, label: column }))}
              onChange={column => change({ ...source, match: { ...source.match, column } })}
            />
          </Field>
          <Field>
            <FieldLabel>{t('modelProposals.identifierSystem')}</FieldLabel>
            <Input
              required
              maxLength={64}
              value={source.match.system}
              onChange={event =>
                change({ ...source, match: { ...source.match, system: event.target.value } })
              }
            />
          </Field>
          <Field>
            <FieldLabel>{t('modelProposals.createsRecordsOf')}</FieldLabel>
            <ChoiceSelect
              label={t('modelProposals.createsRecordsOf')}
              value={source.create?.entity_type ?? ''}
              items={[
                { value: '', label: t('modelProposals.createsNone') },
                ...draft.entity_types.map(item => ({ value: item.code, label: item.label }))
              ]}
              onChange={code =>
                change({
                  ...source,
                  create: code === '' ? null : { entity_type: code, family: 'default' }
                })
              }
            />
          </Field>
          {source.create !== null && families.length > 0 && (
            <Field>
              <FieldLabel>{t('common.family')}</FieldLabel>
              <ChoiceSelect
                label={t('common.family')}
                value={source.create.family}
                items={[
                  ...(families.some(family => family.code === 'default')
                    ? []
                    : [{ value: 'default', label: t('modelProposals.defaultFamily') }]),
                  ...families.map(item => ({ value: item.code, label: item.label }))
                ]}
                onChange={family => change({ ...source, create: { ...source.create!, family } })}
              />
            </Field>
          )}
        </div>
      )}
    </section>
  );
};
