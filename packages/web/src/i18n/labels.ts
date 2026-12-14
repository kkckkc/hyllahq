// Names for the codes that the API also names in English, such as attribute types and permissions
import type { PasswordRule } from '@hyllahq/api-types/passwordPolicy';
import { MIN_PASSWORD_LENGTH } from '@hyllahq/api-types/passwordPolicy';
import type { Capability } from '@hyllahq/api-types/permissions';
import type { CriterionKind } from '@hyllahq/api-types/quality';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { en } from './en/messages';
import { t } from './i18n';

type TypeCode = keyof typeof en.types;
const isBuiltIn = (code: string): code is TypeCode => code in en.types;

/** The name of an attribute type; one added by a plugin keeps the name the plugin gives it. */
export const typeLabel = (code: string) =>
  isBuiltIn(code) ? t(`types.${code}.label`) : (findAttributeType(code)?.label ?? code);

export const typeHint = (code: string, fallback: string) =>
  isBuiltIn(code) ? t(`types.${code}.hint`) : fallback;

export const capabilityLabel = (capability: Capability) =>
  t(`permissions.${capability.replace('.', '_') as CapabilityKey}.label`);

export const capabilityDescription = (capability: Capability) =>
  t(`permissions.${capability.replace('.', '_') as CapabilityKey}.description`);

type CapabilityKey = keyof typeof en.permissions;

export const criterionKindLabel = (kind: CriterionKind) => t(`criteria.${kind}`);

export const passwordRuleLabel = (rule: PasswordRule) =>
  t(`passwordRules.${rule}`, { min: MIN_PASSWORD_LENGTH });

type SystemRole = keyof typeof en.systemRoles;
const isSystemRole = (id: string): id is SystemRole => id in en.systemRoles;

type Role = { id: string; label: string; description?: string | null };

/** The built-in roles are named in the user's language; roles of a workspace keep their names. */
export const roleLabel = ({ id, label }: Role) =>
  isSystemRole(id) ? t(`systemRoles.${id}.label`) : label;

export const roleDescription = ({ id, description }: Role) =>
  isSystemRole(id) ? t(`systemRoles.${id}.description`) : (description ?? '');

/** For where only the name of a role is known, such as on an invite. */
export const roleLabelOfName = (name: string) => {
  const id = Object.entries(en.systemRoles).find(([, role]) => role.label === name)?.[0];
  return id ? roleLabel({ id, label: name }) : name;
};
