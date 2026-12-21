import { useStructuralEdits } from '../changes/structuralEdits';
import { t } from '../i18n/i18n';
import { isSearchable } from '@hyllahq/api-types/entitiesContract';
import type { EntityRelation, RelationType } from '@hyllahq/api-types/relationsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import styles from './ClassificationPanel.module.css';
import { AlertIcon, SearchIcon } from './ClassificationSection';
import { type RelationOption, relationData, relationOptions } from './relationGroups';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Picked = { id: string; title: string; typeLabel: string };

/**
 * Relates the record to another: choose how the record takes part, the type of the other record,
 * the other record itself and the data the relation type asks for. `initial` preselects the
 * relation type and the end this record takes, as from the Add card of a group.
 */
export const AddRelationDialog = ({
  entityId,
  entityTitle,
  entityTypeCode,
  types,
  initial,
  editing,
  onClose
}: {
  entityId: string;
  entityTitle: string;
  entityTypeCode: string;
  types: RelationType[];
  initial?: { typeCode: string; direction: RelationOption['direction'] } | undefined;
  editing?: EntityRelation | undefined;
  onClose: () => void;
}) => {
  const structural = useStructuralEdits();
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const options = relationOptions(types, entityTypeCode);
  const [optionKey, setOptionKey] = useState<string | null>(
    editing
      ? `${editing.relation.type_code}:${editing.direction}`
      : initial
        ? `${initial.typeCode}:${initial.direction}`
        : null
  );
  const [otherTypeId, setOtherTypeId] = useState<string | null>(
    editing?.other?.entity_type_id ?? null
  );
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Picked | null>(
    editing ? { id: editing.other_id, title: editing.other_title, typeLabel: '' } : null
  );
  const [fieldDrafts, setFieldDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(editing?.relation.data ?? {}).map(([key, value]) => [key, String(value)])
    )
  );
  const [sortOrder, setSortOrder] = useState(String(editing?.relation.sort_order ?? 0));
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);

  const keyOf = (option: RelationOption) => `${option.type.code}:${option.direction}`;
  const option: RelationOption | undefined = options.find(item => keyOf(item) === optionKey);
  const otherTypes = (entityTypes.data ?? []).filter(
    type => option && (option.otherTypes.length === 0 || option.otherTypes.includes(type.code))
  );
  const otherType =
    otherTypes.find(type => type.id === otherTypeId) ??
    (otherTypes.length === 1 ? otherTypes[0] : undefined);

  const search = useQuery({
    queryKey: ['entities', 'relationTargets', workspace, otherType?.id, q],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: otherType!.id,
        ...(isSearchable(q.trim()) ? { q: q.trim() } : {}),
        limit: 20,
        offset: 0
      }),
    enabled: otherType !== undefined && picked === null
  });
  const candidates = (search.data?.items ?? []).filter(item => item.entity.id !== entityId);

  const create = useMutation({
    mutationFn: async (data: Record<string, number | string | boolean>) => {
      const input = {
        workspace,
        type_code: option!.type.code,
        source_id: option!.direction === 'outgoing' ? entityId : picked!.id,
        target_id: option!.direction === 'outgoing' ? picked!.id : entityId,
        data,
        sort_order: 0
      };
      if (editing) {
        const sort_order = Number(sortOrder);
        if (!Number.isInteger(sort_order)) throw new Error(t('changes.invalidOrder'));
        if (structural)
          await structural.stage({
            kind: 'relation.update',
            entity_id: entityId,
            relation_id: editing.relation.id,
            source_id: editing.relation.source_id,
            target_id: editing.relation.target_id,
            data,
            sort_order
          });
        else await api.relations.update({ workspace, id: editing.relation.id, data, sort_order });
      } else if (structural)
        await structural.stage({
          ...input,
          kind: 'relation.create',
          entity_id: entityId,
          relation_id: crypto.randomUUID()
        });
      else await api.relations.create(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['entities', 'relations', workspace]
      });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!option || picked === null) return;
    const data = relationData(option.type.fields, fieldDrafts);
    if (!data.ok) {
      setMessage(data.message);
      return;
    }
    setMessage(null);
    create.mutate(data.data);
  };

  const otherEnd = option
    ? option.otherTypes.length === 0
      ? t('catalog.anyKindOfRecord')
      : (entityTypes.data ?? [])
          .filter(type => option.otherTypes.includes(type.code))
          .map(type => type.label)
          .join(' or ')
    : null;
  const problem = message ?? (error === null ? null : errorMessage(error));

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <span className={styles.eyebrow}>{entityTitle}</span>
          <DialogTitle>
            {editing ? t('changes.editRelation') : t('catalog.addRelation')}
          </DialogTitle>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {options.length === 0 && <p>{t('catalog.noRelationTypeAllowsThis')}</p>}
            <Field>
              <FieldLabel>{t('catalog.thisRecordIs')}</FieldLabel>
              <Select
                items={options.map(item => ({
                  value: keyOf(item),
                  label: `${item.label} (${item.type.label})`
                }))}
                value={optionKey}
                disabled={Boolean(editing)}
                onValueChange={value => {
                  setOptionKey(String(value));
                  setOtherTypeId(null);
                  setPicked(null);
                  setFieldDrafts({});
                  setMessage(null);
                }}
              >
                <SelectTrigger aria-label={t('catalog.relationType')} />
                <SelectContent>
                  {options.map(item => (
                    <SelectItem key={keyOf(item)} value={keyOf(item)}>
                      {item.label} ({item.type.label})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {otherEnd && (
                <span className={styles.hint}>{t('catalog.theOtherRecordIs', { otherEnd })}</span>
              )}
            </Field>
            {option && otherTypes.length > 1 && (
              <Field>
                <FieldLabel>{t('catalog.typeOfTheOtherRecord')}</FieldLabel>
                <Select
                  items={otherTypes.map(type => ({
                    value: type.id,
                    label: type.label
                  }))}
                  value={otherType?.id ?? null}
                  disabled={Boolean(editing)}
                  onValueChange={value => {
                    setOtherTypeId(String(value));
                    setPicked(null);
                  }}
                >
                  <SelectTrigger aria-label={t('catalog.typeOfTheOtherRecord')} />
                  <SelectContent>
                    {otherTypes.map(type => (
                      <SelectItem key={type.id} value={type.id}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {otherType && (
              <Field>
                <FieldLabel>{t('catalog.otherRecord')}</FieldLabel>
                {picked ? (
                  <div className={styles.picked}>
                    <span className={styles.swatch} aria-hidden="true">
                      {picked.title.slice(0, 1).toUpperCase()}
                    </span>
                    <span className={styles.pickedBody}>
                      <span>{picked.title}</span>
                      <span className={styles.hint}>{picked.typeLabel}</span>
                    </span>
                    <button
                      type="button"
                      className={styles.textButton}
                      data-accent=""
                      disabled={Boolean(editing)}
                      onClick={() => setPicked(null)}
                    >
                      {t('common.change')}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className={styles.picker}>
                      <div className={styles.search}>
                        <SearchIcon />
                        <input
                          role="combobox"
                          aria-expanded="true"
                          aria-controls="relation-results"
                          aria-autocomplete="list"
                          aria-label={t('catalog.searchRecords')}
                          placeholder={t('catalog.searchByNameOrId', {
                            otherType: otherType.label
                          })}
                          value={q}
                          onChange={event => setQ(event.target.value)}
                        />
                      </div>
                      <div
                        id="relation-results"
                        role="listbox"
                        aria-label={t('catalog.matchingRecords')}
                        className={styles.results}
                      >
                        {candidates.map(item => (
                          <button
                            key={item.entity.id}
                            type="button"
                            role="option"
                            aria-selected="false"
                            className={styles.result}
                            onClick={() => {
                              setPicked({
                                id: item.entity.id,
                                title: item.title,
                                typeLabel: otherType.label
                              });
                              setMessage(null);
                            }}
                          >
                            <span className={styles.swatch} aria-hidden="true">
                              {item.title.slice(0, 1).toUpperCase()}
                            </span>
                            {item.title}
                            <span className={styles.resultType}>{item.family_label}</span>
                          </button>
                        ))}
                        {!search.isPending && candidates.length === 0 && (
                          <span className={styles.hint}>{t('catalog.noMatchingRecords')}</span>
                        )}
                      </div>
                    </div>
                    <span className={styles.hint}>{t('catalog.thisRecordIsLeftOut')}</span>
                  </>
                )}
              </Field>
            )}
            {option && picked && option.type.fields.length > 0 && (
              <>
                <div className={styles.fieldGrid}>
                  {option.type.fields.map(field => (
                    <Field key={field.key}>
                      <FieldLabel>
                        {field.label}
                        {field.required && <span className={styles.required}> *</span>}
                      </FieldLabel>
                      {field.kind === 'boolean' ? (
                        <Select
                          items={[
                            { value: 'false', label: t('common.no') },
                            { value: 'true', label: t('common.yes') }
                          ]}
                          value={fieldDrafts[field.key] ?? 'false'}
                          onValueChange={value =>
                            setFieldDrafts(current => ({
                              ...current,
                              [field.key]: String(value)
                            }))
                          }
                        >
                          <SelectTrigger aria-label={field.label} />
                          <SelectContent>
                            <SelectItem value="false">{t('common.no')}</SelectItem>
                            <SelectItem value="true">{t('common.yes')}</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          aria-label={field.label}
                          inputMode={field.kind === 'text' ? 'text' : 'decimal'}
                          value={fieldDrafts[field.key] ?? ''}
                          onChange={event =>
                            setFieldDrafts(current => ({
                              ...current,
                              [field.key]: event.target.value
                            }))
                          }
                        />
                      )}
                    </Field>
                  ))}
                </div>
                <span className={styles.hint}>{t('catalog.required')}</span>
              </>
            )}
            {editing && (
              <Field>
                <FieldLabel>{t('changes.relationOrder')}</FieldLabel>
                <Input
                  aria-label={t('changes.relationOrder')}
                  inputMode="numeric"
                  value={sortOrder}
                  onChange={event => setSortOrder(event.target.value)}
                />
              </Field>
            )}
            {problem !== null && (
              <p className={styles.dialogError} role="alert">
                <AlertIcon />
                <span>{problem}</span>
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending || !option || picked === null}>
              {editing
                ? create.isPending
                  ? t('common.saving')
                  : t('common.save')
                : create.isPending
                  ? t('common.adding')
                  : t('catalog.addRelation')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
