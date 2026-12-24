import { scopeKey } from '../../domain/values/valueScope';
import { createHash } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAdminUser } from '../../domain/auth/createAdminUser';
import type { AttributeDb } from '../../domain/attributes/db/attributesDatabase';
import {
  loadCompletenessContext,
  requiredCells,
  scopesOfCell
} from '../../domain/completeness/completenessService';
import type { EntityDb } from '../../domain/entities/db/entitiesDatabase';
import type { ValueCandidateDb } from '../../domain/values/db/valuesDatabase';
import { resolveValue } from '../../domain/values/resolveValue';
import { searchValuesOf } from '../../domain/values/searchValues';
import type { BulkWriter, Row } from './bulkInsert';

export const WORKSPACE = 'default';
export const PASSWORD = 'orange-kettle-42';
export const ADMIN = 'load-admin';
/** May only view the records of the `outlet` catalog, so every read checks its reach. */
export const RESTRICTED = 'load-viewer';

/** Every tenth product has variants, and every fifth is in the `outlet` catalog. */
const VARIANT_EVERY = 10;
const VARIANTS = 3;
const OPTIONS = 20;
const SELECTS = 10;
const NUMBERS = 5;
const TEXTS = 4;
const FAMILIES = ['default', 'apparel', 'home', 'electronics'];
const TOP_CATEGORIES = 10;
const SUBCATEGORIES = 20;
const PRODUCTS_PER_BATCH = 1000;
/** The first products are also in the `sample` catalog, which the job measurements work on. */
const SAMPLE_PRODUCTS = 5000;
const WORDS = [
  'oak',
  'pine',
  'steel',
  'linen',
  'wool',
  'glass',
  'stone',
  'cotton',
  'brass',
  'cork'
];
const STATUSES = ['draft', 'active', 'archived'] as const;
const START = new Date('2026-01-01T00:00:00.000Z').getTime();

