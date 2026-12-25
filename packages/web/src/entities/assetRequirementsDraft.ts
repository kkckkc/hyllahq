import type {
  AssetRequirement,
  AssetRequirementStrictness
} from '@hyllahq/api-types/requirementsContract';

export type AssetKey = Pick<AssetRequirement, 'channel' | 'role_code' | 'kind'>;

const sameAsset = (a: AssetKey, b: AssetKey) =>
  a.channel === b.channel && a.role_code === b.role_code && a.kind === b.kind;

const sameSetting = (a: AssetRequirementStrictness, b: AssetRequirementStrictness) =>
  a.min_count === b.min_count && a.blocking === b.blocking;

/** What applies to the key: the stricter of the own and the inherited requirement, null for none. */
export const assetSettingOf = (
  own: readonly AssetRequirement[],
  inherited: readonly AssetRequirement[],
  key: AssetKey
): AssetRequirementStrictness | null => {
  const found = [...own, ...inherited].filter(requirement => sameAsset(requirement, key));
  return found.length === 0
    ? null
    : {
        min_count: Math.max(...found.map(requirement => requirement.min_count)),
        blocking: found.some(requirement => requirement.blocking)
      };
};

/** The own requirements with the key set, or left out when null or no more than is inherited. */
export const setAsset = (
  own: readonly AssetRequirement[],
  inherited: readonly AssetRequirement[],
  key: AssetKey,
  setting: AssetRequirementStrictness | null
): AssetRequirement[] => {
  const base = assetSettingOf([], inherited, key);
  const needed = setting !== null && (base === null || !sameSetting(setting, base));
  const index = own.findIndex(requirement => sameAsset(requirement, key));
  const rest = own.filter(requirement => !sameAsset(requirement, key));
  return needed
    ? rest.toSpliced(index === -1 ? rest.length : index, 0, { ...key, ...setting })
    : rest;
};

/** Whether a draft of required assets differs from what is saved; no draft is no change. */
export const assetRequirementsChanged = (
  draft: readonly AssetRequirement[] | null,
  saved: readonly AssetRequirement[]
) =>
  draft !== null &&
  (draft.length !== saved.length ||
    draft.some(
      requirement =>
        !saved.some(other => sameAsset(other, requirement) && sameSetting(other, requirement))
    ));
