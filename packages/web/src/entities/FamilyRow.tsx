import { t } from '../i18n/i18n';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType, Family } from '@hyllahq/api-types/entityTypesContract';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import type { DocumentRequirement, Requirement } from '@hyllahq/api-types/requirementsContract';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import type { MigrationReport } from '@hyllahq/api-types/variantDefinitionsContract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/apiClient';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { PageHeader } from '../routes/PageHeader';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { AddAttributesDialog } from './AddAttributesDialog';
import { DocumentRequirementsEditor } from './DocumentRequirementsEditor';
import { documentsChanged, effectiveGroupIds, hasRequirement } from './entityTypeDraft';
import {
  effectiveFamilyQuery,
  familyDocumentsQuery,
  familyRequirementsQuery,
  variantDefinitionsQuery
} from './entityTypeQueries';
import { isAxis, levelOf, type Levels, sameLevels, setAttributeLevel } from './variantLevelsDraft';
import { VariantLevels } from './VariantLevels';
import levelStyles from './VariantLevels.module.css';
import { VariantMigrationDialog } from './VariantMigrationDialog';
import { RequirementsEditor } from './RequirementsEditor';
import styles from './EntityTypesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** One family: its name, groups, variant levels and per-channel requirements, saved together. */
export const FamilyRow = ({
  eyebrow,
  entityType,
  family,
  groups,
  attributes,
  channels,
  canEdit,
  error,
  onError,
  onDeleted
}: {
  eyebrow: string;
  entityType: EntityType;
  family: Family;
  groups: AttributeGroup[];
  attributes: Attribute[];
  channels: { code: string; label: string }[];
  canEdit: boolean;
  /** The last failure, shown in the footer */
  error?: unknown;
  onError: (error: unknown) => void;
  /** Called after the family has been deleted */
  onDeleted?: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const editable = canEdit && entityType.plugin === null;

  // Everything is edited as a draft, and written when the family is saved
  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState<string[] | null>(null);
  const [requirementDraft, setRequirementDraft] = useState<Requirement[] | null>(null);
  const [documentDraft, setDocumentDraft] = useState<DocumentRequirement[] | null>(null);
  const [levelDraft, setLevelDraft] = useState<Levels | null>(null);
  const [adding, setAdding] = useState(false);
  const [report, setReport] = useState<MigrationReport | null>(null);

  const effective = useQuery(effectiveFamilyQuery(workspace, family.id));
  const own = useQuery(familyRequirementsQuery(workspace, family.id));
  const ownDocuments = useQuery(familyDocumentsQuery(workspace, family.id));
  const definitions = useQuery(variantDefinitionsQuery(workspace, family.id));
  const definition = definitions.data?.[0];

  const label = labelDraft ?? family.label;
  const ownGroupIds = groupDraft ?? family.group_ids;
  const groupIds = effectiveGroupIds(entityType.base_group_ids, ownGroupIds);
  const requirements = requirementDraft ?? own.data ?? [];
  const documents = documentDraft ?? ownDocuments.data ?? [];
  const savedLevels: Levels = definition?.levels ?? [];
  const levels = levelDraft ?? savedLevels;

  const familyAttributes = attributes.filter(
    attribute =>
      !attribute.archived &&
      !entityType.hidden_attribute_ids.includes(attribute.id) &&
      attribute.group_ids.some(id => groupIds.includes(id))
  );

  const labelChanged = label.trim() !== '' && label !== family.label;
  const groupsChanged =
    groupDraft !== null && [...groupDraft].sort().join() !== [...family.group_ids].sort().join();
  const savedRequirements = own.data ?? [];
  const requirementsChanged =
    requirementDraft !== null &&
    (requirementDraft.length !== savedRequirements.length ||
      requirementDraft.some(requirement => !hasRequirement(savedRequirements, requirement)));
  const levelsChanged = levelDraft !== null && !sameLevels(levelDraft, savedLevels);
  const documentsDirty = documentsChanged(documentDraft, ownDocuments.data ?? []);
  const dirty =
    labelChanged || groupsChanged || requirementsChanged || documentsDirty || levelsChanged;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['families'] }),
      queryClient.invalidateQueries({ queryKey: ['requirements'] }),
      queryClient.invalidateQueries({ queryKey: ['variantDefinitions'] })
    ]);
  const discard = () => {
    setLabelDraft(null);
    setGroupDraft(null);
    setRequirementDraft(null);
    setDocumentDraft(null);
    setLevelDraft(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (labelChanged || groupsChanged) {
        await api.families.update({
          workspace,
          id: family.id,
          ...(labelChanged && { label }),
          ...(groupsChanged && { group_ids: ownGroupIds })
        });
      }
      if (requirementsChanged) {
        await api.requirements.setForFamily({
          workspace,
          id: family.id,
          requirements
        });
      }
      if (documentsDirty) {
        await api.requirements.setDocumentsForFamily({
          workspace,
          id: family.id,
          requirements: documents
        });
      }
      if (!levelsChanged) return null;
      if (!definition) {
        await api.variantDefinitions.create({
          workspace,
          family_id: family.id,
          code: 'variants',
          label: t('common.variants'),
          levels
        });
        return null;
      }
      // Levels that records use change through a migration, which is previewed first
      const preview = await api.variantDefinitions.previewMigration({
        workspace,
        id: definition.id,
        levels
      });
      if (preview.entity_count > 0) return preview;
      await api.variantDefinitions.update({
        workspace,
        id: definition.id,
        levels
      });
      return null;
    },
    onSuccess: async preview => {
      await refresh();
      if (preview) {
        // The rest is saved; the levels wait for the migration to be applied
        setLabelDraft(null);
        setGroupDraft(null);
        setRequirementDraft(null);
        setDocumentDraft(null);
        setReport(preview);
      } else {
        discard();
      }
    },
    onError
  });
  const applyMigration = useMutation({
    mutationFn: (discardMisplaced: boolean) =>
      api.variantDefinitions.applyMigration({
        workspace,
        id: definition?.id ?? '',
        levels,
        discard_misplaced_values: discardMisplaced
      }),
    onSuccess: async result => {
      if (!result.applied) return setReport(result);
      await refresh();
      setReport(null);
      discard();
    },
    onError
  });
  const levelName = (index: number) => {
    if (index === 0) return t('entities.root');
    const axes = levels[index - 1]?.axes ?? [];
    return axes
      .map(id => attributes.find(attribute => attribute.id === id)?.label ?? id)
      .join(', ');
  };
  const remove = useMutation({
    mutationFn: () => api.families.delete({ workspace, id: family.id }),
    onSuccess: async () => {
      await refresh();
      onDeleted?.();
    },
    onError
  });

  return (
    <div className={styles.family}>
      <PageHeader
        eyebrow={eyebrow}
        title={label.trim() === '' ? family.label : label}
        subtitle={
          <>
            <code>{family.code}</code>
            {family.is_default && t('entities.default')}
          </>
        }
      >
        {editable && (
          <>
            <Button type="button" variant="outline" tone="neutral" onClick={() => setAdding(true)}>
              {t('entities.selectAttributeGroups')}
            </Button>
            {!family.is_default && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="outline"
                      tone="neutral"
                      aria-label={t('common.moreActions')}
                      disabled={remove.isPending}
                    />
                  }
                >
                  <MoreIcon />
                </MenuTrigger>
                <MenuContent align="end">
                  <MenuItem
                    tone="danger"
                    icon={<TrashIcon />}
                    onClick={() => {
                      if (window.confirm(t('entities.deleteFamily', { family: family.label })))
                        remove.mutate();
                    }}
                  >
                    {t('entities.deleteFamily')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            )}
          </>
        )}
      </PageHeader>
      {family.warnings?.map(warning => (
        <p key={warning} className={styles.muted}>
          {warning}
        </p>
      ))}
      <div className={styles.identity}>
        <Field disabled={!editable || save.isPending}>
          <FieldLabel>{t('common.name')}</FieldLabel>
          <Input
            value={label}
            aria-label={t('common.name')}
            onChange={event => setLabelDraft(event.target.value)}
          />
        </Field>
      </div>
      <section aria-label={t('entities.variantLevels')} className={styles.section}>
        <VariantLevels
          levels={levels}
          attributes={familyAttributes}
          editable={editable}
          onChange={setLevelDraft}
        />
      </section>
      <section aria-label={t('entities.attributesAndRequirements')} className={styles.section}>
        <RequirementsEditor
          attributes={familyAttributes}
          groups={groups.filter(group => groupIds.includes(group.id))}
          channels={channels}
          value={requirements}
          inherited={(effective.data?.requirements ?? []).filter(r => r.inherited)}
          editable={canEdit && entityType.plugin === null}
          extraColumns={[
            {
              header: 'Type',
              render: attribute => <span className={levelStyles.typeColumn}>{attribute.type}</span>
            },
            {
              header: t('entities.setOnLevel'),
              render: attribute =>
                isAxis(levels, attribute.id) || !editable ? (
                  <span className={levelStyles.axis}>
                    {levelName(levelOf(levels, attribute.id))}
                    {isAxis(levels, attribute.id) && t('entities.axis')}
                  </span>
                ) : (
                  <Select
                    items={[0, ...levels.map((_, index) => index + 1)].map(level => ({
                      value: String(level),
                      label: levelName(level)
                    }))}
                    value={String(levelOf(levels, attribute.id))}
                    onValueChange={value =>
                      setLevelDraft(setAttributeLevel(levels, attribute.id, Number(value)))
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={t('entities.levelOf', { attribute: attribute.label })}
                      placeholder={t('entities.root')}
                    />
                    <SelectContent>
                      {[0, ...levels.map((_, index) => index + 1)].map(level => (
                        <SelectItem key={level} value={String(level)}>
                          {levelName(level)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
            }
          ]}
          onChange={setRequirementDraft}
        />
      </section>
      <section aria-label={t('entities.requiredDocuments')} className={styles.section}>
        <DocumentRequirementsEditor
          assetRoles={entityType.asset_roles}
          channels={channels}
          value={documents}
          inherited={(effective.data?.document_requirements ?? []).filter(r => r.inherited)}
          editable={canEdit && entityType.plugin === null}
          onChange={setDocumentDraft}
        />
      </section>
      {editable && (
        <footer className={styles.footer}>
          <div className={styles.footerSummary}>
            {error ? (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            ) : null}
          </div>
          {dirty && (
            <Button type="button" variant="ghost" tone="neutral" onClick={discard}>
              {t('common.discard')}
            </Button>
          )}
          <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {t('entities.saveFamily')}
          </Button>
        </footer>
      )}
      {adding && (
        <AddAttributesDialog
          groups={groups}
          value={groupIds}
          lockedIds={entityType.base_group_ids}
          onApply={ids => setGroupDraft(ids.filter(id => !entityType.base_group_ids.includes(id)))}
          onClose={() => setAdding(false)}
        />
      )}
      {report && (
        <VariantMigrationDialog
          report={report}
          pending={applyMigration.isPending}
          onApply={discardValues => applyMigration.mutate(discardValues)}
          onClose={() => setReport(null)}
        />
      )}
    </div>
  );
};
