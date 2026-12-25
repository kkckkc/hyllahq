import { t } from '../i18n/i18n';
import type { QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import type { DocumentRequirement, Requirement } from '@hyllahq/api-types/requirementsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import { Button } from '@hyllahq/components/Button';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CriteriaEditor } from '../quality/CriteriaEditor';
import { criteriaChanged, criteriaChanges } from '../quality/criteriaDraft';
import { criteriaQuery } from '../quality/qualityQueries';
import { PageHeader } from '../routes/PageHeader';
import { AddAttributesDialog } from './AddAttributesDialog';
import { AssetRolesEditor } from './AssetRolesEditor';
import { DisallowedAssetLinks } from './DisallowedAssetLinks';
import { EntityTypeIconField } from './EntityTypeIconField';
import { DocumentRequirementsEditor } from './DocumentRequirementsEditor';
import type { PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import { documentsChanged, hasRequirement } from './entityTypeDraft';
import {
  identifierTypeChanges,
  identifierTypesChanged,
  samePrimaryIdentifier,
  type IdentifierTypeRow
} from './identifierTypesDraft';
import {
  channelsQuery,
  identifierTypesQuery,
  entityTypesQuery,
  typeDocumentsQuery,
  typeRequirementsQuery
} from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { assetRolesChanged } from './typeAssetRolesDraft';
import { IdentifierTypesEditor } from './IdentifierTypesEditor';
import { PrimaryIdentifierField } from './PrimaryIdentifierField';
import { TitleAttributeField } from './TitleAttributeField';
import { RequirementsEditor } from './RequirementsEditor';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * One entity type: its name, base groups and the attributes every family must have per channel.
 * Changes are kept as a draft and written when the type is saved.
 */
export const EntityTypeEditor = ({
  entityType,
  groups,
  canEdit,
  onNewFamily
}: {
  entityType: EntityType;
  groups: AttributeGroup[];
  canEdit: boolean;
  onNewFamily: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const saved = useQuery(typeRequirementsQuery(workspace, entityType.id));
  const savedDocuments = useQuery(typeDocumentsQuery(workspace, entityType.id));
  const assetRoles = useQuery(assetRolesQuery(workspace));
  const savedIdentifierTypes = useQuery(identifierTypesQuery(workspace, entityType.id));
  const savedCriteria = useQuery(criteriaQuery(workspace, entityType.id));
  const toasts = useToast();
  const editable = canEdit && entityType.plugin === null;

  const displayId = useId();
  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [iconDraft, setIconDraft] = useState<EntityTypeIconId | null>();
  const [groupDraft, setGroupDraft] = useState<string[] | null>(null);
  const [requirementDraft, setRequirementDraft] = useState<Requirement[] | null>(null);
  const [documentDraft, setDocumentDraft] = useState<DocumentRequirement[] | null>(null);
  const [assetRolesDraft, setAssetRolesDraft] = useState<TypeAssetRoles>();
  const [categorizedDraft, setCategorizedDraft] = useState<boolean>();
  const [identifierTypesDraft, setIdentifierTypesDraft] = useState<IdentifierTypeRow[] | null>(
    null
  );
  const [titleDraft, setTitleDraft] = useState<string | null>();
  const [primaryDraft, setPrimaryDraft] = useState<PrimaryIdentifier | null>();
  const [criteriaDraft, setCriteriaDraft] = useState<QualityCriterion[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const label = labelDraft ?? entityType.label;
  const icon = iconDraft === undefined ? entityType.icon : iconDraft;
  const groupIds = groupDraft ?? entityType.base_group_ids;
  const requirements = requirementDraft ?? saved.data ?? [];
  const acceptedRoles = assetRolesDraft === undefined ? entityType.asset_roles : assetRolesDraft;
  // A document is no longer required in a role that stops being accepted
  const documentRoles = new Set(
    narrowRoles(assetRoles.data ?? [], acceptedRoles).flatMap(role =>
      role.kinds.includes('document') ? [role.code] : []
    )
  );
  const documents = (documentDraft ?? savedDocuments.data ?? []).filter(({ role_code }) =>
    documentRoles.has(role_code)
  );

  const savedIdentifierRows = savedIdentifierTypes.data ?? [];
  const identifierTypes = identifierTypesDraft ?? savedIdentifierRows;
  const identifierTypesDirty = identifierTypesChanged(savedIdentifierRows, identifierTypesDraft);
  const savedCriteriaList = savedCriteria.data ?? [];
  const criteria = criteriaDraft ?? savedCriteriaList;
  const criteriaDirty = criteriaChanged(savedCriteriaList, criteriaDraft);
  const titleAttributeId = titleDraft === undefined ? entityType.title_attribute_id : titleDraft;
  const titleChanged = titleAttributeId !== entityType.title_attribute_id;
  const primaryIdentifier =
    primaryDraft === undefined ? entityType.primary_identifier : primaryDraft;
  const primaryChanged = !samePrimaryIdentifier(primaryIdentifier, entityType.primary_identifier);
  const savedRequirements = saved.data ?? [];
  const labelChanged = label.trim() !== '' && label !== entityType.label;
  const iconChanged = icon !== entityType.icon;
  const groupsChanged =
    groupDraft !== null &&
    [...groupDraft].sort().join() !== [...entityType.base_group_ids].sort().join();
  const requirementsChanged =
    requirementDraft !== null &&
    (requirementDraft.length !== savedRequirements.length ||
      requirementDraft.some(requirement => !hasRequirement(savedRequirements, requirement)));
  const documentsDirty = documentsChanged(documentDraft, savedDocuments.data ?? []);
  const assetRolesDirty = assetRolesChanged(
    assetRolesDraft,
    entityType.asset_roles,
    assetRoles.data ?? []
  );
  const canBeCategorized = categorizedDraft ?? entityType.can_be_categorized;
  const categorizedChanged = canBeCategorized !== entityType.can_be_categorized;
  const dirty =
    categorizedChanged ||
    assetRolesDirty ||
    labelChanged ||
    iconChanged ||
    groupsChanged ||
    requirementsChanged ||
    documentsDirty ||
    identifierTypesDirty ||
    titleChanged ||
    primaryChanged ||
    criteriaDirty;

  const discard = () => {
    setLabelDraft(null);
    setIconDraft(undefined);
    setGroupDraft(null);
    setRequirementDraft(null);
    setDocumentDraft(null);
    setIdentifierTypesDraft(null);
    setCriteriaDraft(null);
    setTitleDraft(undefined);
    setPrimaryDraft(undefined);
    setAssetRolesDraft(undefined);
    setCategorizedDraft(undefined);
    setError(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (labelChanged || iconChanged || groupsChanged || assetRolesDirty || categorizedChanged) {
        const updated = await api.entityTypes.update({
          workspace,
          id: entityType.id,
          ...(labelChanged && { label }),
          ...(iconChanged && { icon }),
          ...(groupsChanged && { base_group_ids: groupIds }),
          ...(assetRolesDirty && { asset_roles: acceptedRoles }),
          ...(categorizedChanged && { can_be_categorized: canBeCategorized })
        });
        if (updated.warnings) {
          toasts.add({
            title: t('entities.savedWithNotes'),
            description: updated.warnings.join('. ')
          });
        }
        await queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey });
      }
      if (requirementsChanged) {
        await api.requirements.setForEntityType({
          workspace,
          id: entityType.id,
          requirements
        });
      }
      if (documentsDirty) {
        await api.requirements.setDocumentsForEntityType({
          workspace,
          id: entityType.id,
          requirements: documents
        });
      }
      const changes = identifierTypeChanges(savedIdentifierRows, identifierTypesDraft);
      const input = { workspace, entity_type_id: entityType.id };
      for (const type of changes.create) await api.identifierTypes.create({ ...input, ...type });
      for (const type of changes.update) await api.identifierTypes.update({ ...input, ...type });
      if (titleChanged) {
        await api.entityTypes.setTitleAttribute({
          workspace,
          id: entityType.id,
          title_attribute_id: titleAttributeId
        });
      }
      // After the types it can name, and before the removal of one it names no more
      if (primaryChanged) {
        await api.entityTypes.setPrimaryIdentifier({
          workspace,
          id: entityType.id,
          primary_identifier: primaryIdentifier
        });
      }
      for (const code of changes.remove) await api.identifierTypes.delete({ ...input, code });
      const criterionChanges = criteriaChanges(savedCriteriaList, criteriaDraft);
      for (const criterion of criterionChanges.create) {
        await api.quality.createCriterion({ workspace, entity_type_id: entityType.id, criterion });
      }
      for (const { id, criterion } of criterionChanges.update) {
        await api.quality.updateCriterion({ workspace, id, criterion });
      }
      for (const id of criterionChanges.remove)
        await api.quality.deleteCriterion({ workspace, id });
    },
    onSuccess: async () => {
      await Promise.all(
        ['families', 'requirements', 'entityAssets', 'disallowedLinks', 'completeness'].map(key =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      );
      // Nearly every page shows titles
      if (titleChanged) await queryClient.invalidateQueries();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['quality', workspace] }),
        queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey }),
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
        queryClient.invalidateQueries({
          queryKey: identifierTypesQuery(workspace, entityType.id).queryKey
        })
      ]);
      discard();
    },
    onError: setError
  });

  const failure = error ?? saved.error;
  return (
    <div className={styles.family}>
      <Tabs defaultValue="general" className={styles.tabs}>
        <section className={styles.hero}>
          <PageHeader
            eyebrow={t('common.entityType')}
            title={label.trim() === '' ? entityType.label : label}
            subtitle={
              <>
                <code>{entityType.code}</code> · {entityType.plugin ?? t('entities.custom')}
              </>
            }
          >
            {editable && (
              <Button type="button" variant="outline" tone="neutral" onClick={onNewFamily}>
                {t('entities.newFamily')}
              </Button>
            )}
          </PageHeader>
          <TabsList className={styles.tabList}>
            <Tab value="general">{t('entities.tabGeneral')}</Tab>
            <Tab value="attributes">{t('common.attributes')}</Tab>
            <Tab value="assets">{t('common.assets')}</Tab>
            <Tab value="quality">{t('common.quality')}</Tab>
          </TabsList>
        </section>
        {entityType.plugin !== null && (
          <p className={styles.muted}>
            {t('entities.thisTypeComesFromThe', { plugin: entityType.plugin })}
          </p>
        )}
        {entityType.warnings?.map(warning => (
          <p key={warning} className={styles.muted}>
            {warning}
          </p>
        ))}
        <TabsPanel value="general" className={styles.tabPanel}>
          <div className={styles.identity}>
            <Field disabled={!editable || save.isPending}>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                value={label}
                aria-label={t('common.name')}
                onChange={event => setLabelDraft(event.target.value)}
              />
            </Field>
            <EntityTypeIconField
              icon={icon}
              onChange={setIconDraft}
              disabled={!editable || save.isPending}
            />
          </div>
          <Switch
            size="sm"
            description={t('entities.canBeCategorizedHint')}
            checked={canBeCategorized}
            onCheckedChange={checked => setCategorizedDraft(checked)}
            disabled={!editable || save.isPending}
          >
            {t('entities.canBeCategorized')}
          </Switch>
          {/* None of these is part of the type as a plugin gives it, so a plugin's type can have them too */}
          <section aria-labelledby={displayId} className={styles.section}>
            <h2 id={displayId} className={styles.sectionTitle}>
              {t('entities.recordDisplay')}
            </h2>
            <div className={styles.identity}>
              <TitleAttributeField
                entityType={entityType}
                value={titleAttributeId}
                disabled={save.isPending}
                editable={canEdit}
                onChange={setTitleDraft}
              />
              <PrimaryIdentifierField
                entityType={entityType}
                value={primaryIdentifier}
                identifierTypes={identifierTypes}
                disabled={save.isPending}
                editable={canEdit}
                onChange={setPrimaryDraft}
              />
            </div>
          </section>
          <IdentifierTypesEditor
            entityTypeId={entityType.id}
            value={identifierTypes}
            error={savedIdentifierTypes.error}
            editable={canEdit}
            onChange={types => {
              setIdentifierTypesDraft(types);
              if (
                primaryIdentifier?.kind === 'identifier_type' &&
                !types.some(type => type.code === primaryIdentifier.code)
              ) {
                setPrimaryDraft(null);
              }
            }}
          />
        </TabsPanel>
        <TabsPanel value="attributes" className={styles.tabPanel}>
          <section aria-label={t('entities.requiredInEveryFamilyPer')} className={styles.section}>
            <div className={styles.panelHead}>
              <p className={styles.muted}>{t('entities.everyFamilyIncludesTheAttributes')}</p>
              {editable && (
                <Button
                  type="button"
                  variant="outline"
                  tone="neutral"
                  size="sm"
                  onClick={() => setAdding(true)}
                >
                  {t('entities.selectAttributeGroups')}
                </Button>
              )}
            </div>
            <RequirementsEditor
              attributes={(attributes.data ?? []).filter(
                attribute =>
                  !attribute.archived && attribute.group_ids.some(id => groupIds.includes(id))
              )}
              groups={groups.filter(group => groupIds.includes(group.id))}
              channels={channels.data ?? []}
              value={requirements}
              editable={editable}
              onChange={setRequirementDraft}
            />
          </section>
        </TabsPanel>
        <TabsPanel value="assets" className={styles.tabPanel}>
          <section aria-label={t('common.assetRoles')} className={styles.section}>
            <p className={styles.muted}>{t('entities.assetRolesHint')}</p>
            <AssetRolesEditor
              roles={assetRoles.data ?? []}
              value={acceptedRoles}
              editable={editable && assetRoles.data !== undefined}
              onChange={setAssetRolesDraft}
            />
          </section>
          <DisallowedAssetLinks entityTypeId={entityType.id} roles={assetRoles.data ?? []} />
          <section aria-label={t('entities.requiredDocuments')} className={styles.section}>
            <p className={styles.muted}>{t('entities.requiredDocumentsHint')}</p>
            <DocumentRequirementsEditor
              assetRoles={acceptedRoles}
              channels={channels.data ?? []}
              value={documents}
              editable={editable}
              onChange={setDocumentDraft}
            />
          </section>
        </TabsPanel>
        <TabsPanel value="quality" className={styles.tabPanel}>
          <CriteriaEditor
            entityTypeId={entityType.id}
            value={criteria}
            error={savedCriteria.error}
            editable={canEdit}
            onChange={setCriteriaDraft}
          />
        </TabsPanel>
      </Tabs>
      {canEdit && (
        <footer className={styles.footer}>
          <div className={styles.footerSummary}>
            {failure && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(failure)}
              </p>
            )}
          </div>
          {dirty && (
            <Button type="button" variant="ghost" tone="neutral" onClick={discard}>
              {t('common.discard')}
            </Button>
          )}
          <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {t('entities.saveEntityType')}
          </Button>
        </footer>
      )}
      {adding && (
        <AddAttributesDialog
          groups={groups}
          value={groupIds}
          lockedIds={[]}
          title={t('entities.selectAttributeGroups')}
          description={t('entities.everyFamilyOfTheType')}
          onApply={setGroupDraft}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
};
