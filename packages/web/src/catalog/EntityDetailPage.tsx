import { StructuralEditContext, useStructuralDraft } from '../changes/structuralEdits';
import { invalidateAssetData } from '../assets/assetCache';
import {
  catalogScope,
  channelScope,
  type ContentScope,
  scopeChoices,
  scopeFromId,
  scopeId,
  sharedScope,
  valueCatalogOf
} from './contentScope';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { setContentContext, useContentContext } from './contentContextPreferences';
import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { GenerateContentDialog, hasContentGeneration } from '../ai/GenerateContentDialog';
import { aiStatusQuery } from '../ai/aiQueries';
import { ExtractDialog } from '../ai/ExtractDialog';
import { statusLabel } from './statusLabel';
import { format, t } from '../i18n/i18n';
import { isUiEditable } from '@hyllahq/api-types/attributeOwnership';
import { ownershipLock } from './valueOwnership';
import type { ContentFocus } from './readinessFix';
import { blockingCount, ReadinessPanel, warningCount } from './ReadinessPanel';
import { readinessQuery } from './readinessQueries';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { type EntityStatus, entityStatuses } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Submenu,
  SubmenuTrigger
} from '@hyllahq/components/Menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../routes/PageHeader';
import { Link, useNavigate } from '@tanstack/react-router';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  attributeGroupsQuery,
  attributesQuery,
  errorMessage
} from '../attributes/attributeQueries';
import { authorize, localesOf } from '@hyllahq/api-types/permissions';
import { compareForTitle } from '@hyllahq/api-types/titleAttribute';
import { useAccess, useCan, useMustPropose } from '../auth/workspaceAccess';
import { entityCatalogsQuery } from './entityClassificationQueries';
import {
  channelsQuery,
  effectiveFamilyQuery,
  entityTypesQuery,
  familiesQuery,
  variantDefinitionsQuery
} from '../entities/entityTypeQueries';
import { itemsFromEdits } from '../changes/changeFormat';
import { entityChangeRequestsQuery } from '../changes/changeRequestQueries';
import { ProposeDialog } from '../changes/ProposeDialog';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { localesQuery } from '../locales/localeQueries';
import { recordProposalsQuery } from '../ai/aiQueries';
import { CommentButton } from '../comments/CommentButton';
import { entityThreadsQuery } from '../comments/commentQueries';
import { CommentsPanel } from '../comments/CommentsPanel';
import { isAtValue, openCount } from '../comments/threadSelection';
import { ArchiveDialog } from './ArchiveDialog';
import { AttributeValueField } from './AttributeValueField';
import styles from './EntityDetailPage.module.css';
import {
  entityQuery,
  entityCandidatesQuery,
  entityTreeQuery,
  entityValuesQuery,
  validationQuery
} from './entityDetailQueries';
import { groupAttributes } from './entityValueGroups';
import { GroupNav, groupElementId, useActiveGroup } from './GroupNav';
import { MergeDialog } from './MergeDialog';
import { MergedRecord } from './MergedRecord';
import { MoveVariantDialog } from './MoveVariantDialog';
import { ClassificationPanel } from './ClassificationPanel';
import { EntityAssetsPanel } from '../assets/EntityAssetsPanel';
import { unlinkedAssets } from '../assets/unusedAssets';
import { useOfferUnusedAssets } from '../assets/useOfferUnusedAssets';
import { entityAssetsQuery } from '../assets/entityAssetQueries';
import { QualityPanel } from '../quality/QualityPanel';
import { HistoryPanel } from './HistoryPanel';
import { type LevelValue, requiredGaps } from './inheritance';
import { InheritancePanel } from './InheritancePanel';
import { VariantsPanel } from './VariantsPanel';
import { displayValue, roleAtLevel } from './levelAttributes';
import { passportsQuery } from '../channels/passportQueries';
import { PassportItemsPanel } from './PassportItemsPanel';
import { signalSummaryQuery } from './signalsQueries';
import { SignalsPanel } from './SignalsPanel';
import { VariantPicker } from './VariantPicker';
import { ancestorsOf, ownerLevel, variantLabel } from './variantTree';
import {
  type CellEdit,
  changeFromDraft,
  draftFromValue,
  editKey,
  sameDraft,
  valueCell
} from './valueDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ValueInspector } from './ValueInspector';
import { shownIdentifier } from './shownIdentifier';

const statusHints: Record<EntityStatus, string> = {
  get draft() {
    return t('catalog.hintDraft');
  },
  get active() {
    return t('catalog.hintActive');
  },
  get archived() {
    return t('catalog.hintArchived');
  }
};

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([candidate]) => candidate !== key));

