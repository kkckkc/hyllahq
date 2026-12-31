import {
  type Catalog,
  type CatalogException,
  MAX_CATALOG_EXCEPTIONS
} from '@hyllahq/api-types/catalogsContract';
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
import { newRuleDraft, type RuleDraft } from '../categories/ruleDraft';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { Note } from '../lib/Note';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CatalogMatches } from './CatalogMatches';
import { catalogCriteriaOf, draftsOf, exceptionChanges, shownExceptions } from './catalogDraft';
import { catalogExceptionsQuery, catalogPreviewQuery } from './catalogQueries';
import { TypedConditions } from './TypedConditions';

const NONE: CatalogException[] = [];

/** Creates a catalog, perhaps like another, or changes what fills an existing one. */
export const CatalogDialog = ({
  catalog,
  copied = null,
  onCreated,
  onClose
}: {
  /** Null to create a new catalog */
  catalog: Catalog | null;
  /** What a new one starts as: its conditions and its market */
  copied?: Catalog | null;
  /** Called with the code of a new one, once it is there */
  onCreated?: (code: string) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const source = catalog ?? copied;
  const [label, setLabel] = useState(catalog?.label ?? '');
  const { code, setCode, locked } = useCodeDraft(label, catalog?.code);
  const [kind, setKind] = useState<Kind>(source?.criteria ? 'smart' : 'manual');
  const [changed, setDrafts] = useState<RuleDraft[] | null>(
    source?.criteria ? draftsOf(source.criteria) : null
  );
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
  const save = useMutation({
    mutationFn: () => {
      const filled = { criteria: smart ? criteria : null, exceptions: smart ? changes : [] };
      return catalog
        ? api.catalogs.update({ workspace, catalog: catalog.code, ...filled })
        : api.catalogs.create({
            workspace,
            code,
            label,
            ...(copied && {
              country: copied.country,
              size_system: copied.size_system,
              locale_codes: copied.locale_codes,
              currency_codes: copied.currency_codes
            }),
            ...filled
          });
    },
    onSuccess: async saved => {
      // Which catalogs a record is in also decides what is asked of it, and who sees it
      await Promise.all(
        [['catalogs'], ['entities'], ['completeness'], ['history', workspace]].map(queryKey =>
          queryClient.invalidateQueries({ queryKey })
        )
      );
      onClose();
      if (!catalog) onCreated?.(saved.code);
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <CategoryDialogHeader
          title={
            catalog
              ? t('catalogs.rules')
              : copied
                ? t('catalogs.copyOf', { catalog: copied.label })
                : t('catalogs.newCatalog')
          }
          description={
            catalog
              ? t('catalogs.rulesText', { catalog: catalog.label })
              : t('catalogs.aCatalogGroupsAnAssortment')
          }
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.split}>
            <div className={styles.setup}>
              {!catalog && (
                <>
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
                </>
              )}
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
                  <TypedConditions
                    drafts={drafts}
                    found={preview?.types}
                    hint={t('catalogs.otherTypes')}
                    onChange={setDrafts}
                  />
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
              {!catalog && <Note>{t('catalogs.createNext')}</Note>}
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
              {catalog ? t('catalogs.saveRules') : t('catalogs.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
