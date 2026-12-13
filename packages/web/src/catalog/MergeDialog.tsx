import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { MergeChoice, MergePreview, MergeSide } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Radio, RadioGroup } from '@hyllahq/components/RadioGroup';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { formatValue } from '../audit/auditDiff';
import { api } from '../lib/apiClient';
import { useQuickSearch } from '../search/quickSearchQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTreeQuery } from './entityDetailQueries';
import styles from './MergeDialog.module.css';
import { axisOptions, variantLabel } from './variantTree';

type Choices = Record<string, MergeSide>;

const counted = (count: number, one: string, many: string) =>
  count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];

const summaryLines = (summary: MergePreview['summary']) => [
  ...counted(summary.merged_variants, 'variant merged', 'variants merged'),
  ...counted(summary.moved_variants, 'variant moved', 'variants moved'),
  ...counted(summary.values, 'value moved', 'values moved'),
  ...counted(summary.identifiers, 'external identifier', 'external identifiers'),
  ...counted(summary.relations, 'relation', 'relations'),
  ...counted(summary.assets, 'asset link', 'asset links'),
  ...counted(summary.categories, 'category', 'categories'),
  ...counted(summary.catalogs, 'catalog', 'catalogs'),
  ...counted(summary.references, 'reference from another record', 'references from other records')
];

/** A side of a choice as text: the asset's name, option labels, or the value itself. */
const shown = (choice: MergeChoice, value: unknown, attribute: Attribute | undefined) => {
  if (choice.kind === 'asset') return (value as { name: string }).name;
  const options = axisOptions(attribute);
  const labelOf = (item: unknown) =>
    options?.find(option => option.code === item)?.label ?? formatValue(item);
  return Array.isArray(value) ? value.map(labelOf).join(', ') : labelOf(value);
};

