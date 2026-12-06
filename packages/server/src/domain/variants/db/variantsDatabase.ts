/** What one level of a variant tree owns. Axes tell siblings apart and are set once. */
export type VariantLevel = { axes: string[]; attributes: string[] };

export type VariantDefinitionDb = {
  id: string;
  workspace_id: string;
  family_id: string;
  code: string;
  label: string;
  /** `levels[0]` describes the children of the root, `levels[1]` their children, and so on. */
  levels: VariantLevel[];
  created_at: Date;
  updated_at: Date;
};

export type VariantsDatabase = {
  listDefinitions(workspaceId: string, familyId?: string): Promise<VariantDefinitionDb[]>;
  getDefinition(workspaceId: string, id: string): Promise<VariantDefinitionDb | null>;
  /**
   * Throws a DatabaseError with code `unique` when the code is taken or an attribute is listed
   * twice, and `foreign` for an unknown family or attribute. Run in a transaction.
   */
  createDefinition(definition: VariantDefinitionDb): Promise<void>;
  /** Replaces label and levels. Same errors as `createDefinition`. Run in a transaction. */
  updateDefinition(
    update: Pick<VariantDefinitionDb, 'id' | 'workspace_id' | 'label' | 'levels' | 'updated_at'>
  ): Promise<boolean>;
  /** Throws a `foreign` DatabaseError while entities use the definition. Run in a transaction. */
  deleteDefinition(workspaceId: string, id: string): Promise<boolean>;
};

/** The level that owns an attribute: 0 is the root, which owns whatever no level lists. */
export const ownerLevel = (levels: readonly VariantLevel[], attributeId: string) => {
  const index = levels.findIndex(
    level => level.axes.includes(attributeId) || level.attributes.includes(attributeId)
  );
  return index + 1;
};

export type LevelRow = { definition_id: string; depth: number };
export type AttributeRow = {
  definition_id: string;
  depth: number;
  attribute_id: string;
  role: 'axis' | 'attribute';
};

export const buildLevels = (
  definitionId: string,
  levelRows: readonly LevelRow[],
  attributeRows: readonly AttributeRow[]
): VariantLevel[] => {
  const depths = levelRows.filter(row => row.definition_id === definitionId).map(r => r.depth);
  return depths
    .toSorted((a, b) => a - b)
    .map(depth => {
      const rows = attributeRows.filter(
        row => row.definition_id === definitionId && row.depth === depth
      );
      return {
        axes: rows.filter(row => row.role === 'axis').map(row => row.attribute_id),
        attributes: rows.filter(row => row.role === 'attribute').map(row => row.attribute_id)
      };
    });
};