/** The same id for the same thing in every run, spread over the id space like a random one. */
export const idOf = (kind: string, ...index: (number | string)[]) => {
  const hex = createHash('sha1')
    .update(`${kind}:${index.join(':')}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** Few products are in no category, some of them ones the viewer can see. */
const UNCATEGORIZED_EVERY = 45;

export const productId = (index: number) => idOf('product', index);
export const skuOf = (index: number) => `SKU-${String(index).padStart(7, '0')}`;
export const isInOutlet = (index: number) => index % 5 === 0;
export const hasVariants = (index: number) => index % VARIANT_EVERY === 0;

export type SeededCatalog = {
  records: number;
  entityTypeId: string;
  familyIds: string[];
  /** By attribute code */
  attributes: Record<string, string>;
  /** A top category, holding a tenth of the products through its subcategories. */
  categoryId: string;
  /** Products in the `sample` catalog. */
  sampleSize: number;
};

const stamp = (at: number) => new Date(START + at).toISOString();

/** Sets up what a catalog is described by, through the repositories. */
const seedModel = async (db: DatabaseAdapter) => {
  const now = new Date(START);
  const owned = { workspace_id: WORKSPACE, sort_order: 0, created_at: now, updated_at: now };
  const entityTypeId = idOf('type', 'product');
  const group = idOf('group', 'all');
  await db.entities.createEntityType({
    ...owned,
    id: entityTypeId,
    code: 'product',
    label: 'Product',
    plugin: null,
    can_be_categorized: true
  });
  const familyIds = FAMILIES.map(code => idOf('family', code));
  for (const [index, code] of FAMILIES.entries()) {
    await db.entities.createFamily({
      ...owned,
      id: familyIds[index]!,
      entity_type_id: entityTypeId,
      code,
      label: code,
      is_default: code === 'default',
      sort_order: index
    });
  }
  await db.attributes.createGroup({
    ...owned,
    id: group,
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sources: null
  });
  await db.entities.setEntityTypeGroups(WORKSPACE, entityTypeId, [group]);
  await db.entities.createIdentifierType({
    workspace_id: WORKSPACE,
    entity_type_id: entityTypeId,
    code: 'sku',
    label: 'SKU',
    format: 'text'
  });

  const options = Array.from({ length: OPTIONS }, (_, index) => ({
    code: `option_${index}`,
    label: `Option ${index}`,
    retired: false
  }));
  const attributes: Record<string, string> = {};
  const attribute = async (
    code: string,
    type: AttributeDb['type'],
    config: unknown = {},
    flags: { localizable?: boolean; key_attribute?: boolean } = {}
  ) => {
    const id = idOf('attribute', code);
    await db.attributes.createAttribute({
      ...owned,
      id,
      code,
      label: code,
      description: '',
      type,
      config: config as AttributeDb['config'],
      localizable: flags.localizable ?? false,
      scopable: false,
      key_attribute: flags.key_attribute ?? false,
      overridable: false,
      sources: null,
      scope_kind: 'global',
      scope_id: null,
      archived: false,
      sort_order: Object.keys(attributes).length
    } as AttributeDb);
    await db.attributes.setAttributeGroups(WORKSPACE, id, [group]);
    attributes[code] = id;
  };
  await attribute('name', 'text', {}, { localizable: true, key_attribute: true });
  await attribute('description', 'text', {}, { localizable: true });
  for (let index = 0; index < SELECTS; index++) {
    await attribute(`select_${index}`, 'select', { options }, { key_attribute: index === 0 });
  }
  await attribute('tags', 'multi_select', { options });
  for (let index = 0; index < NUMBERS; index++) {
    await attribute(`number_${index}`, 'number', { decimals: 0 });
  }
  for (let index = 0; index < TEXTS; index++) await attribute(`text_${index}`, 'text');
  await attribute('organic', 'boolean');

  await db.locales.createLocale({
    workspace_id: WORKSPACE,
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: now
  });
  await db.locales.createLocale({
    workspace_id: WORKSPACE,
    code: 'sv',
    label: 'Swedish',
    fallback_code: 'en',
    enabled: true,
    created_at: now
  });
  for (const code of ['retail', 'outlet', 'sample']) {
    await db.catalogs.createCatalog({
      workspace_id: WORKSPACE,
      code,
      label: code,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: WORKSPACE,
    code: 'web',
    label: 'Web',
    catalog_code: null,
    locale_codes: ['en', 'sv'],
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });
  await db.requirements.setRequirements(
    WORKSPACE,
    'entity_type',
    entityTypeId,
    ['name', 'description', 'select_0', 'number_0'].map(code => ({
      channel: 'web',
      attribute_id: attributes[code]!
    }))
  );

  await db.categories.createTree({
    workspace_id: WORKSPACE,
    code: 'master',
    label: 'Master',
    kind: 'master',
    catalog_code: null,
    source: null,
    source_version: null,
    source_hash: null,
    retire_old_ids_on: null,
    created_at: now
  });
  const category = (id: string, parentId: string | null, code: string, order: number) =>
    db.categories.createCategory({
      workspace_id: WORKSPACE,
      id,
      tree_code: 'master',
      parent_id: parentId,
      code,
      label: code,
      sort_order: order,
      external_id: null,
      retired_at: null,
      rule: null,
      created_at: now
    });
  for (let top = 0; top < TOP_CATEGORIES; top++) {
    await category(idOf('category', top), null, `top_${top}`, top);
    for (let sub = 0; sub < SUBCATEGORIES; sub++) {
      await category(idOf('category', top, sub), idOf('category', top), `sub_${top}_${sub}`, sub);
    }
  }

  return { entityTypeId, familyIds, attributes, categoryId: idOf('category', 0) };
};

const seedUsers = async (db: DatabaseAdapter) => {
  await createAdminUser(db, argon2PasswordHasher, { username: ADMIN, password: PASSWORD });
  const now = new Date(START);
  const user = await db.auth.createUser({
    id: idOf('user', RESTRICTED),
    username: RESTRICTED,
    email: null,
    display_name: RESTRICTED,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(PASSWORD),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberGrants(
    WORKSPACE,
    user.id,
    [{ role_id: 'viewer', catalogs: ['outlet'], locales: [], attribute_groups: [] }],
    now
  );
};

/** What one record holds, as `[attribute code, locale, value]`. */
const valuesOf = (index: number) => {
  const values: [string, string, unknown][] = [
    ['name', 'en', `${WORDS[index % 10]} ${WORDS[(index * 3) % 10]} item ${index}`],
    ['organic', '', index % 3 === 0]
  ];
  if (index % 10 < 7) values.push(['name', 'sv', `${WORDS[index % 10]} artikel ${index}`]);
  if (index % 10 < 8) {
    values.push(['description', 'en', `A ${WORDS[(index * 7) % 10]} product, number ${index}`]);
  }
  if (index % 10 < 4) values.push(['description', 'sv', `En produkt, nummer ${index}`]);
  for (let select = 0; select < SELECTS; select++) {
    values.push([`select_${select}`, '', `option_${(index * (select + 7)) % OPTIONS}`]);
  }
  values.push(['tags', '', [`option_${index % OPTIONS}`, `option_${(index + 3) % OPTIONS}`]]);
  for (let number = 0; number < NUMBERS; number++) {
    values.push([`number_${number}`, '', (index * (number + 13)) % 10_000]);
  }
  for (let text = 0; text < TEXTS; text++) {
    values.push([`text_${text}`, '', `${WORDS[(index + text) % 10]} detail ${index}`]);
  }
  return values;
};

/** A variant sets only what differs from its product. */
const variantValuesOf = (index: number, variant: number): [string, string, unknown][] => [
  ['select_1', '', `option_${(index + variant) % OPTIONS}`],
  ['number_0', '', (index + variant) % 10_000],
  ['text_0', '', `variant ${variant} of ${index}`]
];

/**
 * Fills an empty, migrated database with `records` products and their variants. `db` sets up the
 * model and `writer` adds the records, with the projections the services would have derived.
 */
export const seedCatalog = async (
  db: DatabaseAdapter,
  writer: BulkWriter,
  {
    records,
    onProgress
  }: {
    records: number;
    /** Called after each batch with the number of products written so far. */
    onProgress?: (products: number) => void;
  }
): Promise<SeededCatalog> => {
  const model = await db.core.transaction(seedModel);
  // After the model, since the viewer's grant names a catalog
  await seedUsers(db);
  const { entityTypeId, familyIds, attributes } = model;
  const context = await loadCompletenessContext(db, WORKSPACE);
  const locales = await db.locales.listLocales(WORKSPACE);

  const batches = Math.ceil(records / PRODUCTS_PER_BATCH);
  // One change set per batch, then one that changes some English names again
  const lastSequence = batches + 1;
  const changeSet = (sequence: number): Row => ({
    id: idOf('change_set', sequence),
    workspace_id: WORKSPACE,
    sequence,
    source: 'ui',
    created_at: stamp(sequence)
  });
  await writer.insert(
    'change_set',
    Array.from({ length: lastSequence }, (_, index) => changeSet(index + 1))
  );
  await writer.insert('change_counter', [{ workspace_id: WORKSPACE, last_sequence: lastSequence }]);

  for (let batch = 0; batch < batches; batch++) {
    const sequence = batch + 1;
    const entities: Row[] = [];
    const candidates: ValueCandidateDb[] = [];
    const resolved: Row[] = [];
    const searchValues: Row[] = [];
    const completeness: Row[] = [];
    const catalogEntities: Row[] = [];
    const categoryEntities: Row[] = [];
    const identifiers: Row[] = [];
    const changes: Row[] = [];
    const laterChanges: Row[] = [];
    const outdated: Row[] = [];
    /** The products whose English name changes again, which outdates the translations of it. */
    const renamed = new Set<string>();

    const change = (into: Row[], candidate: ValueCandidateDb, ordinal: number, set: number) => {
      into.push({
        change_set_id: idOf('change_set', set),
        ordinal,
        entity_id: candidate.entity_id,
        attribute_id: candidate.attribute_id,
        locale: candidate.locale,
        channel: candidate.channel,
        source: candidate.source,
        new_state: candidate.state,
        new_value: candidate.value
      });
    };

    const addEntity = (
      entity: EntityDb,
      values: [string, string, unknown][],
      chainCandidates: ValueCandidateDb[]
    ) => {
      entities.push({
        ...entity,
        created_at: entity.created_at.toISOString(),
        updated_at: entity.updated_at.toISOString()
      });
      const own: ValueCandidateDb[] = values.map(([code, locale, value]) => ({
        workspace_id: WORKSPACE,
        entity_id: entity.id,
        attribute_id: attributes[code]!,
        locale,
        catalog: '',
        channel: '',
        source: 'ui',
        state: 'active',
        value,
        number: typeof value === 'number' ? value : null,
        actor: null,
        token: null,
        job: null,
        raw_ref: null,
        source_locale: locale === 'sv' ? 'en' : null,
        source_sequence: locale === 'sv' ? sequence : null,
        updated_at: entity.updated_at,
        reviewed_by: null,
        reviewed_at: null,
        reviewed_over: null
      }));
      candidates.push(...own);

      const chain = entity.parent_id === null ? [entity.id] : [entity.id, entity.parent_id];
      if (renamed.has(chain.at(-1)!)) {
        outdated.push(
          ...own
            .filter(one => one.locale === 'sv' && one.attribute_id === attributes['name'])
            .map(({ attribute_id, locale, catalog, channel }) => ({
              workspace_id: WORKSPACE,
              entity_id: entity.id,
              root_id: chain.at(-1),
              attribute_id,
              locale,
              catalog,
              channel
            }))
        );
      }
      const all = [...own, ...chainCandidates];
      const projection: Record<string, Record<string, unknown>> = {};
      for (const { attribute_id, ...candidate } of all) {
        const { locale, catalog, channel } = candidate;
        if (projection[attribute_id]?.[scopeKey(candidate)] !== undefined) continue;
        const result = resolveValue({
          chain,
          candidates: all.filter(candidate => candidate.attribute_id === attribute_id),
          locale,
          catalog,
          channel,
          locales
        });
        if (!result) continue;
        projection[attribute_id] ??= {};
        projection[attribute_id][scopeKey(candidate)] = result.value;
      }
      resolved.push({ workspace_id: WORKSPACE, entity_id: entity.id, resolved: projection });

      searchValues.push(
        ...searchValuesOf(entity.id, own, () => ({})).map(row => ({
          workspace_id: WORKSPACE,
          entity_id: entity.id,
          root_id: chain.at(-1),
          ...row
        }))
      );

      const filled = new Set(
        all.map(candidate => `${candidate.attribute_id} ${scopeKey(candidate)}`)
      );
      const scores = new Map<string, Row & { filled: number; required: number; lacks: string[] }>();
      for (const cell of requiredCells(context, entity)) {
        const key = `${cell.channel} ${cell.rowLocale}`;
        const score = scores.get(key) ?? {
          channel: cell.channel,
          locale: cell.rowLocale,
          required: 0,
          filled: 0,
          lacks: []
        };
        scores.set(key, score);
        score.required += 1;
        if (
          scopesOfCell(cell).some(scope => filled.has(`${cell.attributeId} ${scopeKey(scope)}`))
        ) {
          score.filled += 1;
        } else score.lacks.push(cell.attributeId);
      }
      completeness.push(
        ...[...scores.values()].map(({ lacks, ...score }) => ({
          workspace_id: WORKSPACE,
          entity_id: entity.id,
          ...score,
          missing: JSON.stringify(lacks)
        }))
      );
      return own;
    };

    const first = batch * PRODUCTS_PER_BATCH;
    for (let index = first; index < Math.min(first + PRODUCTS_PER_BATCH, records); index++) {
      const at = new Date(START + index * 10);
      const root: EntityDb = {
        id: productId(index),
        workspace_id: WORKSPACE,
        entity_type_id: entityTypeId,
        family_id: familyIds[index % familyIds.length]!,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: STATUSES[index % STATUSES.length]!,
        created_at: at,
        updated_at: at
      };
      if (index % 20 === 0) renamed.add(root.id);
      const own = addEntity(root, valuesOf(index), []);
      for (const candidate of own.filter(c => c.locale === 'en')) {
        change(changes, candidate, changes.length, sequence);
        if (renamed.has(root.id) && candidate.attribute_id === attributes['name']) {
          change(laterChanges, candidate, batch * PRODUCTS_PER_BATCH + index, lastSequence);
        }
      }

      const createdAt = at.toISOString();
      catalogEntities.push(
        ...[
          ...(index % 2 === 0 ? ['retail'] : []),
          ...(isInOutlet(index) ? ['outlet'] : []),
          ...(index < SAMPLE_PRODUCTS ? ['sample'] : [])
        ].map(code => ({
          workspace_id: WORKSPACE,
          catalog_code: code,
          entity_id: root.id,
          created_at: createdAt
        }))
      );
      if (index % UNCATEGORIZED_EVERY !== 0) {
        categoryEntities.push({
          workspace_id: WORKSPACE,
          entity_id: root.id,
          category_id: idOf(
            'category',
            index % TOP_CATEGORIES,
            Math.floor(index / TOP_CATEGORIES) % SUBCATEGORIES
          ),
          created_at: createdAt
        });
      }
      identifiers.push({
        workspace_id: WORKSPACE,
        system: 'sku',
        id: skuOf(index),
        entity_id: root.id,
        created_at: createdAt
      });

      if (!hasVariants(index)) continue;
      for (let variant = 0; variant < VARIANTS; variant++) {
        addEntity(
          { ...root, id: idOf('variant', index, variant), parent_id: root.id },
          variantValuesOf(index, variant),
          own
        );
      }
    }

    await writer.insert('entity', entities);
    await writer.insert(
      'value_candidate',
      candidates.map(candidate => ({
        ...candidate,
        updated_at: candidate.updated_at.toISOString()
      })),
      ['value']
    );
    await writer.insert('entity_resolved', resolved, ['resolved']);
    await writer.insert('search_value', searchValues);
    await writer.insert('outdated_translation', outdated);
    await writer.insert('completeness', completeness);
    await writer.insert('catalog_entity', catalogEntities);
    await writer.insert('entity_category', categoryEntities);
    await writer.insert('external_identifier', identifiers);
    await writer.insert('value_change', changes, ['new_value']);
    await writer.insert('value_change', laterChanges, ['new_value']);
    onProgress?.(Math.min(first + PRODUCTS_PER_BATCH, records));
  }

  await writer.analyze();
  return { records, sampleSize: Math.min(records, SAMPLE_PRODUCTS), ...model };
};
