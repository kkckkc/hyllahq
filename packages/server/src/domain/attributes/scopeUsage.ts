import type { DatabaseAdapter } from '../../db/database';
import type { ScopeUser } from './scopeRules';

/** Everything that includes the group: entity types as base group, families as their own. */
export const groupUsers = async (
  db: DatabaseAdapter,
  workspace: string,
  groupId: string
): Promise<ScopeUser[]> => {
  const [typeLinks, familyLinks, families] = await Promise.all([
    db.entities.listEntityTypeGroups(workspace),
    db.entities.listFamilyGroups(workspace),
    db.entities.listFamilies(workspace)
  ]);
  const typeOfFamily = new Map(families.map(f => [f.id, f.entity_type_id]));
  return [
    ...typeLinks
      .filter(l => l.group_id === groupId)
      .map(l => ({ entity_type_id: l.owner_id, family_id: null })),
    ...familyLinks
      .filter(l => l.group_id === groupId)
      .map(l => ({
        entity_type_id: typeOfFamily.get(l.owner_id) ?? '',
        family_id: l.owner_id
      }))
  ];
};

/** The users of the attribute's groups, plus the owners of requirements on it. */
export const attributeUsers = async (
  db: DatabaseAdapter,
  workspace: string,
  attributeId: string
): Promise<ScopeUser[]> => {
  const [memberships, requirements, families] = await Promise.all([
    db.attributes.listMemberships(workspace),
    db.requirements.listRequirements(workspace),
    db.entities.listFamilies(workspace)
  ]);
  const typeOfFamily = new Map(families.map(f => [f.id, f.entity_type_id]));
  const users: ScopeUser[] = [];
  for (const m of memberships.filter(m => m.attribute_id === attributeId)) {
    users.push(...(await groupUsers(db, workspace, m.group_id)));
  }
  for (const r of requirements.filter(r => r.attribute_id === attributeId)) {
    users.push(
      r.owner_kind === 'entity_type'
        ? { entity_type_id: r.owner_id, family_id: null }
        : {
            entity_type_id: typeOfFamily.get(r.owner_id) ?? '',
            family_id: r.owner_id
          }
    );
  }
  return users;
};
