import { t } from '../i18n/i18n';
import type { QualityCell, QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { criterionKindLabel } from '../i18n/labels';

type Names = {
  attribute: (id: string) => string;
  role: (code: string) => string;
};

/** What a criterion asks for, in a few words. */
export const describeCriterion = (criterion: QualityCriterion, names: Names): string => {
  const label = criterionKindLabel(criterion.kind);
  switch (criterion.kind) {
    case 'text_length': {
      const { attribute_id, min, max, unit } = criterion.config;
      const range =
        min !== undefined && max !== undefined
          ? `${min}–${max}`
          : min !== undefined
            ? t('quality.rangeAtLeast', { value: min })
            : t('quality.rangeAtMost', { value: max });
      return `${label}: ${names.attribute(attribute_id)}, ${range} ${unit}`;
    }
    case 'image_count': {
      const { min, role_code } = criterion.config;
      return role_code === undefined
        ? t('quality.minImages', { label, min })
        : t('quality.minImagesInRole', { label, min, role: names.role(role_code) });
    }
    case 'spelling': {
      const { attribute_ids } = criterion.config;
      return attribute_ids.length === 0
        ? t('quality.allText', { label })
        : `${label}: ${attribute_ids.map(names.attribute).join(', ')}`;
    }
    default:
      return label;
  }
};

/** The criteria of a cell that lost points, with the attributes that caused it. */
export const failedCriteria = (cell: QualityCell, attribute: (id: string) => string) =>
  cell.criteria
    .filter(result => result.fraction !== null && result.fraction < 1)
    .map(result => {
      const label = criterionKindLabel(result.kind);
      return {
        id: result.criterion_id,
        text:
          result.attribute_ids.length === 0
            ? label
            : `${label}: ${result.attribute_ids.map(attribute).join(', ')}`
      };
    });

/** Why a cell's spelling is not judged; undefined when it is. */
export const spellingNote = (cell: QualityCell, checker: string): string | undefined => {
  const statuses = cell.criteria
    .filter(result => result.kind === 'spelling')
    .map(result => result.status);
  if (statuses.includes('unavailable')) {
    return t('quality.checkerUnreachable');
  }
  if (!statuses.includes('unsupported')) return undefined;
  return checker === 'none' ? t('quality.noChecker') : t('quality.languageUnsupported');
};

/** Which texts the spell checker refused for their size; undefined when it refused none. */
export const skippedNote = (
  cell: QualityCell,
  attribute: (id: string) => string
): string | undefined => {
  const ids = new Set(
    cell.criteria
      .filter(result => result.kind === 'spelling')
      .flatMap(result => result.skipped ?? [])
      .filter(skipped => skipped.reason === 'too_long')
      .map(skipped => skipped.attribute_id)
  );
  if (ids.size === 0) return undefined;
  return t('quality.textTooLong', { attributes: [...ids].map(attribute).join(', ') });
};
