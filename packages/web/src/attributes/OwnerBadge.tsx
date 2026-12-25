import { t } from '../i18n/i18n';
import {
  isAiSource,
  isRuleSource,
  isTranslationSource,
  ownerOf,
  UI_SOURCE
} from '@hyllahq/api-types/attributeOwnership';
import { sourceLabel } from '../catalog/valueProvenance';
import styles from './OwnerBadge.module.css';

/** The kind of owner decides the color; the owner of an attribute is the first of its sources. */
const toneOf = (owner: string) => {
  if (owner === UI_SOURCE) return styles.pim;
  if (isRuleSource(owner)) return styles.rule;
  if (isAiSource(owner)) return styles.ai;
  if (isTranslationSource(owner)) return styles.translation;
  return styles.other;
};

/** Who owns an attribute's values: the PIM itself (hand edits), a rule, AI, a service or an import. */
export const OwnerBadge = ({ sources }: { sources: readonly string[] }) => {
  const owner = ownerOf(sources);
  return (
    <span className={`${styles.badge} ${toneOf(owner)}`}>
      {owner === UI_SOURCE ? t('attributes.ownerPim') : sourceLabel(owner)}
    </span>
  );
};
