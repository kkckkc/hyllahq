import { randomUUID } from 'node:crypto';
import type { AiClassificationKind } from '@hyllahq/api-types/aiContract';
import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { Classification, ClassificationRequest } from '../../plugins/aiProviders';
import type { AvailableProvider } from '../ai/aiProviders';
import type { AiClassificationDb } from '../ai/db/aiDatabase';
import { isCategorizable } from '../categories/categorizable';
import { assignCategory } from '../categories/classificationService';
import { categoryPaths } from '../categories/categoryTree';
import type { CategoryTreeDb } from '../categories/db/categoriesDatabase';
import { requireFamilyChange, saveEntityUpdate } from '../entities/changeFamily';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { openChangeSet } from '../history/historyService';
import { readValues, ValueError } from '../values/valueService';
import {
  mainLocale,
  SuggestionFailedError,
  SuggestionNotFoundError,
  SuggestionStaleError,
  SuggestionStateError
} from './suggestionService';

export type ClassifyOptions = {
  kinds: readonly AiClassificationKind[];
  /** The code of the category tree; the master taxonomy when left out */
  tree?: string | undefined;
  instructions: string | null;
  readable: (attributeId: string, locale: string) => boolean;
  timeoutMs: number;
  /** Stops waiting for the provider, as a job does when it is cancelled */
  signal?: AbortSignal;
};

/** What a provider proposed for a record, to be stored with `storeClassification`. */
export type AskedClassification = {
  entityId: string;
  provider: string;
  /** The kinds and trees asked for, whose earlier open proposals are replaced */
  asked: [AiClassificationKind, string][];
  proposals: AiClassificationDb[];
};

type ClassifyContext = { workspaceId: string; actor: string | null };

/** The tree categories are chosen from: the one named, else the master taxonomy. */
export const classificationTree = async (
  db: DatabaseAdapter,
  workspaceId: string,
  code: string | undefined
): Promise<CategoryTreeDb> => {
  const tree =
    code === undefined
      ? ((await db.categories.listTrees(workspaceId)).find(tree => tree.kind === 'master') ?? null)
      : await db.categories.getTree(workspaceId, code);
  if (tree === null) {
    throw new ValueError(
      code === undefined
        ? 'There is no master taxonomy to classify with'
        : 'Category tree not found'
    );
  }
  return tree;
};

/** Why a record cannot be classified, checked before a provider is asked; null when it can. */
export const classifyRefusal = (entity: EntityDb, kinds: readonly AiClassificationKind[]) => {
  if (entity.parent_id !== null) {
    return 'Only a record at the top of its variant tree can be classified';
  }
  if (kinds.length === 1 && kinds[0] === 'family' && entity.variant_definition_id !== null) {
    return 'The family of a tree with a variant definition cannot be changed';
  }
  return null;
};

/**
 * Asks a provider for categories of one tree and a family for a record. The provider is given
 * only the values `readable` lets the user see; call it outside any transaction. What the record
 * already has is not proposed.
 */
