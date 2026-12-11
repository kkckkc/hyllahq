import type { AssetRule, RuleResult } from '@hyllahq/api-types/assetDeliveryContract';

/** An asset a record delivers to a channel, as the rules see it. */
export type CountedAsset = {
  asset_id: string;
  kind: 'image' | 'video' | 'document';
  role: string;
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const scope = (rule: AssetRule) => (rule.role === null ? 'in any role' : `in role ${rule.role}`);

/**
 * Checks the rules of a channel against the assets its record delivers. `white` holds the result of
 * the white background check by asset, from when its renditions were generated; an image not in it
 * has not been checked, which does not pass.
 */
export const evaluateRules = (
  rules: readonly AssetRule[],
  assets: readonly CountedAsset[],
  white: ReadonlyMap<string, boolean>
): RuleResult[] =>
  rules.map(rule => {
    const inScope = assets.filter(asset => rule.role === null || asset.role === rule.role);
    const images = inScope.filter(asset => asset.kind === 'image');
    const result = (passed: boolean, message: string): RuleResult => ({ rule, passed, message });
    switch (rule.type) {
      case 'no_images':
        return images.length === 0
          ? result(true, `No images ${scope(rule)}`)
          : result(false, `${plural(images.length, 'image')} ${scope(rule)}, but none are allowed`);
      case 'min_count': {
        const wanted = rule.count ?? 1;
        return inScope.length >= wanted
          ? result(true, `${plural(inScope.length, 'asset')} ${scope(rule)}`)
          : result(false, `${inScope.length} of at least ${wanted} assets ${scope(rule)}`);
      }
      case 'max_count': {
        const allowed = rule.count ?? 0;
        return inScope.length <= allowed
          ? result(true, `${plural(inScope.length, 'asset')} ${scope(rule)}`)
          : result(
              false,
              `${plural(inScope.length, 'asset')} ${scope(rule)}, at most ${allowed} allowed`
            );
      }
      default: {
        const unchecked = images.filter(image => !white.has(image.asset_id));
        const notWhite = images.filter(image => white.get(image.asset_id) === false);
        if (notWhite.length > 0) {
          return result(
            false,
            `${plural(notWhite.length, 'image')} ${scope(rule)} without a white background`
          );
        }
        if (unchecked.length > 0) {
          return result(
            false,
            `${plural(unchecked.length, 'image')} ${scope(rule)} not checked yet`
          );
        }
        return result(true, `White background ${scope(rule)}`);
      }
    }
  });