/** Picks the record that the one being viewed is the same as. */
const RecordPicker = ({
  entityTypeId,
  entityId,
  onPick
}: {
  entityTypeId: string;
  entityId: string;
  onPick: (record: { id: string; title: string }) => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const search = useQuickSearch(workspace, text, true);
  const items = search.items.filter(
    item => item.entity_type_id === entityTypeId && !item.variant && item.id !== entityId
  );
  return (
    <>
      <Field>
        <FieldLabel>Find the other record</FieldLabel>
        <Input
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder="Name, identifier or id"
          value={text}
          onChange={event => setText(event.target.value)}
          // Enter must not submit the dialog's form
          onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
        />
      </Field>
      <ul className={styles.results} aria-label="Matching records">
        {items.map(item => (
          <li key={item.id}>
            <button type="button" className={styles.result} onClick={() => onPick(item)}>
              <span>{item.title}</span>
              <span className={styles.muted}>
                {item.match.label}: {item.match.text}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className={styles.muted} role="status">
        {search.failed
          ? 'The search failed.'
          : text !== '' && !search.searching && items.length === 0
            ? 'No other record matches.'
            : ''}
      </p>
    </>
  );
};

/**
 * Merges two records that describe the same thing: pick the other one and which survives, choose
 * between the values they disagree about, and confirm.
 */
export const MergeDialog = ({
  entityTypeId,
  entityId,
  title,
  attributes,
  onClose
}: {
  entityTypeId: string;
  entityId: string;
  title: string;
  attributes: Attribute[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [other, setOther] = useState<{ id: string; title: string } | null>(null);
  // Whether the record being viewed is the one that survives
  const [swapped, setSwapped] = useState(false);
  const [choices, setChoices] = useState<Choices>({});

  const current = { id: entityId, title };
  const survivor = swapped ? current : other;
  const merged = swapped ? other : current;

  const preview = useQuery({
    queryKey: ['merge-preview', workspace, merged?.id, survivor?.id],
    queryFn: () =>
      api.entities.mergePreview({ workspace, id: merged?.id ?? '', into: survivor?.id ?? '' }),
    enabled: other !== null,
    gcTime: 0,
    retry: false
  });
  const tree = useQuery({
    ...entityTreeQuery(workspace, survivor?.id ?? ''),
    enabled: other !== null
  });

  const merge = useMutation({
    mutationFn: ({ id, into, revision }: { id: string; into: string; revision: string }) =>
      api.entities.merge({ workspace, id, into, revision, choices }),
    onSuccess: async result => {
      onClose();
      await navigate({
        to: '/$workspace/catalog/$entityTypeId/$entityId',
        params: { workspace, entityTypeId, entityId: result.id }
      });
      await queryClient.invalidateQueries();
    },
    // The records may have changed since they were compared
    onError: () => preview.refetch()
  });

  const startOver = () => {
    setChoices({});
    merge.reset();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (merged === null || survivor === null || !preview.data) return;
    merge.mutate({ id: merged.id, into: survivor.id, revision: preview.data.revision });
  };

  const pickAll = (side: MergeSide) =>
    setChoices(Object.fromEntries((preview.data?.choices ?? []).map(item => [item.key, side])));

  const legendOf = (choice: MergeChoice) => {
    const items = tree.data?.items ?? [];
    const variant = items.find(item => item.id === choice.entity_id);
    const what =
      choice.kind === 'asset'
        ? `Asset in the role ${choice.role}`
        : (attributes.find(attribute => attribute.id === choice.attribute_id)?.label ??
          String(choice.attribute_id));
    const where = [
      variant && variant.level > 0 ? variantLabel(variant, items, attributes) : '',
      choice.locale === '*' ? '' : choice.locale,
      choice.channel === '*' ? '' : choice.channel
    ].filter(part => part !== '');
    return where.length === 0 ? what : `${what} (${where.join(', ')})`;
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Merge records</DialogTitle>
          <DialogDescription>
            Combine two records that describe the same thing. One survives; the other’s variants,
            history and links move to it, and its address leads there. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {other === null ? (
              <RecordPicker entityTypeId={entityTypeId} entityId={entityId} onPick={setOther} />
            ) : (
              <>
                <dl className={styles.pair}>
                  <dt>Goes away</dt>
                  <dd>{merged?.title}</dd>
                  <dt>Survives</dt>
                  <dd>{survivor?.title}</dd>
                </dl>
                <div className={styles.buttons}>
                  <Button
                    type="button"
                    variant="outline"
                    tone="neutral"
                    onClick={() => {
                      setSwapped(!swapped);
                      startOver();
                    }}
                  >
                    Swap
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    onClick={() => {
                      setOther(null);
                      startOver();
                    }}
                  >
                    Pick another record
                  </Button>
                </div>
              </>
            )}

            {other !== null && preview.isFetching && !preview.data && (
              <p className={styles.muted} role="status">
                Comparing…
              </p>
            )}
            {other !== null && preview.isError && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(preview.error)}
              </p>
            )}

            {other !== null && preview.data && (
              <>
                {preview.data.choices.length > 0 && (
                  <>
                    <div className={styles.buttons}>
                      <span className={styles.heading}>Pick what to keep</span>
                      <Button
                        type="button"
                        variant="ghost"
                        tone="neutral"
                        onClick={() => pickAll('survivor')}
                      >
                        All from the survivor
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        tone="neutral"
                        onClick={() => pickAll('merged')}
                      >
                        All from the other
                      </Button>
                    </div>
                    {preview.data.choices.map(choice => {
                      const attribute = attributes.find(item => item.id === choice.attribute_id);
                      return (
                        <fieldset key={choice.key} className={styles.choice}>
                          <legend>{legendOf(choice)}</legend>
                          <RadioGroup
                            aria-label={legendOf(choice)}
                            value={choices[choice.key] ?? 'survivor'}
                            onValueChange={side =>
                              setChoices(previous => ({
                                ...previous,
                                [choice.key]: side as MergeSide
                              }))
                            }
                          >
                            <Radio value="survivor">
                              {shown(choice, choice.survivor_value, attribute)}
                              <span className={styles.muted}> · survivor</span>
                            </Radio>
                            <Radio value="merged">
                              {shown(choice, choice.merged_value, attribute)}
                              <span className={styles.muted}> · other</span>
                            </Radio>
                          </RadioGroup>
                        </fieldset>
                      );
                    })}
                  </>
                )}
                {summaryLines(preview.data.summary).length > 0 && (
                  <section>
                    <h3 className={styles.heading}>What moves</h3>
                    <ul>
                      {summaryLines(preview.data.summary).map(line => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {preview.data.dropped.length > 0 && (
                  <section>
                    <h3 className={styles.heading}>Left behind</h3>
                    <ul>
                      {[...new Set(preview.data.dropped)].map(line => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {preview.data.warnings.map(warning => (
                  <p key={warning} className={styles.warning}>
                    {warning}
                  </p>
                ))}
              </>
            )}
            {merge.isError && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(merge.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              tone="danger"
              disabled={other === null || !preview.data || preview.isFetching || merge.isPending}
            >
              {merge.isPending ? 'Merging…' : 'Merge records'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