export const askClassification = async (
  db: DatabaseAdapter,
  context: ClassifyContext,
  provider: AvailableProvider,
  entity: EntityDb,
  options: ClassifyOptions
): Promise<AskedClassification> => {
  const { workspaceId } = context;
  const classify = provider.classify;
  if (!classify) {
    throw new ValueError(`The provider '${provider.code}' cannot classify records`);
  }
  const refusal = classifyRefusal(entity, options.kinds);
  if (refusal !== null) throw new ValueError(refusal);
  if (
    options.kinds.includes('category') &&
    !(await isCategorizable(db, workspaceId, entity.entity_type_id))
  ) {
    throw new ValueError('Records of this type cannot be placed in categories');
  }

  const wantsCategories = options.kinds.includes('category');
  // The family of a tree with a variant definition stays, so it is not asked for
  const wantsFamily = options.kinds.includes('family') && entity.variant_definition_id === null;

  const tree = wantsCategories ? await classificationTree(db, workspaceId, options.tree) : null;
  // A category no longer in its taxonomy cannot be given to a record
  const categories = tree
    ? (await db.categories.listCategories(workspaceId, tree.code)).filter(
        category => category.retired_at === null
      )
    : [];
  if (tree && categories.length === 0) {
    throw new ValueError(`The category tree '${tree.code}' has no categories`);
  }
  if (provider.maxCategories !== undefined && categories.length > provider.maxCategories) {
    throw new ValueError(
      `The category tree '${tree!.code}' has more than ${provider.maxCategories} categories, too many for '${provider.code}' to choose from`
    );
  }
  const families = wantsFamily
    ? await db.entities.listFamilies(workspaceId, entity.entity_type_id)
    : [];
  if (!tree && families.length < 2) {
    throw new ValueError('There is nothing to suggest: the type of the record has only one family');
  }
  const entityType = await db.entities.getEntityType(workspaceId, entity.entity_type_id);
  const placed = (await db.categories.listForEntity(workspaceId, entity.id)).map(c => c.id);

  const codes = new Map(
    (await db.attributes.listAttributes(workspaceId, false)).map(a => [a.id, a.code])
  );
  const shown = await readValues(
    db,
    workspaceId,
    entity.id,
    { locale: await mainLocale(db, workspaceId), channel: '' },
    { readable: options.readable }
  );
  const paths = categoryPaths(categories);
  const request: ClassificationRequest = {
    values: Object.fromEntries(
      shown.flatMap(value => {
        const code = codes.get(value.attribute_id);
        return code === undefined ? [] : [[code, value.value]];
      })
    ),
    entityType: {
      code: entityType?.code ?? entity.entity_type_id,
      label: entityType?.label ?? entity.entity_type_id
    },
    categories: categories.map(category => ({
      id: category.id,
      path: paths.get(category.id) ?? [category.label]
    })),
    // With one family there is nothing to choose
    families:
      families.length > 1
        ? families.map(family => ({ id: family.id, code: family.code, label: family.label }))
        : [],
    current: { familyId: entity.family_id, categoryIds: placed },
    instructions: options.instructions
  };

  let answer: Classification;
  try {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    answer = await classify(
      request,
      options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
    );
  } catch (error) {
    throw new SuggestionFailedError(
      `The provider '${provider.code}' could not classify the record`,
      {
        cause: error
      }
    );
  }

  const categoryIds = new Set(request.categories.map(category => category.id));
  const familyIds = new Set(request.families.map(family => family.id));
  const clamp = (score: number) => (Number.isFinite(score) ? Math.min(1, Math.max(0, score)) : 0);
  const createdAt = new Date();
  const proposal = (
    kind: AiClassificationKind,
    choice: { id: string; confidence: number; reason?: string | null | undefined }
  ): AiClassificationDb => ({
    id: randomUUID(),
    workspace_id: workspaceId,
    entity_id: entity.id,
    kind,
    tree_code: kind === 'category' ? tree!.code : '',
    category_id: kind === 'category' ? choice.id : null,
    family_id: kind === 'family' ? choice.id : null,
    confidence: clamp(choice.confidence),
    reason: choice.reason?.trim().slice(0, 500) || null,
    provider: provider.code,
    model: answer.model,
    input: {
      request: { ...request, tree: tree?.code ?? null },
      ...(answer.input === undefined ? {} : { sent: answer.input })
    },
    base_family: kind === 'family' ? entity.family_id : null,
    status: 'proposed',
    requested_by: context.actor,
    created_at: createdAt,
    decided_by: null,
    decided_at: null
  });

  const seen = new Set<string>();
  const proposals = [
    ...answer.categories
      .filter(choice => {
        if (!categoryIds.has(choice.id) || placed.includes(choice.id) || seen.has(choice.id)) {
          return false;
        }
        seen.add(choice.id);
        return true;
      })
      // A record is in one category of an imported taxonomy, so only the likeliest is proposed
      .sort((a, b) => (tree?.source ? b.confidence - a.confidence : 0))
      .slice(0, tree?.source ? 1 : undefined)
      .map(choice => proposal('category', choice)),
    ...(answer.family && familyIds.has(answer.family.id) && answer.family.id !== entity.family_id
      ? [proposal('family', answer.family)]
      : [])
  ];

  const asked: [AiClassificationKind, string][] = [
    ...(tree ? [['category', tree.code] as [AiClassificationKind, string]] : []),
    ...(request.families.length > 0 ? [['family', ''] as [AiClassificationKind, string]] : [])
  ];
  return { entityId: entity.id, provider: provider.code, asked, proposals };
};