/** The record's name: the value of its title attribute, or its first text value, key attributes first. */
const recordTitle = (
  attributes: Attribute[],
  titleAttributeId: string | null | undefined,
  values: Map<string, { value: unknown }>,
  fallback: string
) => {
  const candidates = [...attributes]
    .filter(attribute => attribute.type === 'text')
    .sort(compareForTitle(titleAttributeId));
  for (const attribute of candidates) {
    const value = values.get(attribute.id)?.value;
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return fallback;
};

/** One record: its values by attribute group, for a chosen locale and scope. */
export const EntityDetailPage = ({
  entityTypeId,
  entityId,
  tab,
  focus = {},
  comments,
  thread,
  compose = false,
  draftId,
  version
}: {
  entityTypeId: string;
  entityId: string;
  tab:
    | 'content'
    | 'variants'
    | 'inheritance'
    | 'classification'
    | 'assets'
    | 'readiness'
    | 'signals'
    | 'items'
    | 'comments'
    | 'history';
  /** Where the content tab opens, such as from an issue on the Readiness tab. */
  focus?: ContentFocus;
  /** The comment threads shown on the comments tab: `all`, `record` or an attribute id. */
  comments?: string | undefined;
  /** The comment thread to show, such as from the inbox. */
  thread?: string | undefined;
  /** Put the cursor in the new comment, as when `c` is pressed on a field. */
  compose?: boolean;
  draftId?: string | undefined;
  /** The version the history tab shows read-only, in place of the list of versions. */
  version?: number | undefined;
}) => {
  const workspace = useWorkspaceId();
  const entity = useQuery(entityQuery(workspace, entityId));
  const tree = useQuery(entityTreeQuery(workspace, entityId));
  const validation = useQuery(validationQuery(workspace, entityId));
  const candidates = useQuery(entityCandidatesQuery(workspace, entityId));
  const openProposals = useQuery(recordProposalsQuery(workspace, entityId));
  // The field the inspector shows; the first until another is picked
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const assetLinks = useQuery(entityAssetsQuery(workspace, entityId));
  const readiness = useQuery(readinessQuery(workspace, entityId));
  const blocking = blockingCount(readiness.data?.channels ?? []);
  const warnings = warningCount(readiness.data?.channels ?? []);
  const signals = useQuery(signalSummaryQuery(workspace, entityId));
  const passports = useQuery(passportsQuery(workspace));
  const itemPassports = (passports.data ?? []).filter(passport => passport.serial_items);
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const families = useQuery(familiesQuery(workspace, entityTypeId));
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const [generateOpen, setGenerateOpen] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const aiProviders = useQuery(aiStatusQuery(workspace)).data?.providers ?? [];
  const canGenerate =
    aiProviders.some(provider => provider.code === BUILT_IN_AI_PROVIDER) &&
    (channels.data ?? []).some(hasContentGeneration);
  const canExtract = aiProviders.some(provider => provider.extracts);
  const attributes = useQuery(attributesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const family = useQuery({
    ...effectiveFamilyQuery(workspace, entity.data?.family_id ?? ''),
    enabled: entity.data !== undefined
  });

  const definitions = useQuery({
    ...variantDefinitionsQuery(workspace, entity.data?.family_id ?? ''),
    enabled: entity.data !== undefined && entity.data.variant_definition_id !== null
  });

  // Null until one is picked or linked to
  const sticky = useContentContext();
  const [chosenScope, setScope] = useState<ContentScope | null>(null);
  const [chosenLocale, setLocale] = useState<string | null>(focus.locale ?? null);
  // What is picked in the header is remembered, so that every screen starts from it
  const pickScope = (id: string) => {
    const next = scopeFromId(id);
    setScope(next);
    setContentContext({ channel: next.channel === unscoped ? undefined : next.channel });
  };
  const pickLocale = (next: string) => {
    setLocale(next);
    setContentContext({ locale: next });
  };
  const locale = chosenLocale ?? sticky.locale ?? null;
  // A link to a value opens the content tab at its scope and locale
  useEffect(() => {
    if (focus.catalog !== undefined) setScope(catalogScope(focus.catalog));
    else if (focus.channel !== undefined) setScope(channelScope(focus.channel));
    if (focus.locale !== undefined) setLocale(focus.locale);
  }, [focus.catalog, focus.channel, focus.locale]);

  const channelList = channels.data ?? [];
  // Editing and reading can be limited to the record's effective catalogs and to locales
  const catalogs = useQuery(entityCatalogsQuery(workspace, entityId));
  const catalogCodes = useMemo(
    () => (catalogs.data ?? []).map(catalog => catalog.code),
    [catalogs.data]
  );
  const access = useAccess();
  /** Whether the user may change some values that belong to the catalog, or with '' shared ones. */
  const editsValuesOf = (valueCatalog: string) =>
    access !== undefined &&
    localesOf(access, 'data.edit', { catalogs: catalogCodes, valueCatalog }).length > 0;
  // Users limited to a catalog start at its content, since the shared values are not theirs to edit
  const ownCatalog = editsValuesOf('') ? undefined : catalogCodes.find(editsValuesOf);
  const stickyChannel = channelList.some(candidate => candidate.code === sticky.channel)
    ? sticky.channel
    : undefined;
  const scope =
    chosenScope ??
    (stickyChannel !== undefined
      ? channelScope(stickyChannel)
      : ownCatalog === undefined
        ? sharedScope
        : catalogScope(ownCatalog));
  const selectedChannel = channelList.find(candidate => candidate.code === scope.channel);
  const readableLocales = access
    ? localesOf(access, 'data.view', { catalogs: catalogCodes })
    : 'all';
  const readableKey = readableLocales === 'all' ? '*' : readableLocales.join(',');
  // Attributes in groups the user cannot read are not offered
  const readableAttributes = useMemo(
    () =>
      (attributes.data ?? []).filter(
        attribute =>
          access === undefined ||
          authorize(access, 'data.view', {
            catalogs: catalogCodes,
            attributeGroups: attribute.group_ids
          })
      ),
    [attributes.data, access, catalogCodes]
  );
  const localeList = useMemo(() => {
    const all = (locales.data ?? []).filter(
      candidate =>
        candidate.enabled &&
        (readableKey === '*' || readableKey.split(',').includes(candidate.code))
    );
    return selectedChannel && selectedChannel.locale_codes.length > 0
      ? all.filter(candidate => selectedChannel.locale_codes.includes(candidate.code))
      : all;
  }, [locales.data, selectedChannel, readableKey]);

  // Keep the locale to one the channel offers
  useEffect(() => {
    if (!localeList.some(candidate => candidate.code === locale)) {
      setLocale(localeList[0]?.code ?? null);
    }
  }, [localeList, locale]);

  const values = useQuery({
    ...entityValuesQuery(workspace, entityId, locale ?? '', scope),
    enabled: locale !== null
  });

  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Record<string, CellEdit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const structural = useStructuralDraft(workspace, entityId);
  const displayedAssets = structural.preview?.assets ?? assetLinks.data;
  const [editingDraft, setEditingDraft] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const loadedDraft = useRef<string | null>(null);
  const draftRequest = useQuery({
    queryKey: ['change-requests', workspace, 'one', draftId],
    queryFn: () => api.changeRequests.get({ workspace, id: draftId! }),
    enabled: draftId !== undefined
  });
  useEffect(() => {
    const request = draftRequest.data;
    if (
      !request ||
      !attributes.data ||
      request.status !== 'draft' ||
      request.entity.id !== entityId ||
      loadedDraft.current === request.id
    )
      return;
    loadedDraft.current = request.id;
    setEditingDraft({ id: request.id, title: request.title });
    const edits: Record<string, CellEdit> = {};
    for (const item of request.items ?? []) {
      const attribute = attributes.data.find(candidate => candidate.id === item.attribute_id);
      if (!attribute) continue;
      const cell = {
        locale: item.locale,
        catalog: item.catalog,
        channel: item.channel
      };
      edits[editKey(attribute.id, cell)] = {
        ...cell,
        attribute,
        draft: draftFromValue(attribute, item.value)
      };
    }
    setPending(edits);
    const changes = request.structural?.changes ?? [];
    structural.replace(changes);
    if (changes.length)
      void structural.refresh(changes).catch(error => setErrors({ page: errorMessage(error) }));
  }, [draftRequest.data, attributes.data, entityId, structural]);
  const pendingCount = Object.keys(pending).length + structural.changes.length;
  // The change policy has some users propose everything, and everyone propose some attributes
  const policy = useMustPropose();
  const mustPropose =
    policy.all ||
    Object.values(pending).some(edit =>
      edit.attribute.group_ids.some(group => policy.attributeGroups.includes(group))
    );
  const proposalItems = () =>
    itemsFromEdits(
      Object.values(pending).map(edit => ({
        attributeId: edit.attribute.id,
        locale: edit.locale,
        catalog: edit.catalog,
        channel: edit.channel,
        change: changeFromDraft(edit.attribute, edit.draft)
      }))
    );

  const markCurrent = useMutation({
    mutationFn: (address: ContentScope & { attribute_id: string; locale: string }) =>
      api.values.markCurrent({ workspace, id: entityId, ...address }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['values', workspace, entityId]
      });
      await queryClient.invalidateQueries({
        queryKey: ['values', workspace, 'readiness']
      });
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
    },
    onError: failure => setErrors({ page: errorMessage(failure) })
  });

  const review = useMutation({
    mutationFn: ({ value, reviewed }: { value: LevelValue; reviewed: boolean }) => {
      const { locale, catalog, channel } = value.from;
      const address = {
        workspace,
        id: entityId,
        attribute_id: value.attribute_id,
        locale,
        catalog,
        channel
      };
      return reviewed ? api.values.markReviewed(address) : api.values.clearReview(address);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['values', workspace] });
      await queryClient.invalidateQueries({ queryKey: ['entities', 'tree', workspace] });
    },
    onError: failure => setErrors({ page: errorMessage(failure) })
  });

  const unusedAssets = useOfferUnusedAssets();
  const save = useMutation({
    // One at a time: each write is a change set of the same record
    mutationFn: async () => {
      if (structural.changes.length > 0) {
        // Read before saving, as the links are gone afterwards
        const unlinked = unlinkedAssets(structural.changes, assetLinks.data ?? []);
        await api.changeRequests.apply({
          workspace,
          entity_id: entityId,
          items: proposalItems(),
          structural_changes: structural.changes,
          ...(structural.preview ? { expected_structure: structural.preview.revision } : {})
        });
        return { failed: {}, unlinked };
      }
      const failed: Record<string, string> = {};
      for (const [key, edit] of Object.entries(pending)) {
        const change = changeFromDraft(edit.attribute, edit.draft);
        const address = {
          workspace,
          id: entityId,
          attribute_id: edit.attribute.id,
          locale: edit.locale,
          catalog: edit.catalog,
          channel: edit.channel
        };
        try {
          if (change.action === 'clear') await api.values.remove(address);
          else await api.values.set({ ...address, value: change.value });
        } catch (failure) {
          failed[key] = errorMessage(failure);
        }
      }
      return { failed, unlinked: [] };
    },
    onSuccess: async ({ failed, unlinked }) => {
      // What was saved is no longer pending; what was rejected stays, with its message
      setPending(current =>
        Object.fromEntries(Object.entries(current).filter(([key]) => key in failed))
      );
      setErrors(failed);
      if (structural.changes.length > 0) {
        structural.replace([]);
        await invalidateAssetData(queryClient, workspace);
        void unusedAssets.offer(unlinked);
        await queryClient.invalidateQueries({ queryKey: ['entities'] });
      }
      // The variants below inherit from the record, so their values are read again too
      await queryClient.invalidateQueries({ queryKey: ['values', workspace] });
      // A value can be the identifier the record is shown with
      await queryClient.invalidateQueries({ queryKey: ['entities', 'detail', workspace] });
      // The tree counts overrides
      await queryClient.invalidateQueries({ queryKey: ['entities', 'tree', workspace] });
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
    },
    onError: failure => setErrors({ page: errorMessage(failure) })
  });

  const navigate = useNavigate();
  const canEdit = useCan('data.edit', { catalogs: catalogCodes });
  // A user limited to locales edits values at those locales, but not the record itself
  const editableLocales = access ? localesOf(access, 'data.edit', { catalogs: catalogCodes }) : [];
  const canEditValues = canEdit || editableLocales === 'all' || editableLocales.length > 0;
  // A user limited to attribute groups edits the values of the attributes in them
  const mayEdit = (
    cell: ContentScope & { locale: string },
    attribute: Pick<Attribute, 'group_ids'>,
    valueCatalog?: string
  ) =>
    access !== undefined &&
    authorize(access, 'data.edit', {
      catalogs: catalogCodes,
      locale: cell.locale,
      attributeGroups: attribute.group_ids,
      ...(valueCatalog === undefined ? {} : { valueCatalog })
    });
  const canEditCell = (
    cell: ContentScope & { locale: string },
    attribute: Pick<Attribute, 'group_ids' | 'sources'>
  ) =>
    // An attribute another source owns is read-only here, whatever the user's role
    isUiEditable(attribute.sources) && mayEdit(cell, attribute, valueCatalogOf(cell, channelList));
  /** Why a user limited to some catalogs can read a value but not change it. */
  const catalogLock = (cell: ContentScope & { locale: string }, attribute: Attribute) => {
    const valueCatalog = valueCatalogOf(cell, channelList);
    if (!mayEdit(cell, attribute) || mayEdit(cell, attribute, valueCatalog)) return undefined;
    return {
      label: t('catalog.readOnly'),
      note:
        valueCatalog !== ''
          ? t('catalog.belongsToAnotherCatalog')
          : attribute.scopable && ownCatalog !== undefined
            ? t('catalog.sharedSetItForYourCatalog')
            : t('catalog.sharedWithOtherCatalogs')
    };
  };
  const [dialog, setDialog] = useState<'archive' | 'delete' | 'merge' | 'move' | 'propose' | null>(
    null
  );
  const openRequests = useQuery(entityChangeRequestsQuery(workspace, entityId));
  const [nextFamily, setNextFamily] = useState<string | null>(null);

  const threads = useQuery(entityThreadsQuery(workspace, entityId)).data ?? [];
  const showComments = (selection: string, threadId?: string, composing = false) =>
    void navigate({
      to: '/$workspace/catalog/$entityTypeId/$entityId',
      params: { workspace, entityTypeId, entityId },
      // The rest of the address stays, so that unsaved edits and the tab are kept
      search: {
        tab: 'comments',
        ...focus,
        comments: selection,
        ...(threadId === undefined ? {} : { thread: threadId }),
        ...(composing ? { compose: '1' } : {})
      },
      replace: true
    });
  const commentsOf = (attribute: Attribute) => {
    const cell = valueCell(attribute, locale ?? '*', scope);
    return {
      open: openCount(threads.filter(item => isAtValue(item, entityId, attribute.id, cell))),
      onShow: () => showComments(attribute.id),
      onStart: () => showComments(attribute.id, undefined, true)
    };
  };

  const refreshEntity = async () => {
    await queryClient.invalidateQueries({ queryKey: ['entities'] });
    await queryClient.invalidateQueries({
      queryKey: ['values', workspace, entityId]
    });
    await queryClient.invalidateQueries({
      queryKey: ['requirements', 'effective']
    });
  };

  const changeStatus = useMutation({
    mutationFn: (status: EntityStatus) => api.entities.update({ workspace, id: entityId, status }),
    onSuccess: refreshEntity,
    onError: failure => setErrors({ page: errorMessage(failure) })
  });

  const changeFamily = useMutation({
    mutationFn: (familyId: string) =>
      api.entities.update({ workspace, id: entityId, family_id: familyId }),
    onSuccess: async () => {
      // The attributes depend on the family, so unsaved edits are dropped
      setPending({});
      structural.replace([]);
      setErrors({});
      setNextFamily(null);
      await refreshEntity();
    }
  });

  const remove = useMutation({
    mutationFn: () => api.entities.delete({ workspace, id: entityId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
      setDialog(null);
      await navigate({
        to: '/$workspace/catalog/$entityTypeId',
        params: { workspace, entityTypeId }
      });
    }
  });

  const treeItems = tree.data?.items ?? [];
  const definition =
    definitions.data?.find(candidate => candidate.id === entity.data?.variant_definition_id) ??
    null;
  const treeItem = treeItems.find(item => item.id === entityId);
  const level = treeItem?.level ?? 0;

  // The editor holds what is set at this level or may be overridden here; the rest of what
  // flows down from above is listed in a table
  const levels = definition?.levels;
  const familyAttributes = useMemo(
    () => groupAttributes(family.data?.attribute_ids ?? [], readableAttributes, groups.data ?? []),
    [family.data, readableAttributes, groups.data]
  );
  const sections = useMemo(
    () =>
      familyAttributes
        .map(section => ({
          ...section,
          attributes: section.attributes.filter(
            attribute => roleAtLevel(attribute, levels, level) === 'edit'
          )
        }))
        .filter(section => section.attributes.length > 0),
    [familyAttributes, levels, level]
  );
  const inheritedAttributes = useMemo(() => {
    const seen = new Set<string>();
    return familyAttributes
      .flatMap(section => section.attributes)
      .filter(attribute => {
        if (seen.has(attribute.id) || roleAtLevel(attribute, levels, level) !== 'inherited') {
          return false;
        }
        seen.add(attribute.id);
        return true;
      });
  }, [familyAttributes, levels, level]);
  const { activeGroup, setMainElement, goToGroup, canScroll } = useActiveGroup(sections);
  // ...and shows the field of its attribute, once the groups are laid out
  const focusedGroup = sections.find(section =>
    section.attributes.some(attribute => attribute.id === focus.attribute)
  )?.id;
  const shownFocus = useRef<string | null>(null);
  useEffect(() => {
    if (tab !== 'content' || focusedGroup === undefined) return;
    // What needs attention is listed above the fields, so it has to be there before scrolling
    if (!canScroll || validation.isPending) return;
    const key = `${focus.attribute}:${focusedGroup}`;
    if (shownFocus.current === key) return;
    shownFocus.current = key;
    setSelectedId(focus.attribute ?? null);
    requestAnimationFrame(() => goToGroup(focusedGroup, focus.attribute));
  });

  const byAttribute = useMemo(
    () => new Map((values.data ?? []).map(value => [value.attribute_id, value])),
    [values.data]
  );

  const selectedAttribute =
    sections
      .flatMap(section => section.attributes)
      .find(attribute => attribute.id === selectedId) ?? sections[0]?.attributes[0];
  const missingRequired = new Set(
    (validation.data?.issues ?? [])
      .filter(issue => issue.code === 'required')
      .map(issue => issue.attribute_id)
  );

  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const inTree = definition !== null && tree.data !== undefined;
  const parents = inTree ? ancestorsOf(treeItems, entityId) : [];
  const failure = [entity, family, values, attributes, groups].find(query => query.error)?.error;

  // The id of a merged record answers with the record it went into
  if (entity.data?.merged_from) {
    return (
      <MergedRecord
        entityTypeId={entity.data.entity_type_id}
        survivorId={entity.data.id}
        merged={entity.data.merged_from}
      />
    );
  }
  if (failure) return <p role="alert">{errorMessage(failure)}</p>;
  if (!entity.data || !family.data || !locale) return null;

  const entityLink = (id: string, text: string) => (
    <Link
      to="/$workspace/catalog/$entityTypeId/$entityId"
      params={{ workspace, entityTypeId, entityId: id }}
    >
      {text}
    </Link>
  );
  const nameOf = (id: string) => {
    const item = treeItems.find(candidate => candidate.id === id);
    if (!item) return id;
    return item.level === 0
      ? (item.title ?? item.id)
      : (variantLabel(item, treeItems, attributes.data ?? [])
          .split(' · ')
          .pop() ?? item.id);
  };
  /**
   * What stops an attribute being edited here: another source owns it, or it belongs to another
   * level of the tree.
   */
  const lockOf = (
    attribute: Attribute,
    cell: ContentScope & { locale: string },
    valueFrom: string | undefined,
    overriding: boolean
  ) =>
    ownershipLock(attribute) ??
    variantLockOf(attribute, valueFrom, overriding) ??
    catalogLock(cell, attribute);
  const variantLockOf = (
    attribute: Attribute,
    valueFrom: string | undefined,
    overriding: boolean
  ) => {
    if (!definition) return undefined;
    const owner = ownerLevel(definition.levels, attribute.id);
    if (owner === level) {
      return definition.levels[level - 1]?.axes.includes(attribute.id)
        ? {
            label: 'axis',
            note: t('catalog.setWhenTheVariantWas')
          }
        : undefined;
    }
    if (owner > level) {
      return {
        label: t('catalog.setOnVariants'),
        note: t('catalog.thisValueIsSetOn')
      };
    }
    const isAxis = definition.levels.some(candidate => candidate.axes.includes(attribute.id));
    const overridable = attribute.overridable && !isAxis;
    // An own value is edited here; without one, the attribute can start one
    if (overridable && overriding) return undefined;
    const source = valueFrom ?? parents.find(parent => parent.level === owner)?.id;
    return {
      label: 'inherited',
      canOverride: overridable,
      note: source ? (
        <>
          {t('catalog.setOn', {
            entityLink: entityLink(source, nameOf(source))
          })}{' '}
          {overridable ? t('catalog.overrideItHereOrEdit') : t('catalog.editItThere')}
        </>
      ) : (
        t('catalog.setOnAParentEdit')
      )
    };
  };

  const familyLabel = families.data?.find(item => item.id === entity.data.family_id)?.label;
  const title = recordTitle(
    attributes.data ?? [],
    entityTypes.data?.find(type => type.id === entity.data.entity_type_id)?.title_attribute_id,
    byAttribute,
    entity.data.id
  );

  return (
    <div className={styles.screen}>
      <header className={styles.topbar}>
        <Link
          to="/$workspace/catalog/$entityTypeId"
          params={{ workspace, entityTypeId }}
          className={styles.back}
          aria-label={t('catalog.backToTheList')}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </Link>
        <nav aria-label={t('catalog.breadcrumb')} className={styles.breadcrumb}>
          <Link to="/$workspace/catalog/$entityTypeId" params={{ workspace, entityTypeId }}>
            {entityType?.label ?? t('common.records')}
          </Link>
          <span>/</span>
          {familyLabel && (
            <>
              <span>{familyLabel}</span>
              <span>/</span>
            </>
          )}
          {parents
            .slice()
            .reverse()
            .map(parent => (
              <Fragment key={parent.id}>
                <Link
                  to="/$workspace/catalog/$entityTypeId/$entityId"
                  params={{ workspace, entityTypeId, entityId: parent.id }}
                >
                  {parent.level === 0
                    ? (parent.title ?? parent.id)
                    : variantLabel(parent, treeItems, attributes.data ?? [])
                        .split(' · ')
                        .pop()}
                </Link>
                <span>/</span>
              </Fragment>
            ))}
          <span className={styles.current}>{title}</span>
        </nav>
        <span className={styles.spacer} />
        <div className={styles.values}>
          {inTree && definition && (
            <VariantPicker
              entityTypeId={entityTypeId}
              entityId={entityId}
              items={treeItems}
              levels={definition.levels.length}
              attributes={attributes.data ?? []}
              unsaved={pendingCount > 0}
            />
          )}
          <Select
            items={scopeChoices(catalogs.data ?? [], channelList)}
            value={scopeId(scope)}
            onValueChange={value => pickScope(String(value))}
          >
            <SelectTrigger aria-label={t('common.channel')} label={t('common.channel')} />
            <SelectContent>
              {scopeChoices(catalogs.data ?? [], channelList).map(choice => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={localeList.map(item => ({ value: item.code, label: item.label }))}
            value={locale}
            onValueChange={value => pickLocale(String(value))}
          >
            <SelectTrigger aria-label={t('common.locale')} label={t('common.locale')} />
            <SelectContent>
              {localeList.map(candidate => (
                <SelectItem key={candidate.code} value={candidate.code}>
                  {candidate.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {canEditValues && canExtract && tab === 'content' && (
          <Button
            variant="outline"
            disabled={pendingCount > 0}
            onClick={() => setExtractOpen(true)}
          >
            {t('ai.extractFromFiles')}
          </Button>
        )}
        {extractOpen && (
          <ExtractDialog
            target={{ entityId }}
            label={title}
            initialLocale={locale}
            onClose={() => setExtractOpen(false)}
          />
        )}
        {canEditValues && canGenerate && tab === 'content' && (
          <Button
            variant="outline"
            disabled={pendingCount > 0}
            onClick={() => setGenerateOpen(true)}
          >
            {t('ai.generateContent')}
          </Button>
        )}
        {generateOpen && (
          <GenerateContentDialog
            selection={{ entity_type_id: entityTypeId, ids: [entityId] }}
            selectionLabel={title}
            initialChannel={scope.channel}
            initialLocale={locale}
            onClose={() => setGenerateOpen(false)}
          />
        )}
      </header>

      <section className={styles.detailHero}>
        <div className={styles.detailTitles}>
          <PageHeader
            align="center"
            eyebrow={t('common.catalog')}
            title={title}
            subtitle={
              <div className={styles.meta}>
                <span className={styles.mono} title={entity.data.id}>
                  {shownIdentifier(entity.data, title)}
                </span>
                {treeItem && level > 0 && (
                  <span>· {variantLabel(treeItem, treeItems, attributes.data ?? [])}</span>
                )}
                {familyLabel && <span>{t('catalog.family2', { familyLabel })}</span>}
                {(openRequests.data?.length ?? 0) > 0 && (
                  <Link
                    to="/$workspace/changes"
                    params={{ workspace }}
                    search={{ view: 'all' }}
                    className={styles.chip}
                  >
                    {openRequests.data!.length === 1
                      ? t('catalog.text1ProposedChange')
                      : t('catalog.proposedChanges', {
                          count: openRequests.data!.length
                        })}
                  </Link>
                )}
                <span className={styles.chip}>
                  <span
                    className={styles.dot}
                    data-status={entity.data.status}
                    aria-hidden="true"
                  />
                  {statusLabel(entity.data.status)}
                </span>
              </div>
            }
          >
            {canEditValues && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button variant="outline" tone="neutral" aria-label={t('common.moreActions')} />
                  }
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <circle cx="5" cy="12" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="19" cy="12" r="1.6" />
                  </svg>
                </MenuTrigger>
                <MenuContent align="end">
                  <MenuGroup>
                    <MenuGroupLabel>{t('common.status')}</MenuGroupLabel>
                    <MenuRadioGroup
                      value={entity.data.status}
                      onValueChange={value => {
                        // Archiving takes the record off channels, so it is shown first
                        if (value === 'archived') setDialog('archive');
                        else changeStatus.mutate(value as EntityStatus);
                      }}
                    >
                      {entityStatuses.map(item => (
                        <MenuRadioItem key={item} value={item} disabled={changeStatus.isPending}>
                          {statusLabel(item)}{' '}
                          <span className={styles.hint}>{statusHints[item]}</span>
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuGroup>
                  <MenuSeparator />
                  <Submenu>
                    <SubmenuTrigger disabled={entity.data.variant_definition_id !== null}>
                      {t('catalog.changeFamily')}
                    </SubmenuTrigger>
                    <MenuContent side="right">
                      <MenuRadioGroup
                        value={entity.data.family_id}
                        onValueChange={value => {
                          if (String(value) !== entity.data.family_id) {
                            changeFamily.reset();
                            setNextFamily(String(value));
                          }
                        }}
                      >
                        {(families.data ?? []).map(item => (
                          <MenuRadioItem key={item.id} value={item.id}>
                            {item.label}
                          </MenuRadioItem>
                        ))}
                      </MenuRadioGroup>
                    </MenuContent>
                  </Submenu>
                  {level > 0 && (
                    <MenuItem
                      onClick={() => {
                        setDialog('move');
                      }}
                    >
                      {t('catalog.moveToAnotherParent')}
                    </MenuItem>
                  )}
                  {level === 0 && (
                    <MenuItem onClick={() => setDialog('merge')}>{t('catalog.mergeInto')}</MenuItem>
                  )}
                  <MenuSeparator />
                  <MenuItem
                    tone="danger"
                    onClick={() => {
                      remove.reset();
                      setDialog('delete');
                    }}
                  >
                    {t('catalog.deleteRecord')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            )}
          </PageHeader>
        </div>
        <nav aria-label={t('catalog.recordSections')} className={styles.sections}>
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId }}
            search={{}}
            activeOptions={{ exact: true }}
            className={styles.section_tab}
            aria-current={tab === 'content' ? 'page' : undefined}
          >
            {t('catalog.content')}
          </Link>
          {inTree && (
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{ workspace, entityTypeId, entityId }}
              search={{ tab: 'variants' }}
              activeOptions={{ exact: true }}
              className={styles.section_tab}
              aria-current={tab === 'variants' ? 'page' : undefined}
            >
              {t('catalog.variants')}{' '}
              <span className={styles.countBadge}>
                {format().number(
                  treeItems.filter(item => item.level === (definition?.levels.length ?? 0)).length
                )}
              </span>
            </Link>
          )}
          {inTree && level > 0 && (
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{ workspace, entityTypeId, entityId }}
              search={{ tab: 'inheritance' }}
              activeOptions={{ exact: true }}
              className={styles.section_tab}
              aria-current={tab === 'inheritance' ? 'page' : undefined}
            >
              {t('catalog.inheritance')}
            </Link>
          )}
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId }}
            search={{ tab: 'classification' }}
            activeOptions={{ exact: true }}
            className={styles.section_tab}
            aria-current={tab === 'classification' ? 'page' : undefined}
          >
            {t('catalog.classification')}
          </Link>
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId }}
            search={{ tab: 'assets' }}
            activeOptions={{ exact: true }}
            className={styles.section_tab}
            aria-current={tab === 'assets' ? 'page' : undefined}
          >
            {t('common.assets')}{' '}
            {displayedAssets && (
              <span className={styles.countBadge}>
                {format().number(displayedAssets.filter(link => link.effective).length)}
              </span>
            )}
          </Link>
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId }}
            search={{ tab: 'readiness' }}
            activeOptions={{ exact: true }}
            className={styles.section_tab}
            aria-current={tab === 'readiness' ? 'page' : undefined}
          >
            {t('readiness.tab')}
            {blocking + warnings > 0 && (
              <>
                {' '}
                <span
                  className={blocking > 0 ? styles.issueCount : styles.warningCount}
                  title={
                    blocking > 0
                      ? t('readiness.tabBlocking', { count: blocking })
                      : t('readiness.tabWarnings', { count: warnings })
                  }
                >
                  {format().number(blocking > 0 ? blocking : warnings)}
                </span>
              </>
            )}
          </Link>
          {((signals.data?.items.length ?? 0) > 0 || tab === 'signals') && (
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{ workspace, entityTypeId, entityId }}
              search={{ tab: 'signals' }}
              activeOptions={{ exact: true }}
              className={styles.section_tab}
              aria-current={tab === 'signals' ? 'page' : undefined}
            >
              {t('signals.tab')}
            </Link>
          )}
          {(itemPassports.length > 0 || tab === 'items') && (
            <Link
              to="/$workspace/catalog/$entityTypeId/$entityId"
              params={{ workspace, entityTypeId, entityId }}
              search={{ tab: 'items' }}
              activeOptions={{ exact: true }}
              className={styles.section_tab}
              aria-current={tab === 'items' ? 'page' : undefined}
            >
              {t('catalog.itemsTab')}
            </Link>
          )}
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId }}
            search={{ tab: 'comments' }}
            activeOptions={{ exact: true }}
            className={styles.section_tab}
            aria-current={tab === 'comments' ? 'page' : undefined}
          >
            {t('comments.title')}
            {openCount(threads) > 0 && (
              <>
                {' '}
                <span className={styles.countBadge}>{format().number(openCount(threads))}</span>
              </>
            )}
          </Link>
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId }}
            search={{ tab: 'history' }}
            activeOptions={{ exact: true }}
            className={styles.section_tab}
            aria-current={tab === 'history' ? 'page' : undefined}
          >
            {t('catalog.history')}
          </Link>
        </nav>
      </section>

      <div className={styles.withComments}>
        <div className={styles.tabContent}>
          {tab === 'comments' ? (
            <CommentsPanel
              entityTypeId={entityTypeId}
              entityId={entityId}
              recordTitle={title}
              selection={comments ?? 'all'}
              threadId={thread}
              threads={threads}
              attributes={attributes.data ?? []}
              catalogs={catalogs.data ?? []}
              channels={channelList}
              locales={localeList}
              treeItems={inTree ? treeItems : []}
              fieldAttributes={familyAttributes.flatMap(section => section.attributes)}
              defaultLocale={locale ?? localeList[0]?.code ?? '*'}
              compose={compose}
              cellOf={attribute => valueCell(attribute, locale, scope)}
              onShowAll={() => showComments('all')}
            />
          ) : tab === 'history' ? (
            <HistoryPanel
              entityTypeId={entityTypeId}
              entityId={entityId}
              canEdit={canEdit}
              openVersion={version}
            />
          ) : tab === 'readiness' ? (
            <ReadinessPanel
              entityId={entityId}
              entityTypeId={entityTypeId}
              tree={tree.data}
              definition={definition ?? undefined}
              attributes={attributes.data ?? []}
              channels={channelList}
              canEdit={canEditValues}
            />
          ) : tab === 'signals' ? (
            <SignalsPanel
              entityId={entityId}
              treeItems={inTree ? treeItems : []}
              attributes={attributes.data ?? []}
              channels={channelList}
            />
          ) : tab === 'items' ? (
            passports.isSuccess && (
              <PassportItemsPanel
                key={entityId}
                entityId={entityId}
                passports={itemPassports}
                channels={channelList}
              />
            )
          ) : tab === 'assets' ? (
            <StructuralEditContext.Provider value={structural}>
              <EntityAssetsPanel
                entityId={entityId}
                entityTypeId={entityTypeId}
                typeAssetRoles={entityType?.asset_roles ?? null}
                treeItems={inTree ? treeItems : []}
                attributes={attributes.data ?? []}
                canEdit={canEdit}
                readableLocales={readableLocales}
                channel={selectedChannel?.code}
                locale={locale}
              />
            </StructuralEditContext.Provider>
          ) : tab === 'classification' ? (
            <StructuralEditContext.Provider value={structural}>
              <ClassificationPanel
                entityId={entityId}
                entityTitle={title}
                entityTypeCode={entityType?.code ?? ''}
                canEdit={canEdit}
                canBeCategorized={entityType?.can_be_categorized ?? false}
                isVariant={(entity.data?.parent_id ?? null) !== null}
              />
            </StructuralEditContext.Provider>
          ) : tab === 'variants' && inTree && tree.data && definition ? (
            <VariantsPanel
              entityTypeId={entityTypeId}
              entityId={entityId}
              tree={tree.data}
              definition={definition}
              attributes={attributes.data ?? []}
              canEdit={canEdit}
              locale={locale ?? ''}
              scope={scope}
            />
          ) : tab === 'inheritance' && inTree && level > 0 && definition ? (
            <InheritancePanel
              entityTypeId={entityTypeId}
              entityId={entityId}
              items={treeItems}
              definition={definition}
              attributes={familyAttributes.flatMap(section => section.attributes)}
              allAttributes={attributes.data ?? []}
              required={requiredGaps(validation.data?.issues ?? [], locale, scope)}
              locale={locale}
              scope={scope}
              catalogs={catalogs.data ?? []}
              channels={channelList}
              pending={pending}
              unsaved={pendingCount > 0}
              canEdit={attribute =>
                !save.isPending && canEditCell(valueCell(attribute, locale, scope), attribute)
              }
              // Confirming writes no value, so it does not matter which source owns the attribute
              canReview={(attribute, { from }) =>
                mayEdit(from, attribute, valueCatalogOf(from, channelList))
              }
              reviewing={review.isPending || save.isPending}
              onReview={(value, reviewed) => review.mutate({ value, reviewed })}
              onReset={attribute => {
                const cell = valueCell(attribute, locale, scope);
                setPending(current => ({
                  ...current,
                  [editKey(attribute.id, cell)]: {
                    attribute,
                    ...cell,
                    draft: draftFromValue(attribute, undefined)
                  }
                }));
              }}
              onKeep={attribute => {
                const key = editKey(attribute.id, valueCell(attribute, locale, scope));
                setErrors(current => without(current, key));
                setPending(current => without(current, key));
              }}
            />
          ) : (
            <div className={styles.body}>
              <GroupNav
                sections={sections}
                active={activeGroup}
                isFilled={attribute => byAttribute.has(attribute.id)}
                onSelect={goToGroup}
              />
              <div ref={setMainElement} className={styles.main}>
                <QualityPanel
                  entityId={entityId}
                  attributes={attributes.data ?? []}
                  channels={channels.data ?? []}
                />
                {(validation.data?.issues.length ?? 0) > 0 && (
                  <section className={styles.section} aria-label={t('catalog.needsAttention')}>
                    <h2 className={styles.sectionTitle}>{t('catalog.needsAttention')}</h2>
                    <ul className={styles.missing}>
                      {validation.data?.issues.map(issue => (
                        <li
                          key={`${issue.code}:${issue.attribute_id}:${issue.locale}:${issue.catalog}:${issue.channel}:${issue.message}`}
                        >
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {sections.length === 0 && inheritedAttributes.length === 0 && (
                  <p className={styles.muted}>{t('catalog.thisFamilyHasNoAttributes')}</p>
                )}
                {sections.map(section => (
                  <section
                    key={section.id}
                    id={groupElementId(section.id)}
                    className={styles.section}
                  >
                    <h2 className={styles.sectionTitle}>{section.label}</h2>
                    <div className={styles.fields}>
                      {section.attributes.map(attribute => {
                        const resolved = byAttribute.get(attribute.id);
                        const cell = valueCell(attribute, locale, scope);
                        const key = editKey(attribute.id, cell);
                        // Its own value for an attribute that a level above owns, whether or not that
                        // level has a value of its own
                        const overridden =
                          definition !== null &&
                          ownerLevel(definition.levels, attribute.id) < level &&
                          resolved?.from.entity_id === entityId &&
                          resolved.from.locale === cell.locale &&
                          scopeId(resolved.from) === scopeId(cell);
                        return (
                          <AttributeValueField
                            key={attribute.id}
                            comments={commentsOf(attribute)}
                            entityId={entityId}
                            attribute={attribute}
                            locale={locale}
                            scope={scope}
                            catalogs={catalogs.data ?? []}
                            channels={channelList}
                            resolved={resolved}
                            selected={selectedAttribute?.id === attribute.id}
                            onSelect={() => setSelectedId(attribute.id)}
                            proposed={(openProposals.data?.items ?? []).some(
                              proposal =>
                                proposal.attribute.id === attribute.id &&
                                proposal.locale === cell.locale &&
                                scopeId(proposal) === scopeId(cell)
                            )}
                            missing={resolved === undefined && missingRequired.has(attribute.id)}
                            overridden={overridden}
                            edit={pending[key]}
                            error={errors[key]}
                            disabled={save.isPending || !canEditCell(cell, attribute)}
                            lock={lockOf(
                              attribute,
                              cell,
                              resolved?.from.entity_id,
                              overridden || pending[key] !== undefined
                            )}
                            onMarkCurrent={() =>
                              markCurrent.mutate({
                                attribute_id: attribute.id,
                                locale: resolved?.from.locale ?? cell.locale,
                                catalog: resolved?.from.catalog ?? cell.catalog,
                                channel: resolved?.from.channel ?? cell.channel
                              })
                            }
                            onOverride={() =>
                              setPending(current => ({
                                ...current,
                                [key]: {
                                  attribute,
                                  ...cell,
                                  draft: draftFromValue(attribute, resolved?.value)
                                }
                              }))
                            }
                            onRemoveOverride={() =>
                              setPending(current => ({
                                ...current,
                                [key]: {
                                  attribute,
                                  ...cell,
                                  draft: draftFromValue(attribute, undefined)
                                }
                              }))
                            }
                            onChange={(draft, stored) => {
                              setErrors(current => without(current, key));
                              setPending(current =>
                                sameDraft(draft, stored)
                                  ? without(current, key)
                                  : {
                                      ...current,
                                      [key]: { attribute, ...cell, draft }
                                    }
                              );
                            }}
                            onDiscard={() => {
                              setErrors(current => without(current, key));
                              setPending(current => without(current, key));
                            }}
                          />
                        );
                      })}
                    </div>
                  </section>
                ))}
                {inheritedAttributes.length > 0 && (
                  <section aria-label={t('catalog.inheritedValues')} className={styles.section}>
                    <h2 className={styles.sectionTitle}>
                      {t('catalog.inheritedFromAbove')}{' '}
                      <span className={styles.muted}>
                        {t('catalog.valuesReadOnlyHere', {
                          count: inheritedAttributes.length
                        })}
                      </span>
                    </h2>
                    <table className={styles.inherited}>
                      <tbody>
                        {inheritedAttributes.map(attribute => {
                          const resolved = byAttribute.get(attribute.id);
                          const source =
                            resolved?.from.entity_id ??
                            parents.find(
                              parent =>
                                parent.level === ownerLevel(definition?.levels ?? [], attribute.id)
                            )?.id;
                          const shown = displayValue(resolved?.value);
                          return (
                            <tr key={attribute.id}>
                              <th scope="row">{attribute.label}</th>
                              <td className={shown === '' ? styles.muted : undefined}>
                                {shown === '' ? t('common.noValue') : `↓ ${shown}`}
                              </td>
                              <td>
                                {source && <span className={styles.chip}>{nameOf(source)}</span>}
                              </td>
                              <td className={styles.inheritedAction}>
                                <CommentButton label={attribute.label} {...commentsOf(attribute)} />
                                {source &&
                                  entityLink(
                                    source,
                                    t('catalog.editOn', {
                                      record: nameOf(source)
                                    })
                                  )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </section>
                )}
              </div>
              <ValueInspector
                attribute={selectedAttribute}
                resolved={selectedAttribute ? byAttribute.get(selectedAttribute.id) : undefined}
                entityId={entityId}
                recordName={nameOf}
                candidates={candidates.data ?? []}
                locales={(locales.data ?? []).filter(candidate => candidate.enabled)}
                channels={channelList}
                canResolve={canEditValues}
                threads={
                  selectedAttribute
                    ? threads.filter(item =>
                        isAtValue(
                          item,
                          entityId,
                          selectedAttribute.id,
                          valueCell(selectedAttribute, locale ?? '*', scope)
                        )
                      )
                    : []
                }
                onOpenThread={id => selectedAttribute && showComments(selectedAttribute.id, id)}
              />
            </div>
          )}
        </div>
      </div>
      {canEditValues && (
        <footer className={styles.footer}>
          <span className={styles.saveState}>
            {editingDraft && <span>{editingDraft.title} · </span>}
            {pendingCount === 0
              ? t('catalog.noUnsavedChanges')
              : pendingCount === 1
                ? t('catalog.text1UnsavedChange')
                : t('catalog.unsavedChanges', { pendingCount })}
          </span>
          {structural.changes.length > 0 && (
            <Button
              variant="ghost"
              tone="neutral"
              disabled={structural.busy || save.isPending}
              onClick={() => {
                const remaining = structural.changes.slice(0, -1);
                structural.replace(remaining);
                setErrors({});
                if (remaining.length)
                  void structural
                    .refresh(remaining)
                    .catch(error => setErrors({ page: errorMessage(error) }));
              }}
            >
              {t('changes.undoStructuralEdit')}
            </Button>
          )}
          {structural.changes.length > 0 && (
            <Button
              variant="ghost"
              tone="neutral"
              disabled={structural.busy || save.isPending}
              onClick={() => {
                setErrors({});
                void structural
                  .refresh(structural.changes)
                  .catch(error => setErrors({ page: errorMessage(error) }));
              }}
            >
              {t('changes.refreshStructuralEdits')}
            </Button>
          )}
          {errors['page'] && (
            <span role="alert" className={styles.saveError}>
              {errors['page']}
            </span>
          )}
          {Object.keys(errors).some(key => key !== 'page') && (
            <span role="alert" className={styles.saveError}>
              {t('catalog.someValuesWereRejected')}
            </span>
          )}
          <Button
            variant="ghost"
            tone="neutral"
            disabled={pendingCount === 0 || save.isPending || structural.busy}
            onClick={() => {
              setEditingDraft(null);
              setPending({});
              structural.replace([]);
              setErrors({});
            }}
          >
            {t('common.discard')}
          </Button>
          <Button
            {...(mustPropose ? {} : { variant: 'outline' as const, tone: 'neutral' as const })}
            disabled={pendingCount === 0 || save.isPending || structural.busy}
            title={
              mustPropose ? t('catalog.mustProposeHint') : t('catalog.holdTheChangesBackUntil')
            }
            onClick={() => setDialog('propose')}
          >
            {t('catalog.propose')}
          </Button>
          {!mustPropose && (
            <Button
              disabled={pendingCount === 0 || save.isPending || structural.busy}
              onClick={() => (editingDraft ? setDialog('propose') : save.mutate())}
            >
              {save.isPending
                ? t('common.saving')
                : editingDraft
                  ? t('changes.saveAsDraft')
                  : t('common.save')}
            </Button>
          )}
        </footer>
      )}
      {unusedAssets.dialog}
      {dialog === 'propose' && (
        <ProposeDialog
          entityId={entityId}
          items={itemsFromEdits(
            Object.values(pending).map(edit => ({
              attributeId: edit.attribute.id,
              locale: edit.locale,
              catalog: edit.catalog,
              channel: edit.channel,
              change: changeFromDraft(edit.attribute, edit.draft)
            }))
          )}
          structuralChanges={structural.changes}
          expectedStructure={structural.preview?.revision}
          draft={editingDraft ?? undefined}
          onProposed={() => {
            setEditingDraft(null);
            setPending({});
            structural.replace([]);
            setErrors({});
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'merge' && (
        <MergeDialog
          entityTypeId={entityTypeId}
          entityId={entityId}
          title={title}
          attributes={attributes.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'move' && (
        <MoveVariantDialog
          entityId={entityId}
          items={treeItems}
          attributes={attributes.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'archive' && (
        <ArchiveDialog
          entityId={entityId}
          title={title}
          onClose={() => setDialog(null)}
          onArchived={refreshEntity}
        />
      )}
      <ConfirmDialog
        open={nextFamily !== null}
        title={t('catalog.changeTheFamily')}
        description={[
          t('catalog.familyChangeHides'),
          ...(pendingCount > 0 ? [t('catalog.unsavedDiscarded')] : [])
        ].join(' ')}
        error={changeFamily.error ? errorMessage(changeFamily.error) : undefined}
        pending={changeFamily.isPending}
        confirmLabel={t('catalog.changeFamily2')}
        destructive={pendingCount > 0}
        onConfirm={() => nextFamily && changeFamily.mutate(nextFamily)}
        onClose={() => setNextFamily(null)}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={t('catalog.delete', { title })}
        description={t('catalog.theRecordIsDeletedWith')}
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => remove.mutate()}
        onClose={() => setDialog(null)}
      />
    </div>
  );
};
