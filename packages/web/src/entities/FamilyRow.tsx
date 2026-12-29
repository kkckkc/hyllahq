import { nameLocales, t } from '../i18n/i18n';
import type { Labels } from '@hyllahq/api-types/modelLabels';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType, Family } from '@hyllahq/api-types/entityTypesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import type { AssetRequirement, Requirement } from '@hyllahq/api-types/requirementsContract';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import type { MigrationReport } from '@hyllahq/api-types/variantDefinitionsContract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/apiClient';
import { mainName, nameInput, namesChanged, namesOf, shownName } from '../locales/labelsDraft';
import { useModelLanguage } from '../locales/localeQueries';
import { LocalizedTextField } from '../locales/LocalizedTextField';
import { PageHeader } from '../routes/PageHeader';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { AddAttributesDialog } from './AddAttributesDialog';
import { AssetRequirementsEditor } from './AssetRequirementsEditor';
import { assetRequirementsChanged } from './assetRequirementsDraft';
import { effectiveGroupIds, hasRequirement, inOrder, sameOrder, toggleId } from './entityTypeDraft';
import {
  effectiveFamilyQuery,
  familyAssetRequirementsQuery,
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
  const [namesDraft, setNamesDraft] = useState<Labels | null>(null);
  const [groupDraft, setGroupDraft] = useState<string[] | null>(null);
  const [hiddenDraft, setHiddenDraft] = useState<string[] | null>(null);
  const [requirementDraft, setRequirementDraft] = useState<Requirement[] | null>(null);
  const [assetDraft, setAssetDraft] = useState<AssetRequirement[] | null>(null);
  const [levelDraft, setLevelDraft] = useState<Levels | null>(null);
  const [adding, setAdding] = useState(false);
  const [report, setReport] = useState<MigrationReport | null>(null);

  const effective = useQuery(effectiveFamilyQuery(workspace, family.id));
  const own = useQuery(familyRequirementsQuery(workspace, family.id));
  const ownAssets = useQuery(familyAssetRequirementsQuery(workspace, family.id));
  const definitions = useQuery(variantDefinitionsQuery(workspace, family.id));
  const definition = definitions.data?.[0];

  const modelLanguage = useModelLanguage();
  const savedNames = namesOf(family);
  const names = namesDraft ?? savedNames;
  const label = mainName(names, modelLanguage ?? null);
  const ownGroupIds = groupDraft ?? family.group_ids;
  const groupIds = effectiveGroupIds(entityType.base_group_ids, ownGroupIds);
  const requirements = requirementDraft ?? own.data ?? [];
  const requiredAssets = assetDraft ?? ownAssets.data ?? [];
  const savedLevels: Levels = definition?.levels ?? [];
  const levels = levelDraft ?? savedLevels;

  const labelChanged = namesDraft !== null && namesChanged(savedNames, namesDraft);
  const nameMissing = labelChanged && label.trim() === '';
  const groupsChanged = !sameOrder(ownGroupIds, family.group_ids);
  // Another order of the same groups leaves the attributes as they are
  const regrouped = !sameOrder([...ownGroupIds].sort(), [...family.group_ids].sort());
  const inGroups = (attribute: Attribute) => attribute.group_ids.some(id => groupIds.includes(id));
  // Taking a group away also forgets what was hidden of it, as the server does
  const hiddenIds = (hiddenDraft ?? family.hidden_attribute_ids).filter(
    hiddenId =>
      !regrouped || attributes.some(attribute => attribute.id === hiddenId && inGroups(attribute))
  );
  const hiddenChanged =
    hiddenDraft !== null &&
    [...hiddenIds].sort().join() !== [...family.hidden_attribute_ids].sort().join();
  const familyAttributes = attributes.filter(
    attribute =>
      !attribute.archived &&
      !entityType.hidden_attribute_ids.includes(attribute.id) &&
      // One hidden before it left the groups stays listed, so that it can be shown again
      (inGroups(attribute) || hiddenIds.includes(attribute.id))
  );
  const savedRequirements = own.data ?? [];
  const requirementsChanged =
    requirementDraft !== null &&
    (requirementDraft.length !== savedRequirements.length ||
      requirementDraft.some(requirement => !hasRequirement(savedRequirements, requirement)));
  const levelsChanged = levelDraft !== null && !sameLevels(levelDraft, savedLevels);
  const assetsDirty = assetRequirementsChanged(assetDraft, ownAssets.data ?? []);
  const dirty =
    labelChanged ||
    groupsChanged ||
    hiddenChanged ||
    requirementsChanged ||
    assetsDirty ||
    levelsChanged;
  const inherited = (effective.data?.requirements ?? []).filter(r => r.inherited);
  // What uses an attribute has to be known before it can be hidden
  const usesLoaded = Boolean(effective.data && own.data && definitions.data);

  /** Why the attribute cannot be hidden in this draft. */
  const usedAs = (attribute: Attribute) => {
    if (attribute.id === entityType.title_attribute_id) return t('entities.titleAttribute');
    const primary = entityType.primary_identifier;
    if (primary?.kind === 'attribute' && primary.attribute_id === attribute.id) {
      return t('entities.primaryIdentifier');
    }
    if ([...inherited, ...requirements].some(r => r.attribute_id === attribute.id)) {
      return t('entities.required');
    }
    // The saved levels count too, as changed levels are saved last and can wait for a migration
    return levelOf(savedLevels, attribute.id) > 0 || levelOf(levels, attribute.id) > 0
      ? t('entities.variantLevels')
      : null;
  };

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['families'] }),
      queryClient.invalidateQueries({ queryKey: ['requirements'] }),
      queryClient.invalidateQueries({ queryKey: ['variantDefinitions'] })
    ]);
  const discard = () => {
    setNamesDraft(null);
    setGroupDraft(null);
    setHiddenDraft(null);
    setRequirementDraft(null);
    setAssetDraft(null);
    setLevelDraft(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (labelChanged || groupsChanged) {
        await api.families.update({
          workspace,
          id: family.id,
          ...(labelChanged && nameInput(names, modelLanguage ?? null)),
          ...(groupsChanged && { group_ids: ownGroupIds })
        });
      }
      const hide = (hidden_attribute_ids: string[]) =>
        api.families.setHiddenAttributes({ workspace, id: family.id, hidden_attribute_ids });
      const stillHidden = family.hidden_attribute_ids.filter(id => hiddenIds.includes(id));
      // Shown before something can use them, and hidden once nothing does any more
      if (hiddenChanged && stillHidden.length < family.hidden_attribute_ids.length) {
        await hide(stillHidden);
      }
      if (requirementsChanged) {
        await api.requirements.setForFamily({
          workspace,
          id: family.id,
          requirements
        });
      }
      if (hiddenChanged && hiddenIds.length > stillHidden.length) await hide(hiddenIds);
      if (assetsDirty) {
        await api.requirements.setAssetsForFamily({
          workspace,
          id: family.id,
          requirements: requiredAssets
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
      // Nearly every page shows attributes, and many the names of families
      if (hiddenChanged || labelChanged) await queryClient.invalidateQueries();
      else await refresh();
      if (preview) {
        // The rest is saved; the levels wait for the migration to be applied
        setNamesDraft(null);
        setGroupDraft(null);
        setHiddenDraft(null);
        setRequirementDraft(null);
        setAssetDraft(null);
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
        title={
          label.trim() === ''
            ? family.label
            : shownName(names, modelLanguage ?? null, nameLocales())
        }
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
        <LocalizedTextField
          label={t('common.name')}
          value={names}
          saved={savedNames}
          disabled={!editable || save.isPending}
          onChange={setNamesDraft}
        />
      </div>
      <section aria-label={t('entities.variantLevels')} className={styles.section}>
        <VariantLevels
          levels={levels}
          attributes={familyAttributes.filter(({ id }) => !hiddenIds.includes(id))}
          editable={editable}
          onChange={setLevelDraft}
        />
      </section>
      <section aria-label={t('entities.attributesAndRequirements')} className={styles.section}>
        {editable && <p className={styles.muted}>{t('entities.hideFamilyAttributesHint')}</p>}
        <RequirementsEditor
          attributes={familyAttributes}
          groups={inOrder(groups, groupIds)}
          channels={channels}
          value={requirements}
          inherited={inherited}
          disabledIds={hiddenIds}
          editable={canEdit && entityType.plugin === null}
          extraColumns={[
            {
              header: t('entities.shown'),
              render: attribute => {
                const hidden = hiddenIds.includes(attribute.id);
                const use = hidden ? null : usedAs(attribute);
                return (
                  <span className={styles.shown}>
                    <Checkbox
                      aria-label={t('entities.isShown', { attribute: attribute.label })}
                      checked={!hidden}
                      disabled={!editable || save.isPending || !usesLoaded || use !== null}
                      onCheckedChange={() => setHiddenDraft(toggleId(hiddenIds, attribute.id))}
                    />
                    {use !== null && <span className={styles.muted}>{use}</span>}
                  </span>
                );
              }
            },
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
                    disabled={hiddenIds.includes(attribute.id)}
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
      <section aria-label={t('entities.requiredAssets')} className={styles.section}>
        <AssetRequirementsEditor
          assetRoles={entityType.asset_roles}
          channels={channels}
          value={requiredAssets}
          inherited={(effective.data?.asset_requirements ?? []).flatMap(
            ({ channel, role_code, kind, inherited: base }) =>
              base === null ? [] : [{ channel, role_code, kind, ...base }]
          )}
          editable={editable && effective.data !== undefined && ownAssets.data !== undefined}
          onChange={setAssetDraft}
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
          <Button
            type="button"
            disabled={!dirty || nameMissing || save.isPending}
            onClick={() => save.mutate()}
          >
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