/**
 * Stores what a provider proposed, replacing its open proposals for the record, kind and tree.
 * Call in a transaction.
 */
export const storeClassification = async (
  tx: DatabaseAdapter,
  context: ClassifyContext,
  { entityId, provider, asked, proposals }: AskedClassification
) => {
  const at = proposals[0]?.created_at ?? new Date();
  for (const [kind, treeCode] of asked) {
    for (const earlier of await tx.ai.openClassifications(
      context.workspaceId,
      entityId,
      kind,
      treeCode,
      provider
    )) {
      await tx.ai.closeClassification(
        context.workspaceId,
        earlier.id,
        'replaced',
        context.actor,
        at
      );
    }
  }
  for (const row of proposals) await tx.ai.insertClassification(row);
};

/**
 * Asks a provider for categories of one tree and a family for a record, and stores them as
 * proposals, which replace the provider's open proposals for the record, kind and tree.
 */
export const suggestClassification = async (
  db: DatabaseAdapter,
  context: ClassifyContext,
  provider: AvailableProvider,
  entity: EntityDb,
  options: ClassifyOptions
): Promise<AiClassificationDb[]> => {
  const answer = await askClassification(db, context, provider, entity, options);
  try {
    await db.core.transaction(tx => storeClassification(tx, context, answer));
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== 'unique') throw error;
    throw new SuggestionStateError(
      'Another classification of the record was made at the same time'
    );
  }
  return answer.proposals;
};

/**
 * Accepts or rejects an open classification. Accepting a category adds the record to it and
 * leaves its other categories be; accepting a family changes it, unless it has changed since it
 * was proposed and `overwriteStale` is not given. Returns the proposal as decided.
 */
export const reviewClassification = async (
  db: DatabaseAdapter,
  context: { workspaceId: string; actor: string; token?: string | null },
  id: string,
  decision: 'accept' | 'reject',
  { overwriteStale = false }: { overwriteStale?: boolean } = {}
): Promise<AiClassificationDb> =>
  db.core.transaction(async tx => {
    const { workspaceId } = context;
    const proposal = await tx.ai.getClassification(workspaceId, id);
    if (!proposal) throw new SuggestionNotFoundError('Suggestion not found');
    const decided = () => new SuggestionStateError('The suggestion has already been decided');
    if (proposal.status !== 'proposed') throw decided();

    const entity = await tx.entities.getEntity(workspaceId, proposal.entity_id);
    if (!entity) throw new SuggestionNotFoundError('Suggestion not found');
    if (decision === 'accept' && proposal.kind === 'family') {
      if (!overwriteStale && entity.family_id !== proposal.base_family) {
        throw new SuggestionStaleError();
      }
      await requireFamilyChange(tx, entity, proposal.family_id!);
    }
    const claimed = await tx.ai.closeClassification(
      workspaceId,
      id,
      decision === 'accept' ? 'accepted' : 'rejected',
      context.actor,
      new Date()
    );
    if (!claimed) throw decided();

    if (decision === 'accept') {
      const changeSet = () =>
        openChangeSet(tx, {
          workspaceId,
          actor: context.actor,
          token: context.token ?? null,
          source: aiSource(proposal.provider),
          message: `Accepted an AI classification (${proposal.model})`
        });
      if (proposal.kind === 'category') {
        const category = await tx.categories.getCategory(workspaceId, proposal.category_id!);
        if (!category) throw new SuggestionNotFoundError('Suggestion not found');
        const already = (await tx.categories.listForEntity(workspaceId, entity.id)).some(
          existing => existing.id === category.id
        );
        if (!already) {
          await assignCategory(
            tx,
            { workspaceId, actor: context.actor, changeSet: await changeSet() },
            entity.id,
            category
          );
        }
      } else if (entity.family_id !== proposal.family_id) {
        await saveEntityUpdate(
          tx,
          { workspaceId, actor: context.actor, changeSet: await changeSet() },
          entity,
          { ...entity, family_id: proposal.family_id!, updated_at: new Date() }
        );
      }
    }
    return (await tx.ai.getClassification(workspaceId, id))!;
  });
