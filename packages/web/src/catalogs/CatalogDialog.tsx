import {
  type Catalog,
  type CatalogException,
  MAX_CATALOG_EXCEPTIONS,
  NOT_IN_CATALOGS
} from '@hyllahq/api-types/catalogsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import styles from '../categories/CategoryDialog.module.css';
import {
  CategoryDialogHeader,
  CodeLine,
  DialogField,
  FormError
} from '../categories/CategoryDialogParts';
import {
  CategoryExceptions,
  type CategoryException,
  exceptionIds
} from '../categories/CategoryExceptions';
import { type Kind, KindPicker } from '../categories/KindPicker';
import { RuleConditions } from '../categories/RuleEditor';
import { finishedRows, newRuleDraft, type RuleDraft } from '../categories/ruleDraft';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CatalogMatches } from './CatalogMatches';
import { catalogCriteriaOf, draftsOf, exceptionChanges, shownExceptions } from './catalogDraft';
import { catalogExceptionsQuery, catalogPreviewQuery } from './catalogQueries';

const NONE: CatalogException[] = [];

/** Creates a catalog, or changes the name of an existing one and what fills it. */
export const CatalogDialog = ({
  catalog,
  onClose
}: {
  /** Null to create a new catalog */
  catalog: Catalog | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const [label, setLabel] = useState(catalog?.label ?? '');
  const { code, setCode, locked } = useCodeDraft(label, catalog?.code);
  const [kind, setKind] = useState<Kind>(catalog?.criteria ? 'smart' : 'manual');
  const [changed, setDrafts] = useState<RuleDraft[] | null>(
    catalog?.criteria ? draftsOf(catalog.criteria) : null
  );
  // Counts the removed sections, as the fields of the others start over with their own values
  const [removals, setRemovals] = useState(0);
  const firstType = types[0]?.id;
  const drafts = changed ?? (firstType === undefined ? [] : [newRuleDraft(firstType)]);
  const smart = kind === 'smart';
  const criteria = catalogCriteriaOf(drafts, attributes);

  // Where every change must be proposed, exceptions are made on the record
  const mustPropose = useMustPropose().all;
  const canExcept = useCanSomewhere('data.edit') && !mustPropose;
  const hasSaved = Boolean(catalog?.criteria);
  const loaded = useQuery({
    ...catalogExceptionsQuery(workspace, catalog?.code ?? ''),
    enabled: hasSaved && canExcept
  });
  const saved = shownExceptions(loaded.data?.items ?? NONE);
  const [chosen, setChosen] = useState<CategoryException[] | null>(null);
  const covered = new Set<string | undefined>(drafts.map(draft => draft.entityTypeId));
  const exceptions = (chosen ?? saved).filter(one => covered.has(one.entityTypeId));
  const changes = exceptionChanges(saved, chosen ?? saved, drafts);
  const ready = !hasSaved || !canExcept || loaded.data !== undefined;

  const preview = useQuery({
    ...catalogPreviewQuery(workspace, catalog?.code, criteria, changes),
    enabled: smart && criteria.length > 0
  }).data;
  /** How many records each finished row of a type matches alone */
  const countsOf = (draft: RuleDraft) => {
    const counts = preview?.types.find(one => one.entity_type_id === draft.entityTypeId);
    return new Map(
      finishedRows(draft, attributes).flatMap(({ row }, index) => {
        const count = counts?.condition_counts[index];
        return count === undefined ? [] : [[row.key, count] as const];
      })
    );
  };

  const save = useMutation({
    mutationFn: () => {
      const filled = { label, criteria: smart ? criteria : null, exceptions: smart ? changes : [] };
      return catalog
        ? api.catalogs.update({ workspace, catalog: catalog.code, ...filled })
        : api.catalogs.create({ workspace, code, ...filled });
    },
    onSuccess: async () => {
      // Which catalogs a record is in also decides what is asked of it, and who sees it
      await Promise.all(
        [['catalogs'], ['entities'], ['completeness'], ['history', workspace]].map(queryKey =>
          queryClient.invalidateQueries({ queryKey })
        )
      );
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };
  const free = types.filter(type => !covered.has(type.id));

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <CategoryDialogHeader
          title={catalog ? catalog.label : t('catalogs.newCatalog')}
          description={t('catalogs.aCatalogGroupsAnAssortment')}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.split}>
            <div className={styles.setup}>
              <DialogField label={t('common.name')}>
                {id => (
                  <Input
                    id={id}
                    autoFocus
                    required
                    value={label}
                    onChange={event => setLabel(event.target.value)}
                  />
                )}
              </DialogField>
              <CodeLine code={code} locked={locked} onChange={setCode} />
              <KindPicker
                kind={kind}
                texts={{
                  heading: t('catalogs.howProductsGetIn'),
                  name: t('catalogs.howProductsGetIn'),
                  manual: { title: t('catalogs.byHand'), text: t('catalogs.byHandText') },
                  smart: { title: t('catalogs.byConditions'), text: t('catalogs.byConditionsText') }
                }}
                onChange={setKind}
              />
              {smart && (
                <>
                  {drafts.map((draft, index) => {
                    const type = types.find(one => one.id === draft.entityTypeId);
                    const name = type?.label ?? draft.entityTypeId;
                    return (
                      <section
                        // biome-ignore lint/suspicious/noArrayIndexKey: the type of a section can change
                        key={`${removals}-${index}`}
                        aria-label={t('catalogs.conditionsFor', { type: name })}
                        className={styles.rules}
                      >
                        <RuleConditions
                          draft={draft}
                          types={types.filter(
                            one => one.id === draft.entityTypeId || !covered.has(one.id)
                          )}
                          without={NOT_IN_CATALOGS}
                          counts={countsOf(draft)}
                          onChange={next =>
                            setDrafts(drafts.map((one, at) => (at === index ? next : one)))
                          }
                        />
                        {drafts.length > 1 && (
                          <div>
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              onClick={() => {
                                setDrafts(drafts.filter((_, at) => at !== index));
                                setRemovals(removals + 1);
                              }}
                            >
                              {t('catalogs.removeType', { type: name })}
                            </Button>
                          </div>
                        )}
                      </section>
                    );
                  })}
                  {free[0] && (
                    <div>
                      <Button
                        variant="outline"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDrafts([...drafts, newRuleDraft(free[0]!.id)])}
                      >
                        {t('catalogs.addType')}
                      </Button>
                    </div>
                  )}
                  <p className={styles.muted}>{t('catalogs.otherTypes')}</p>
                  {canExcept && (
                    <CategoryExceptions
                      exceptions={exceptions}
                      appliesTo="records"
                      accepts={item => !item.variant && covered.has(item.entity_type_id)}
                      hint={t('catalogs.exceptionsHint')}
                      full={
                        changes.length >= MAX_CATALOG_EXCEPTIONS
                          ? t('catalogs.exceptionsFull', { max: MAX_CATALOG_EXCEPTIONS })
                          : ''
                      }
                      onChange={next =>
                        setChosen([
                          ...(chosen ?? saved).filter(one => !covered.has(one.entityTypeId)),
                          ...next
                        ])
                      }
                    />
                  )}
                </>
              )}
              <FormError error={save.error} />
            </div>
            <section aria-label={t('categories.matchingProducts')} className={styles.preview}>
              {smart ? (
                ready &&
                criteria.length > 0 && (
                  <CatalogMatches
                    catalog={catalog?.code}
                    criteria={criteria}
                    exceptions={changes}
                    keptOut={new Set(exceptionIds(exceptions, 'exclude'))}
                  />
                )
              ) : (
                <div className={styles.empty}>
                  <span className={styles.muted}>
                    {catalog?.criteria ? t('catalogs.keepsRecords') : t('catalogs.byHandHolds')}
                  </span>
                </div>
              )}
            </section>
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={
                save.isPending ||
                label.trim() === '' ||
                (!catalog && code === '') ||
                (smart && (!ready || criteria.length === 0))
              }
            >
              {catalog ? t('common.save') : t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
